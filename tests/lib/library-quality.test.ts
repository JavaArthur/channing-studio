import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LocalD1 } from '../helpers/local-d1'
import {
  canonicalizeSourceUrl,
  computeContentFingerprint,
  detectDuplicatesInItems,
  evaluateLibraryQuality,
  normalizeTitleForDedupe,
} from '@/lib/library/quality'
import {
  getQualityGateConfig,
  hasQualityMetadataColumns,
  resetQualitySchemaCache,
  saveQualityGateConfig,
} from '@/lib/library/quality-config'
import { createAgentBrainItem } from '@/lib/repositories/agent-brain'
import { parseFields } from '@/lib/agent-brain/validation'
import { captureLibraryItem, searchLibrary } from '@/lib/repositories/library'
import { handleMcpRequest } from '@/lib/mcp/route'
import type { Database } from '@/lib/repositories/schema'
import { GET as hygieneGET, POST as hygienePOST } from '@/app/api/admin/library/hygiene/route'
import {
  generateRollbackSql,
  generateSoftArchiveSql,
  runSqliteHygiene,
} from '@/scripts/library-hygiene.mjs'

const state = vi.hoisted(() => ({
  env: {} as Partial<CloudflareEnv>,
  isAdmin: true,
}))

vi.mock('@/lib/cloudflare', () => ({ getAppCloudflareEnv: async () => state.env }))
vi.mock('@/lib/admin-auth', () => ({
  COOKIE_NAME: 'qmblog_admin',
  isAdminAuthenticated: async (cookie?: string) => state.isAdmin && cookie === 'valid-admin-cookie',
}))

describe('lib/library/quality pure engine', () => {
  it('computes deterministic SHA-256 content fingerprints matching node:crypto and strips pipeline prefixes', () => {
    const titleA = '晨启AI 成稿母本｜这一周，AI 的瓶颈全写在纸上。'
    const titleB = '这一周，AI 的瓶颈全写在纸上。'
    const body = '这一周，大模型推理瓶颈全部体现在上下文窗口和工具调用可靠性上。'

    expect(normalizeTitleForDedupe(titleA)).toBe(normalizeTitleForDedupe(titleB))
    expect(computeContentFingerprint(titleA, body)).toBe(computeContentFingerprint(titleB, body))

    const expectedSeed = `${normalizeTitleForDedupe(titleB)}\n${body.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`.slice(0, 600)
    const expectedHex = createHash('sha256').update(expectedSeed).digest('hex').slice(0, 32)
    expect(computeContentFingerprint(titleB, body)).toBe(expectedHex)
  })

  it('canonicalizes URLs by stripping tracking params, fragments, and trailing slashes', () => {
    expect(
      canonicalizeSourceUrl(
        'https://GitHub.com/rtk-ai/rtk/?utm_source=x&utm_medium=social&s=20&t=abc#readme',
      ),
    ).toBe('https://github.com/rtk-ai/rtk')
    expect(canonicalizeSourceUrl('javascript:alert(1)')).toBeNull()
    expect(canonicalizeSourceUrl('https://user:pass@github.com/org/repo')).toBeNull()
  })

  it('triggers all 13 noise rules accurately', () => {
    // 1. EMPTY_OR_SYMBOL_ONLY
    const emptyTitle = evaluateLibraryQuality({ type: 'note', title: '...', content: '正常内容' })
    expect(emptyTitle.decision).toBe('reject')
    expect(emptyTitle.reasons.map((r) => r.code)).toContain('EMPTY_OR_SYMBOL_ONLY')

    const symbolBody = evaluateLibraryQuality({ type: 'note', title: '一个标题', content: '11111111' })
    expect(symbolBody.decision).toBe('reject')
    expect(symbolBody.reasons.map((r) => r.code)).toContain('EMPTY_OR_SYMBOL_ONLY')

    // 2. TOO_SHORT_LOW_SIGNAL
    const tinyNote = evaluateLibraryQuality({ type: 'note', title: '随便记一下', content: '太短了' })
    expect(tinyNote.decision).toBe('reject')
    expect(tinyNote.reasons.map((r) => r.code)).toContain('TOO_SHORT_LOW_SIGNAL')

    const shortNote = evaluateLibraryQuality({
      type: 'note',
      title: '简短笔记示例',
      content: '这是一段十二字左右的短句记录。',
    })
    expect(shortNote.decision).toBe('quarantine')
    expect(shortNote.reasons.map((r) => r.code)).toContain('TOO_SHORT_LOW_SIGNAL')

    // 3. TEST_OR_PLACEHOLDER
    const smoke = evaluateLibraryQuality({
      type: 'note',
      title: 'MCP 验收 550e8400-e29b-41d4-a716-446655440000',
      content: 'Synthetic MCP workflow test record',
    })
    expect(smoke.decision).toBe('reject')
    expect(smoke.reasons.map((r) => r.code)).toContain('TEST_OR_PLACEHOLDER')

    const placeholder = evaluateLibraryQuality({ type: 'note', title: 'asdf', content: 'lorem ipsum dolor sit amet' })
    expect(placeholder.decision).toBe('reject')
    expect(placeholder.reasons.map((r) => r.code)).toContain('TEST_OR_PLACEHOLDER')

    // 4. BOT_ROUTINE_LOG (empty-run -> reject, patrol -> quarantine)
    const botEmpty = evaluateLibraryQuality({
      type: 'note',
      title: 'Bot 每日 X 学习 2026-12-07',
      content: '各域今日无，未收藏新帖。',
    })
    expect(botEmpty.decision).toBe('reject')
    expect(botEmpty.reasons.map((r) => r.code)).toContain('BOT_ROUTINE_LOG')

    const botPatrol = evaluateLibraryQuality({
      type: 'note',
      title: 'Bot 每日 X 学习 2026-12-06',
      content: '策/铸/翼/墨 执行 search_posts_all，多为低曝光单帖，弱证据，见 HANDOFF.md，状态熔断中。',
    })
    expect(botPatrol.decision).toBe('quarantine')
    expect(botPatrol.reasons.map((r) => r.code)).toContain('BOT_ROUTINE_LOG')

    // 5. SCRAPE_FAILURE_OR_PAYWALL
    const cfBlock = evaluateLibraryQuality({
      type: 'article',
      title: 'Just a moment...',
      sourceUrl: 'https://news.ycombinator.com/item?id=1',
      content: '403 Forbidden\nEnable JavaScript and cookies to continue\nCloudflare Ray ID: 8a1234',
    })
    expect(cfBlock.decision).toBe('reject')
    expect(cfBlock.reasons.map((r) => r.code)).toContain('SCRAPE_FAILURE_OR_PAYWALL')

    const unavailableEmpty = evaluateLibraryQuality({
      type: 'article',
      title: '抓取失败文章',
      sourceUrl: 'https://openai.com/blog/test',
      sourceStatus: 'unavailable',
      content: '',
      summary: '',
    })
    expect(unavailableEmpty.decision).toBe('reject')
    expect(unavailableEmpty.reasons.map((r) => r.code)).toContain('SCRAPE_FAILURE_OR_PAYWALL')

    // 6. ERROR_OR_STATUS_FRAGMENT
    const rawErr = evaluateLibraryQuality({
      type: 'note',
      title: 'Error: ECONNREFUSED',
      content: 'TypeError: fetch failed\n  at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    })
    expect(rawErr.decision).toBe('reject')
    expect(rawErr.reasons.map((r) => r.code)).toContain('ERROR_OR_STATUS_FRAGMENT')

    // 7. SOCIAL_NOISE_OR_CHECKIN
    const checkin = evaluateLibraryQuality({ type: 'note', title: '打卡', content: '马住 收藏一下 +1' })
    expect(checkin.decision).toBe('reject')
    expect(checkin.reasons.map((r) => r.code)).toContain('SOCIAL_NOISE_OR_CHECKIN')

    // 8. INVALID_OR_UNSAFE_URL
    for (const badUrl of [
      'javascript:alert(1)',
      'http://user:pass@github.com/a/b',
      'http://localhost:3000/admin',
      'http://127.0.0.1:8787/api',
    ]) {
      const res = evaluateLibraryQuality({
        type: 'tool',
        title: 'Bad URL Tool',
        sourceUrl: badUrl,
        content: 'Some valid tool description text here.',
      })
      expect(res.decision).toBe('reject')
      expect(res.reasons.map((r) => r.code)).toContain('INVALID_OR_UNSAFE_URL')
    }
    const placeholderDomainStrict = evaluateLibraryQuality(
      {
        type: 'tool',
        title: 'Placeholder Domain Tool',
        sourceUrl: 'https://example.com/tool',
        content: 'Valid description',
      },
      { blockPlaceholderDomains: true },
    )
    expect(placeholderDomainStrict.decision).toBe('reject')
    expect(placeholderDomainStrict.reasons.map((r) => r.code)).toContain('INVALID_OR_UNSAFE_URL')

    // 9. BARE_LINK_WITHOUT_CONTEXT
    const bareLink = evaluateLibraryQuality({
      type: 'note',
      title: 'https://github.com/vercel/next.js',
      sourceUrl: 'https://github.com/vercel/next.js',
      content: '',
    })
    expect(bareLink.decision).toBe('quarantine')
    expect(bareLink.reasons.map((r) => r.code)).toContain('BARE_LINK_WITHOUT_CONTEXT')

    // 10 & 11. DUPLICATE_SOURCE_URL & DUPLICATE_TITLE_OR_FINGERPRINT
    const dupUrl = evaluateLibraryQuality({
      type: 'note',
      title: '重复来源测试条目',
      content: '这是一段足够长的正文，用于验证来源重复检测逻辑可以精准触发。',
      sourceUrl: 'https://github.com/rtk-ai/rtk',
      duplicateMatch: {
        kind: 'tool',
        id: '3',
        title: 'RTK token节省',
        href: '/admin/library/tool/3',
        match_type: 'source_url',
      },
    })
    expect(dupUrl.decision).toBe('reject')
    expect(dupUrl.reasons.map((r) => r.code)).toContain('DUPLICATE_SOURCE_URL')

    const dupTitle = evaluateLibraryQuality({
      type: 'note',
      title: '晨启AI 成稿母本｜这一周，AI 的瓶颈全写在纸上。',
      content: '这是一段足够长的正文，用于验证跨通道标题重复检测逻辑可以精准触发。',
      duplicateMatch: {
        kind: 'note',
        id: 'lib-1',
        title: '这一周，AI 的瓶颈全写在纸上。',
        href: '/admin/library/note/lib-1',
        match_type: 'title',
      },
    })
    expect(dupTitle.decision).toBe('reject')
    expect(dupTitle.reasons.map((r) => r.code)).toContain('DUPLICATE_TITLE_OR_FINGERPRINT')

    // 12. EPHEMERAL_TODO_IN_LIBRARY
    const todo = evaluateLibraryQuality({
      type: 'inbox',
      title: '今日待办 2026-10-26',
      content: '1. 看一下新发布的工具；2. 整理下周分享提纲；3. 回复评论。',
      submittedBy: 'agent',
    })
    expect(todo.decision).toBe('quarantine')
    expect(todo.reasons.map((r) => r.code)).toContain('EPHEMERAL_TODO_IN_LIBRARY')

    // 13. LOW_METADATA_AGENT_DUMP
    const poolDump = evaluateLibraryQuality({
      type: 'note',
      title: '长文池｜OpenAI 发布新推理模型引发社区讨论',
      sourceUrl: 'https://aihot.news/items/987654',
      content: '这是一段从聚合页抓取的候选选题摘要，长度足够长但没有 summary 和 topics，也没有一手原文链接。',
      summary: '',
      topics: [],
      submittedBy: 'agent',
    })
    expect(poolDump.decision).toBe('quarantine')
    expect(poolDump.reasons.map((r) => r.code)).toContain('LOW_METADATA_AGENT_DUMP')
  })

  it('protects all 6 high-value calibration samples from false positives', () => {
    // 1. Short high-value tool bookmark with primary URL (RTK token节省)
    const rtk = evaluateLibraryQuality({
      type: 'tool',
      title: 'RTK token节省',
      content: '省token',
      sourceUrl: 'https://github.com/rtk-ai/rtk',
    })
    expect(rtk.decision).toBe('allow')
    expect(rtk.protections).toContain('HAS_PRIMARY_SOURCE_URL')

    // 2. Code / CLI command short note
    const codeNote = evaluateLibraryQuality({
      type: 'note',
      title: '清理已合并分支',
      content: '```bash\ngit branch --merged | grep -v main | xargs git branch -d\n```',
    })
    expect(codeNote.decision).toBe('allow')
    expect(codeNote.protections).toContain('HAS_CODE_OR_COMMAND')

    // 3. Structured takeaway / decision question
    const decisionNote = evaluateLibraryQuality({
      type: 'note',
      title: 'Agent 网关选型判断',
      content: '结论：优先单进程队列。',
      decisionQuestion: '是否把定时任务从 Cron 迁到 Durable Objects？',
    })
    expect(decisionNote.decision).toBe('allow')
    expect(decisionNote.protections).toContain('HAS_STRUCTURED_TAKEAWAY')

    // 4. DevLog / journal without URL
    const devlog = evaluateLibraryQuality({
      type: 'note',
      title: '[DevLog] 327 条热点只剩 50 条可用：去噪流水线复盘',
      content: '今天复盘了热点筛选链路，发现大量聚合页重复写入导致信噪比下降，改为按规范化 URL + 内容指纹去重后，有效信息密度明显提高。',
      topics: ['devlog', 'wx-channing_ai'],
    })
    expect(devlog.decision).toBe('allow')
    expect(devlog.protections).toContain('JOURNAL_OR_DEVLOG')

    // 5. Technical notes/prompts containing 「测试/验收」 in title
    for (const sample of [
      {
        type: 'note' as const,
        title: 'Claude Code /goal：会话级 Stop hook 让小模型验收条件，而不是靠主模型自己说做完了',
        content: '通过 Stop hook 调用轻量模型核验验收清单，避免主模型自说自话提前宣布完成，显著降低复杂任务半途而废的概率。',
      },
      {
        type: 'note' as const,
        title: '视频静音验收：谁在什么场景完成了什么',
        content: '把视频关掉声音从头看一遍，如果单靠画面与字幕就能回答「谁在什么场景完成了什么」，才算过关。',
      },
      {
        type: 'prompt' as const,
        title: '补齐高价值测试',
        content: '请审查改动路径，围绕核心边界条件、回滚逻辑和防误杀场景补齐高价值自动化测试。',
      },
    ]) {
      const res = evaluateLibraryQuality(sample)
      expect(res.decision, sample.title).toBe('allow')
      expect(res.reasons).toHaveLength(0)
    }

    // 6. Real engineering article discussing 403 / CAPTCHA or root-cause error analysis
    const tech403 = evaluateLibraryQuality({
      type: 'article',
      title: '如何排查 Cloudflare 403 Forbidden 与人机验证触发原因',
      sourceUrl: 'https://developers.cloudflare.com/waf/troubleshooting',
      content:
        '在排查接口偶发 403 Forbidden 和 Cloudflare Ray ID 拦截时，核心原因是出口 IP 信誉分变化以及 User-Agent 缺失。\n解法：通过配置合理的 WAF 跳过规则与自定义签名头，可以在不影响正常安全防护的前提下彻底解决误拦截问题，同时保留审计日志。',
    })
    expect(tech403.decision).toBe('allow')

    // 7. Whitelist / manual bypass overrides soft rules, but NEVER bypasses hard redlines
    const bypassed = evaluateLibraryQuality({
      type: 'note',
      title: '今日待办 2026-10-26',
      content: '简短记录',
      bypassQualityGate: true,
    })
    expect(bypassed.decision).toBe('allow')
    expect(bypassed.protections).toContain('MANUAL_BYPASS')

    const hardRedline = evaluateLibraryQuality({
      type: 'tool',
      title: 'Localhost tool',
      sourceUrl: 'http://localhost:3000/secret',
      content: 'Bypass attempt',
      bypassQualityGate: true,
    })
    expect(hardRedline.decision).toBe('reject')
    expect(hardRedline.reasons.map((r) => r.code)).toContain('INVALID_OR_UNSAFE_URL')
  })

  it('detectDuplicatesInItems prefers favorited/lib-* records as canonical original', () => {
    const dups = detectDuplicatesInItems([
      {
        kind: 'note',
        id: 'agent-b7a391',
        title: '这一周，AI 的瓶颈全写在纸上。',
        content: '核心正文内容完全一致，用于双写去重验证。',
        submitted_by: 'agent',
      },
      {
        kind: 'note',
        id: 'lib-b283918c',
        title: '晨启AI 成稿母本｜这一周，AI 的瓶颈全写在纸上。',
        content: '核心正文内容完全一致，用于双写去重验证。',
        summary: '完整摘要',
        topics: ['AI'],
        submitted_by: 'agent',
      },
    ])
    expect(dups.has('note:agent-b7a391')).toBe(true)
    expect(dups.has('note:lib-b283918c')).toBe(false)
    expect(dups.get('note:agent-b7a391')?.id).toBe('lib-b283918c')
  })
})

describe('Quality Gate DB, MCP & Hygiene Route integration', () => {
  let sqlite: DatabaseSync
  let db: Database
  const clients: Client[] = []
  const writeToken = 'synthetic-quality-mcp-write-token'

  beforeEach(() => {
    sqlite = new DatabaseSync(':memory:')
    sqlite.exec(readFileSync('db/schema.sql', 'utf8'))
    db = new LocalD1(sqlite) as unknown as Database
    state.isAdmin = true
    state.env = {
      DB: db,
      MCP_WRITE_TOKEN: writeToken,
      HERMES_SYNC_TOKEN: 'synthetic-hermes-quality-token',
    }
  })

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()))
    sqlite.close()
  })

  async function mcpClient() {
    const c = new Client({ name: 'quality-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${writeToken}` } },
      fetch: async (url, init) => handleMcpRequest(new Request(url, init)),
    })
    await c.connect(transport)
    clients.push(c)
    return c
  }

  it('persists and validates quality gate config in site_settings', async () => {
    const initial = await getQualityGateConfig(db)
    expect(initial.enabled).toBe(true)
    expect(initial.minChars.tool).toBe(4)

    const updated = await saveQualityGateConfig(db, {
      agentMode: 'quarantine_only',
      minChars: { note: 40 },
      allowlistDomains: ['github.com'],
    })
    expect(updated.agentMode).toBe('quarantine_only')
    expect(updated.minChars.note).toBe(40)
    expect(updated.minChars.tool).toBe(4)
    expect(updated.allowlistDomains).toEqual(['github.com'])

    const reloaded = await getQualityGateConfig(db)
    expect(reloaded.agentMode).toBe('quarantine_only')
    expect(reloaded.allowlistDomains).toEqual(['github.com'])

    await expect(
      saveQualityGateConfig(db, { blockTitlePatterns: ['[invalid-regex'] }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('blocks bot empty-run logs and cross-channel duplicates across MCP create_note and capture_library_item', async () => {
    const c = await mcpClient()

    // 1. Reject empty-run bot log on create_note
    const botRes = await c.callTool({
      name: 'create_note',
      arguments: {
        request_key: crypto.randomUUID(),
        title: 'Bot 每日 X 学习 2026-12-07',
        content: '各域今日无，未收藏新帖。',
      },
    })
    expect(botRes.isError).toBe(true)
    expect(botRes.structuredContent).toMatchObject({
      error: {
        status: 422,
        code: 'QUALITY_GATE_REJECTED',
        decision: 'reject',
      },
    })

    // 2. Capture high-value note via capture_library_item
    const first = await c.callTool({
      name: 'capture_library_item',
      arguments: {
        request_key: crypto.randomUUID(),
        type: 'note',
        title: '晨启AI 成稿母本｜这一周，AI 的瓶颈全写在纸上。',
        summary: '总结本周大模型工程的核心约束。',
        content: '这一周我们在实际工程落地中发现，模型能力并不是最大瓶颈，上下文治理与验收闭环才是决定交付质量的关键。',
        topics: ['AI工程'],
        source_url: 'https://github.com/channing-studio/demo-article',
      },
    })
    expect(first.isError).not.toBe(true)
    expect(first.structuredContent).toMatchObject({
      decision: 'allow',
      quarantined: false,
    })

    // 3. Cross-channel duplicate via create_note (stripped prefix title + same URL) -> rejected with duplicate_of
    const dup = await c.callTool({
      name: 'create_note',
      arguments: {
        request_key: crypto.randomUUID(),
        title: '这一周，AI 的瓶颈全写在纸上。',
        content: '这一周我们在实际工程落地中发现，模型能力并不是最大瓶颈，上下文治理与验收闭环才是决定交付质量的关键。',
        source_url: 'https://github.com/channing-studio/demo-article?utm_source=x',
      },
    })
    expect(dup.isError).toBe(true)
    expect(dup.structuredContent).toMatchObject({
      error: {
        status: 409,
        code: 'QUALITY_GATE_REJECTED',
        decision: 'reject',
        duplicate_of: {
          kind: 'note',
        },
      },
    })

    // 4. Aggregator dump via create_note -> quarantined (hidden from active searchLibrary!)
    const dump = await c.callTool({
      name: 'create_note',
      arguments: {
        request_key: crypto.randomUUID(),
        title: '长文池｜某个二级聚合热点选题候补',
        content: '这里是从二级聚合站抓取的一段较长候补文案，没有摘要也没有主题标签，应当自动进入隔离区而不是污染全部内容首页。',
        source_url: 'https://aihot.news/items/10086',
      },
    })
    expect(dump.isError).not.toBe(true)
    expect(dump.structuredContent).toMatchObject({
      decision: 'quarantine',
      quarantined: true,
    })
    const activeSearch = await searchLibrary(db, { q: '二级聚合热点选题候补' })
    expect(activeSearch.total).toBe(0)
    const archivedSearch = await searchLibrary(db, { q: '二级聚合热点选题候补', archived: true })
    expect(archivedSearch.total).toBe(1)

    // 5. Explicit bypass_quality_gate allows soft rule override
    const overridden = await c.callTool({
      name: 'create_note',
      arguments: {
        request_key: crypto.randomUUID(),
        title: '今日待办 2026-12-08',
        content: '强制保留的一次性待办记录。',
        bypass_quality_gate: true,
      },
    })
    expect(overridden.isError).not.toBe(true)
    expect(overridden.structuredContent).toMatchObject({
      decision: 'allow',
      quarantined: false,
    })
  })

  it('supports /api/admin/library/hygiene auth, dry-run scan, protection, soft-archive, whitelist, restore & config update (pre- and post-migration)', async () => {
    // Re-initialize with pre-2026-12-08 schema to explicitly test both pre- and post-migration paths
    sqlite.close()
    sqlite = new DatabaseSync(':memory:')
    sqlite.exec(readFileSync('tests/fixtures/pre-2026-12-08-schema.sql', 'utf8'))
    db = new LocalD1(sqlite) as unknown as Database
    state.env = {
      ...state.env,
      DB: db,
    }

    // Unauthorized check
    const unauth = await hygieneGET(new NextRequest('http://localhost/api/admin/library/hygiene'))
    expect(unauth.status).toBe(401)

    // Seed mixed items directly into tables (simulating legacy pre-gate data)
    sqlite.exec(`
      INSERT INTO notes(id, title, content, source_url) VALUES
        ('n-bot-1', 'Bot 每日 X 学习 2026-12-07', '各域今日无，未收藏新帖。', NULL),
        ('n-bot-fav', 'Bot 每日 X 学习 2026-12-06', '各域今日无，未收藏新帖。', NULL),
        ('n-pool-1', '长文池｜热点候选条目一', '这是一段聚合页导入的较长正文，但没有摘要也没有主题标签，属于早期候补选题池内容。', 'https://aihot.news/items/111'),
        ('n-good-1', '晨启AI 成稿母本｜这一周，AI 的瓶颈全写在纸上。', '这一周我们系统复盘了大模型落地过程中的上下文管理、评估闭环与交付稳定性，提炼出一套可复用的架构实践。', 'https://github.com/channing/good-1'),
        ('n-dup-1', '这一周，AI 的瓶颈全写在纸上。', '这一周我们系统复盘了大模型落地过程中的上下文管理、评估闭环与交付稳定性，提炼出一套可复用的架构实践。', 'https://github.com/channing/good-1?utm_source=x'),
        ('n-col-1', '长文池｜已入集受保护条目', '这是一段已经手工归类到主题资料集中的候补内容，即使命中聚合池规则也必须受到自动保护。', 'https://aihot.news/items/222');
      INSERT INTO inbox_items(id, title, content, status) VALUES
        ('i-todo-1', '今日待办 2026-10-26', '1. 买菜 2. 整理书桌 3. 回复邮件', 'inbox');
      INSERT INTO tools(name, url, description) VALUES
        ('RTK token节省', 'https://github.com/rtk-ai/rtk', '省token');
      INSERT INTO projects(id, title, status) VALUES ('proj-1', '重点专栏', 'active');
      INSERT INTO project_links(project_id, kind, target_id) VALUES ('proj-1', 'note', 'n-col-1');
      UPDATE library_metadata SET submitted_by='agent', favorite=1 WHERE kind='note' AND item_id='n-bot-fav';
      UPDATE library_metadata SET submitted_by='agent' WHERE kind='note' AND item_id IN ('n-bot-1', 'n-pool-1', 'n-dup-1', 'n-col-1');
      UPDATE library_metadata SET submitted_by='agent', summary='完整摘要', topics_json='["AI"]' WHERE kind='note' AND item_id='n-good-1';
      UPDATE library_metadata SET submitted_by='agent' WHERE kind='inbox' AND item_id='i-todo-1';
    `)

    const authedReq = (method: 'GET' | 'POST', body?: unknown) =>
      new NextRequest('http://localhost/api/admin/library/hygiene', {
        method,
        headers: {
          Cookie: 'qmblog_admin=valid-admin-cookie',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })

    // 1. Pre-migration GET dry-run scan
    expect(await hasQualityMetadataColumns(db)).toBe(false)
    const scanRes = await hygieneGET(authedReq('GET'))
    expect(scanRes.status).toBe(200)
    const scan = await scanRes.json()
    expect(scan.dry_run).toBe(true)
    expect(scan.schema_migrated).toBe(false)
    expect(scan.summary.protected_count).toBe(2) // n-bot-fav (favorite) + n-col-1 (in_collection)

    const flaggedIds = scan.groups.flatMap((g: { items: Array<{ id: string }> }) =>
      g.items.map((i) => i.id),
    )
    expect(flaggedIds).toContain('n-bot-1')
    expect(flaggedIds).toContain('n-pool-1')
    expect(flaggedIds).toContain('n-dup-1')
    expect(flaggedIds).toContain('i-todo-1')
    expect(flaggedIds).not.toContain('n-bot-fav')
    expect(flaggedIds).not.toContain('n-col-1')
    expect(flaggedIds).not.toContain('n-good-1')
    expect(flaggedIds).not.toContain('1') // RTK tool must NOT be flagged!

    // 2. POST archive (attempting to archive protected n-bot-fav should skip it!)
    const archiveRes = await hygienePOST(
      authedReq('POST', {
        action: 'archive',
        items: [
          { kind: 'note', id: 'n-bot-1' },
          { kind: 'note', id: 'n-bot-fav' },
          { kind: 'inbox', id: 'i-todo-1' },
        ],
      }),
    )
    expect(archiveRes.status).toBe(200)
    const archivedData = await archiveRes.json()
    expect(archivedData.archived_count).toBe(2)
    expect(archivedData.skipped_protected).toHaveLength(1)
    expect(archivedData.skipped_protected[0].id).toBe('n-bot-fav')

    // Verify soft-archive ONLY (rows still exist, ZERO DELETE!)
    expect(sqlite.prepare("SELECT archived FROM notes WHERE id='n-bot-1'").get()).toMatchObject({
      archived: 1,
    })
    expect(sqlite.prepare("SELECT status FROM inbox_items WHERE id='i-todo-1'").get()).toMatchObject({
      status: 'archived',
    })
    expect(sqlite.prepare("SELECT archived FROM notes WHERE id='n-bot-fav'").get()).toMatchObject({
      archived: 0,
    })

    // 3. POST whitelist works even before migration (stored in site_settings)
    const wlRes = await hygienePOST(
      authedReq('POST', {
        action: 'whitelist',
        items: [{ kind: 'note', id: 'n-pool-1' }],
      }),
    )
    expect(wlRes.status).toBe(200)
    const scanAfterWl = await (await hygieneGET(authedReq('GET'))).json()
    const flaggedAfterWl = scanAfterWl.groups.flatMap((g: { items: Array<{ id: string }> }) =>
      g.items.map((i) => i.id),
    )
    expect(flaggedAfterWl).not.toContain('n-pool-1')

    // 4. POST restore brings n-bot-1 and i-todo-1 back to active
    const restoreRes = await hygienePOST(
      authedReq('POST', {
        action: 'restore',
        items: [
          { kind: 'note', id: 'n-bot-1' },
          { kind: 'inbox', id: 'i-todo-1' },
        ],
      }),
    )
    expect(restoreRes.status).toBe(200)
    expect(sqlite.prepare("SELECT archived FROM notes WHERE id='n-bot-1'").get()).toMatchObject({
      archived: 0,
    })
    expect(sqlite.prepare("SELECT status FROM inbox_items WHERE id='i-todo-1'").get()).toMatchObject({
      status: 'inbox',
    })

    // 5. Post-migration compatibility check
    sqlite.exec(readFileSync('db/migrations/2026-12-08-01-library-perf-and-quality.sql', 'utf8'))
    resetQualitySchemaCache(db)
    expect(await hasQualityMetadataColumns(db)).toBe(true)

    const postArchive = await hygienePOST(
      authedReq('POST', { action: 'archive', items: [{ kind: 'note', id: 'n-bot-1' }] }),
    )
    expect(postArchive.status).toBe(200)
    expect(
      sqlite.prepare("SELECT archived, quality_status FROM library_metadata WHERE kind='note' AND item_id='n-bot-1'").get(),
    ).toMatchObject({ archived: 1, quality_status: 'quarantined' })

    // 6. POST update_config
    const cfgRes = await hygienePOST(
      authedReq('POST', { action: 'update_config', config: { blockBotRoutineLogs: false } }),
    )
    expect(cfgRes.status).toBe(200)
    expect((await cfgRes.json()).config.blockBotRoutineLogs).toBe(false)
  })

  it('createAgentBrainItem enforces quality gate directly for REST callers while preserving idempotent replays', async () => {
    await expect(
      createAgentBrainItem(
        db,
        'notes',
        crypto.randomUUID(),
        parseFields('notes', { title: 'Bot 每日 X 学习 2026-12-07', content: '各域今日无，未收藏新帖。' }, true),
      ),
    ).rejects.toMatchObject({ status: 422, code: 'QUALITY_GATE_REJECTED' })

    const key = crypto.randomUUID()
    const created = await createAgentBrainItem(
      db,
      'notes',
      key,
      parseFields(
        'notes',
        {
          title: '架构复盘：事件驱动的缓存失效策略',
          content: '结论：通过在写路径触发 tag 级别失效，避免大面积全量清空缓存，在保证一致性的同时显著降低回源压力。',
        },
        true,
      ),
    )
    expect(created.replayed).toBe(false)
    expect(created.quality?.decision).toBe('allow')

    const replayed = await createAgentBrainItem(
      db,
      'notes',
      key,
      parseFields(
        'notes',
        {
          title: '架构复盘：事件驱动的缓存失效策略',
          content: '结论：通过在写路径触发 tag 级别失效，避免大面积全量清空缓存，在保证一致性的同时显著降低回源压力。',
        },
        true,
      ),
    )
    expect(replayed.replayed).toBe(true)
  })

  it('wires quality gate directly into captureLibraryItem (reject bot logs, quarantine dumps, return evaluation metadata)', async () => {
    await expect(
      captureLibraryItem(
        db,
        {
          request_key: crypto.randomUUID(),
          type: 'note',
          title: 'Bot 每日 X 学习 2026-12-08',
          content: '各域今日无，未收藏新帖。',
        },
        'agent',
      ),
    ).rejects.toMatchObject({ status: 422, code: 'QUALITY_GATE_REJECTED' })

    const quarantined = await captureLibraryItem(
      db,
      {
        request_key: crypto.randomUUID(),
        type: 'note',
        title: '长文池｜直接调用 captureLibraryItem 隔离测试',
        content: '这是一段从聚合页导入的较长正文，但没有提供摘要也没有任何主题标签，应当自动软归档隔离。',
        source_url: 'https://aihot.news/items/999001',
      },
      'agent',
    )
    expect(quarantined.decision).toBe('quarantine')
    expect(quarantined.quarantined).toBe(true)
    expect(quarantined.item.archived).toBe(true)
    expect((await searchLibrary(db, { q: '直接调用 captureLibraryItem 隔离测试' })).total).toBe(0)
    expect(
      (await searchLibrary(db, { q: '直接调用 captureLibraryItem 隔离测试', archived: true }))
        .total,
    ).toBe(1)
  })
})

describe('scripts/library-hygiene.mjs CLI helpers', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'library-hygiene-test-'))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('generates reversible soft-archive SQL (zero DELETE) and restores cleanly on rollback', () => {
    const dbPath = path.join(tmpDir, 'rehearsal.db')
    const sqlite = new DatabaseSync(dbPath)
    sqlite.exec(readFileSync('db/schema.sql', 'utf8'))
    sqlite.exec(`
      INSERT INTO notes(id, title, content) VALUES
        ('n-bot', 'Bot 每日 X 学习 2026-12-07', '各域今日无，未收藏新帖。'),
        ('n-fav', 'Bot 每日 X 学习 2026-12-06', '各域今日无，未收藏新帖。'),
        ('n-keep', '[DevLog] 深度工程复盘', '这是一篇非常扎实的一手复盘，记录了从定位问题到压测验证的全过程。');
      INSERT INTO inbox_items(id, title, content, status) VALUES
        ('i-todo', '今日待办 2026-10-26', '1. 买咖啡 2. 发周报', 'inbox');
      UPDATE library_metadata SET submitted_by='agent', favorite=1 WHERE kind='note' AND item_id='n-fav';
      UPDATE library_metadata SET submitted_by='agent' WHERE kind='note' AND item_id='n-bot';
      UPDATE library_metadata SET submitted_by='agent' WHERE kind='inbox' AND item_id='i-todo';
    `)
    sqlite.close()

    // Dry run first
    const dry = runSqliteHygiene(dbPath, { batch: 'high', apply: false })
    expect(dry.applied).toBe(false)
    expect(dry.plan.protected_count).toBe(1)
    expect(dry.plan.targets.map((t: { id: string }) => t.id).sort()).toEqual(['i-todo', 'n-bot'])
    expect(dry.archiveSql.toUpperCase()).not.toContain('DELETE ')
    expect(dry.rollbackSql.toUpperCase()).not.toContain('DELETE ')

    // Apply soft-archive
    const applied = runSqliteHygiene(dbPath, { batch: 'high', apply: true })
    expect(applied.applied).toBe(true)

    const verify1 = new DatabaseSync(dbPath)
    expect(verify1.prepare("SELECT archived FROM notes WHERE id='n-bot'").get()).toMatchObject({ archived: 1 })
    expect(verify1.prepare("SELECT archived FROM notes WHERE id='n-fav'").get()).toMatchObject({ archived: 0 })
    expect(verify1.prepare("SELECT archived FROM notes WHERE id='n-keep'").get()).toMatchObject({ archived: 0 })
    expect(verify1.prepare("SELECT status FROM inbox_items WHERE id='i-todo'").get()).toMatchObject({ status: 'archived' })
    verify1.close()

    // Rollback restores 100% of soft-archived items
    runSqliteHygiene(dbPath, { rollbackSql: applied.rollbackSql })
    const verify2 = new DatabaseSync(dbPath)
    expect(verify2.prepare("SELECT archived FROM notes WHERE id='n-bot'").get()).toMatchObject({ archived: 0 })
    expect(verify2.prepare("SELECT status FROM inbox_items WHERE id='i-todo'").get()).toMatchObject({ status: 'inbox' })
    verify2.close()

    // Direct SQL generator sanity check with single-quote escaping
    const archiveSql = generateSoftArchiveSql(
      [{ kind: 'note', id: "id'quote", title: "O'Reilly", primary_reason: 'BOT_ROUTINE_LOG', score: 10, reasons: [] }],
      { hasQualityColumns: true },
    )
    const rollbackSql = generateRollbackSql(
      [{ kind: 'note', id: "id'quote" }],
      { hasQualityColumns: true },
    )
    expect(archiveSql).toContain("'id''quote'")
    expect(archiveSql).not.toMatch(/\bDELETE\b/i)
    expect(rollbackSql).toContain("'id''quote'")
  })
})
