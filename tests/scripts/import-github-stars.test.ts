import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { getTools } from '@/lib/repositories/tools'
import { listCollections } from '@/lib/repositories/library'
import type { Database } from '@/lib/repositories/schema'
import { LocalD1 } from '../helpers/local-d1'
import {
  DEFAULT_DATA_PATH,
  evaluateGitHubRepo,
  importCuratedToSqlite,
  isStrictHttpsUrl,
  mergeLiveStarsIntoDataset,
  normalizeUrlForDedupe,
  parseCliArgs,
  runRemoteBackup,
  validateCuratedDataset,
} from '../../scripts/import-github-stars.mjs'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCHEMA_SQL = fs.readFileSync(path.join(REPO_ROOT, 'db', 'schema.sql'), 'utf8')
const CURATED_DATASET = JSON.parse(fs.readFileSync(DEFAULT_DATA_PATH, 'utf8'))

const tempDirs: string[] = []

function createTempSqlite(): { db: DatabaseSync; dbPath: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channing-stars-test-'))
  tempDirs.push(dir)
  const dbPath = path.join(dir, 'studio.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(SCHEMA_SQL)
  return { db, dbPath, dir }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('data/github-stars-curated.json compliance', () => {
  it('passes full dataset validation with 79 curated items (45 tools + 34 library)', () => {
    const result = validateCuratedDataset(CURATED_DATASET)
    expect(result.errors).toEqual([])
    expect(result.valid).toBe(true)
    expect(result.counts).toEqual({ tools: 45, library: 34, total: 79 })

    const topTools = CURATED_DATASET.tools_curated.filter(
      (t: { publish_tier: string }) => t.publish_tier === 'top',
    )
    const draftTools = CURATED_DATASET.tools_curated.filter(
      (t: { publish_tier: string }) => t.publish_tier === 'draft',
    )
    expect(topTools).toHaveLength(20)
    expect(draftTools).toHaveLength(25)
    expect(CURATED_DATASET.library_collections).toHaveLength(5)
  })

  it('contains zero blacklisted/archived/stale/invalid-URL/duplicate items or local secrets', () => {
    const allCurated = [
      ...CURATED_DATASET.tools_curated,
      ...CURATED_DATASET.library_and_labs_curated,
    ]
    const cutoff = Date.parse('2026-10-18T00:00:00Z')
    const blacklistedRe = /(^|[-_/])(n8n|dify|coze-studio|maxkb|langchain|v2ray|clash-verge|qiaomu)/i

    const toolUrls = new Set<string>()
    for (const tool of CURATED_DATASET.tools_curated) {
      expect(tool.archived).toBe(false)
      expect(tool.fork).toBe(false)
      expect(Date.parse(tool.pushed_at)).toBeGreaterThanOrEqual(cutoff)
      expect(blacklistedRe.test(tool.full_name)).toBe(false)
      expect(isStrictHttpsUrl(tool.url)).toBe(true)
      expect(isStrictHttpsUrl(tool.repo_url)).toBe(true)
      if (tool.homepage) expect(isStrictHttpsUrl(tool.homepage)).toBe(true)
      const norm = normalizeUrlForDedupe(tool.url)
      expect(norm).toBeTruthy()
      expect(toolUrls.has(norm!)).toBe(false)
      toolUrls.add(norm!)
    }

    const libUrls = new Set<string>()
    for (const item of CURATED_DATASET.library_and_labs_curated) {
      expect(item.archived).toBe(false)
      expect(item.fork).toBe(false)
      expect(Date.parse(item.pushed_at)).toBeGreaterThanOrEqual(cutoff)
      expect(blacklistedRe.test(item.full_name)).toBe(false)
      expect(isStrictHttpsUrl(item.source_url)).toBe(true)
      if (item.homepage) expect(isStrictHttpsUrl(item.homepage)).toBe(true)
      const norm = normalizeUrlForDedupe(item.source_url)
      expect(norm).toBeTruthy()
      expect(libUrls.has(norm!)).toBe(false)
      libUrls.add(norm!)
    }

    expect(allCurated).toHaveLength(79)

    const rawText = JSON.stringify(CURATED_DATASET)
    expect(rawText).not.toContain('/Users/')
    expect(rawText.toLowerCase()).not.toContain('qiaomu')
    expect(rawText.toLowerCase()).not.toContain('joeseesun')
  })
})

describe('evaluateGitHubRepo & live-sync filter', () => {
  const now = new Date('2026-12-07T12:00:00Z')

  it('rejects n8n, dify, coze-studio, MaxKB, langchain, archived, stale (>6m), and invalid protocol links', () => {
    const rejectedCases = [
      {
        label: 'n8n core',
        repo: {
          full_name: 'n8n-io/n8n',
          html_url: 'https://github.com/n8n-io/n8n',
          stargazers_count: 150000,
          pushed_at: '2026-12-06T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_repo:n8n-io/n8n',
      },
      {
        label: 'n8n-mcp ecosystem',
        repo: {
          full_name: 'someone/custom-n8n-bridge',
          html_url: 'https://github.com/someone/custom-n8n-bridge',
          stargazers_count: 12000,
          pushed_at: '2026-12-06T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_non_mainstream:n8n',
      },
      {
        label: 'dify',
        repo: {
          full_name: 'langgenius/dify',
          html_url: 'https://github.com/langgenius/dify',
          stargazers_count: 162567,
          pushed_at: '2026-12-07T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_repo:langgenius/dify',
      },
      {
        label: 'coze-studio',
        repo: {
          full_name: 'coze-dev/coze-studio',
          html_url: 'https://github.com/coze-dev/coze-studio',
          stargazers_count: 21843,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_repo:coze-dev/coze-studio',
      },
      {
        label: 'MaxKB',
        repo: {
          full_name: '1Panel-dev/MaxKB',
          html_url: 'https://github.com/1Panel-dev/MaxKB',
          stargazers_count: 23270,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_repo:1panel-dev/maxkb',
      },
      {
        label: 'langchain',
        repo: {
          full_name: 'langchain-ai/langchain',
          html_url: 'https://github.com/langchain-ai/langchain',
          stargazers_count: 150467,
          pushed_at: '2026-12-07T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'blacklisted_repo:langchain-ai/langchain',
      },
      {
        label: 'archived repo',
        repo: {
          full_name: 'gsd-build/get-shit-done',
          html_url: 'https://github.com/gsd-build/get-shit-done',
          stargazers_count: 64074,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: true,
          fork: false,
        },
        expectReason: 'archived',
      },
      {
        label: 'stale > 6 months',
        repo: {
          full_name: 'example/stale-agent',
          html_url: 'https://github.com/example/stale-agent',
          stargazers_count: 25000,
          pushed_at: '2026-05-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'stale_over_180_days',
      },
      {
        label: 'non-https protocol',
        repo: {
          full_name: 'example/insecure-url',
          html_url: 'http://github.com/example/insecure-url',
          stargazers_count: 5000,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'invalid_url',
      },
      {
        label: 'javascript protocol',
        repo: {
          full_name: 'example/xss-url',
          html_url: 'javascript:alert(1)',
          stargazers_count: 5000,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'invalid_url',
      },
      {
        label: 'credentialed https url',
        repo: {
          full_name: 'example/cred-url',
          html_url: 'https://user:secret@github.com/example/cred-url',
          stargazers_count: 5000,
          pushed_at: '2026-12-01T00:00:00Z',
          archived: false,
          fork: false,
        },
        expectReason: 'invalid_url',
      },
    ]

    for (const tc of rejectedCases) {
      const res = evaluateGitHubRepo(tc.repo, { now })
      expect(res.accepted, tc.label).toBe(false)
      expect(res.reasons, tc.label).toContain(tc.expectReason)
    }
  })

  it('accepts recent active mainstream repos and official org repos', () => {
    const activeMainstream = evaluateGitHubRepo(
      {
        full_name: 'openclaw/openclaw',
        html_url: 'https://github.com/openclaw/openclaw',
        stargazers_count: 395770,
        pushed_at: '2026-12-07T10:00:00Z',
        archived: false,
        fork: false,
      },
      { now },
    )
    expect(activeMainstream).toEqual({ accepted: true, reasons: [] })

    const officialRepo = evaluateGitHubRepo(
      {
        full_name: 'cloudflare/cf',
        html_url: 'https://github.com/cloudflare/cf',
        stargazers_count: 750,
        pushed_at: '2026-11-20T00:00:00Z',
        archived: false,
        fork: false,
      },
      { now },
    )
    expect(officialRepo).toEqual({ accepted: true, reasons: [] })
  })

  it('merges only new qualifying live stars as draft tools without duplicating curated repos', () => {
    const merged = mergeLiveStarsIntoDataset(CURATED_DATASET, [
      {
        full_name: 'openclaw/openclaw',
        name: 'openclaw',
        html_url: 'https://github.com/openclaw/openclaw',
        description: 'Duplicate already in curated set',
        stargazers_count: 400000,
        pushed_at: '2026-12-07T12:00:00Z',
      },
      {
        full_name: 'acme/fresh-agent-kit',
        name: 'fresh-agent-kit',
        html_url: 'https://github.com/acme/fresh-agent-kit',
        description: 'Brand new active agent kit',
        stargazers_count: 4200,
        pushed_at: '2026-12-06T08:00:00Z',
        language: 'TypeScript',
        topics: ['ai-agent', 'mcp'],
      },
    ])

    expect(merged.addedTools).toHaveLength(1)
    expect(merged.addedTools[0].full_name).toBe('acme/fresh-agent-kit')
    expect(merged.addedTools[0].publish_tier).toBe('draft')
    expect(merged.dataset.tools_curated).toHaveLength(46)
  })
})

describe('CLI parsing and mandatory remote backup guard', () => {
  it('defaults to --dry-run local top all and parses explicit flags', () => {
    expect(parseCliArgs([])).toMatchObject({
      dryRun: true,
      apply: false,
      target: 'local',
      scope: 'all',
      publishTier: 'top',
      hideProxy: false,
      syncLive: false,
    })

    expect(
      parseCliArgs([
        '--apply',
        '--target',
        'remote',
        '--scope',
        'tools',
        '--publish-tier',
        'all',
        '--hide-proxy',
        '--sync-live',
      ]),
    ).toMatchObject({
      dryRun: false,
      apply: true,
      target: 'remote',
      scope: 'tools',
      publishTier: 'all',
      hideProxy: true,
      syncLive: true,
    })
  })

  it('aborts immediately when remote wrangler d1 export backup fails or writes empty file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channing-backup-test-'))
    tempDirs.push(dir)

    expect(() =>
      runRemoteBackup({
        dbName: 'studio-prod',
        configPath: '/tmp/wrangler.local.toml',
        backupDir: dir,
        execFn: () => {
          throw new Error('wrangler auth failed')
        },
      }),
    ).toThrow(/远程 D1 强制备份失败/)

    // Empty file must also abort
    expect(() =>
      runRemoteBackup({
        dbName: 'studio-prod',
        configPath: '/tmp/wrangler.local.toml',
        backupDir: dir,
        execFn: (_cmd: string, args: string[]) => {
          const outIdx = args.indexOf('--output')
          fs.writeFileSync(args[outIdx + 1], '', 'utf8')
          return ''
        },
      }),
    ).toThrow(/备份文件为空/)

    // Valid non-empty backup succeeds
    const ok = runRemoteBackup({
      dbName: 'studio-prod',
      configPath: '/tmp/wrangler.local.toml',
      backupDir: dir,
      execFn: (_cmd: string, args: string[]) => {
        const outIdx = args.indexOf('--output')
        fs.writeFileSync(args[outIdx + 1], 'CREATE TABLE tools(id INTEGER);\n', 'utf8')
        return ''
      },
    })
    expect(fs.existsSync(ok.backupPath)).toBe(true)
    expect(ok.bytes).toBeGreaterThan(0)
  })
})

describe('SQLite integration & 2x idempotency against db/schema.sql', () => {
  it('imports 45 tools (Top 20 public + 25 draft), upgrades drafts, hides v2rayN, imports 34 library notes into 5 collections, and is 100% idempotent on 2nd run', async () => {
    const { db } = createTempSqlite()
    try {
      // Seed realistic existing studio records to verify dedupe, draft upgrade, proxy hide & collection reuse
      db.prepare(
        `INSERT INTO tools (name, url, type, description, tags, is_pinned, sort_order, is_hidden, published_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'Taste Skill',
        'https://tasteskill.dev/',
        'url',
        'Old description',
        '["design"]',
        0,
        0,
        0,
        JSON.stringify({
          name: 'Taste Skill',
          url: 'https://tasteskill.dev/',
          type: 'url',
          description: 'Old description',
          tags: '["design"]',
          icon: null,
          is_pinned: 0,
          sort_order: 0,
        }),
      )
      db.prepare(
        `INSERT INTO tools (name, url, type, description, tags, is_pinned, sort_order, is_hidden, published_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'Superpowers：旧草稿',
        'https://github.com/obra/superpowers',
        'repo',
        'Old draft description',
        '["skills"]',
        0,
        0,
        1,
        null,
      )
      db.prepare(
        `INSERT INTO tools (name, url, type, description, tags, is_pinned, sort_order, is_hidden, published_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'Unlimited-OCR 旧草稿',
        'https://github.com/baidu/Unlimited-OCR',
        'repo',
        'Old OCR draft',
        '["ocr"]',
        0,
        0,
        1,
        null,
      )
      db.prepare(
        `INSERT INTO tools (name, url, type, description, tags, is_pinned, sort_order, is_hidden, published_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'V2Ray',
        'https://github.com/2dust/v2rayN',
        'mac-app',
        'Proxy client',
        '["proxy"]',
        0,
        0,
        0,
        JSON.stringify({
          name: 'V2Ray',
          url: 'https://github.com/2dust/v2rayN',
          type: 'mac-app',
          description: 'Proxy client',
          tags: '["proxy"]',
          icon: null,
          is_pinned: 0,
          sort_order: 0,
        }),
      )

      // Seed 2 existing collections that must be reused instead of duplicated
      db.prepare(
        `INSERT INTO projects (id, title, description, next_action, status)
         VALUES (?, ?, ?, '', 'active')`,
      ).run('proj-existing-prompts', 'AI Prompt / 用法收藏', 'Existing prompt collection')
      db.prepare(
        `INSERT INTO projects (id, title, description, next_action, status)
         VALUES (?, ?, ?, '', 'active')`,
      ).run('proj-existing-videos', '视频制作 skills / 工具', 'Existing video collection')

      // First run (apply)
      const firstRun = importCuratedToSqlite(db, CURATED_DATASET, {
        scope: 'all',
        publishTier: 'top',
        hideProxy: true,
        dryRun: false,
      })

      expect(firstRun.applied).toBe(true)
      expect(firstRun.plan.summary).toEqual({
        tools_to_insert: 42, // 45 curated - 3 pre-existing (taste-skill, superpowers, Unlimited-OCR)
        tools_to_update: 3, // taste-skill polished + superpowers & Unlimited-OCR upgraded
        tools_unchanged: 0,
        tools_upgraded_from_draft: 2,
        proxy_tools_to_hide: 1,
        collections_to_create: 3,
        collections_reused: 2,
        notes_to_insert: 34,
        notes_to_update: 0,
        notes_unchanged: 0,
        collection_links_to_insert: 34,
      })

      // Verify tools table and published_payload compatibility via real getTools()
      const totalTools = db.prepare('SELECT COUNT(*) AS c FROM tools').get() as { c: number }
      expect(totalTools.c).toBe(46) // 45 curated + 1 hidden v2rayN

      const localD1 = new LocalD1(db) as unknown as Database
      const publicTools = await getTools(localD1, { includeHidden: false })
      expect(publicTools).toHaveLength(20)
      expect(publicTools.some((t) => t.url === 'https://github.com/obra/superpowers')).toBe(true)
      expect(publicTools.some((t) => t.url === 'https://github.com/baidu/Unlimited-OCR')).toBe(true)
      expect(publicTools.some((t) => t.url === 'https://github.com/Leonxlnx/taste-skill')).toBe(true)
      expect(publicTools.some((t) => t.url === 'https://github.com/2dust/v2rayN')).toBe(false)
      for (const tool of publicTools) {
        expect(tool.tags.length).toBeGreaterThan(0)
        expect(isStrictHttpsUrl(tool.url)).toBe(true)
      }

      // Verify v2rayN is hidden
      const v2rayRow = db
        .prepare("SELECT is_hidden FROM tools WHERE url = 'https://github.com/2dust/v2rayN'")
        .get() as { is_hidden: number }
      expect(v2rayRow.is_hidden).toBe(1)

      // Verify every public row has complete published_payload JSON
      const publicRows = db
        .prepare('SELECT published_payload FROM tools WHERE is_hidden = 0')
        .all() as { published_payload: string }[]
      expect(publicRows).toHaveLength(20)
      for (const row of publicRows) {
        const parsed = JSON.parse(row.published_payload)
        expect(parsed).toMatchObject({
          name: expect.any(String),
          url: expect.any(String),
          type: expect.any(String),
          description: expect.any(String),
          tags: expect.any(String),
          is_pinned: expect.any(Number),
          sort_order: expect.any(Number),
        })
      }

      // Verify library collections, notes, library_metadata, and library_members view
      const collections = await listCollections(localD1)
      expect(collections).toHaveLength(5)
      expect(collections.map((c) => c.id)).toEqual(
        expect.arrayContaining([
          'proj-existing-prompts',
          'proj-existing-videos',
          'col-gh-agent-harness',
          'col-gh-knowledge-rag',
          'col-gh-java-fullstack',
        ]),
      )
      const totalCollectionItems = collections.reduce((sum, c) => sum + Number(c.item_count), 0)
      expect(totalCollectionItems).toBe(34)

      const noteCount = db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number }
      const metaCount = db
        .prepare(
          "SELECT COUNT(*) AS c FROM library_metadata WHERE kind = 'note' AND content_type = 'article' AND canonical_source IS NOT NULL",
        )
        .get() as { c: number }
      const memberCount = db
        .prepare("SELECT COUNT(*) AS c FROM library_members WHERE kind = 'note'")
        .get() as { c: number }

      expect(noteCount.c).toBe(34)
      expect(metaCount.c).toBe(34)
      expect(memberCount.c).toBe(34)

      // Second run (exact same options) -> must be 100% idempotent with 0 SQL mutations
      const secondRun = importCuratedToSqlite(db, CURATED_DATASET, {
        scope: 'all',
        publishTier: 'top',
        hideProxy: true,
        dryRun: false,
      })

      expect(secondRun.executed_statements).toBe(0)
      expect(secondRun.plan.summary).toEqual({
        tools_to_insert: 0,
        tools_to_update: 0,
        tools_unchanged: 45,
        tools_upgraded_from_draft: 0,
        proxy_tools_to_hide: 0,
        collections_to_create: 0,
        collections_reused: 5,
        notes_to_insert: 0,
        notes_to_update: 0,
        notes_unchanged: 34,
        collection_links_to_insert: 0,
      })

      // Row counts remain strictly unchanged after 2nd run
      expect((db.prepare('SELECT COUNT(*) AS c FROM tools').get() as { c: number }).c).toBe(46)
      expect((db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number }).c).toBe(34)
      expect((db.prepare('SELECT COUNT(*) AS c FROM projects').get() as { c: number }).c).toBe(5)
      expect(
        (db.prepare("SELECT COUNT(*) AS c FROM library_members WHERE kind = 'note'").get() as { c: number })
          .c,
      ).toBe(34)
    } finally {
      db.close()
    }
  })

  it('supports --publish-tier draft and --publish-tier all cleanly', async () => {
    const { db } = createTempSqlite()
    try {
      const draftRun = importCuratedToSqlite(db, CURATED_DATASET, {
        scope: 'tools',
        publishTier: 'draft',
        dryRun: false,
      })
      expect(draftRun.plan.summary.tools_to_insert).toBe(45)
      const localD1 = new LocalD1(db) as unknown as Database
      expect(await getTools(localD1, { includeHidden: false })).toHaveLength(0)
      expect(await getTools(localD1, { includeHidden: true })).toHaveLength(45)

      const allRun = importCuratedToSqlite(db, CURATED_DATASET, {
        scope: 'tools',
        publishTier: 'all',
        dryRun: false,
      })
      expect(allRun.plan.summary.tools_to_update).toBe(45)
      expect(await getTools(localD1, { includeHidden: false })).toHaveLength(45)
    } finally {
      db.close()
    }
  })
})
