import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalD1 } from '../helpers/local-d1'
import type { Database } from '@/lib/repositories/schema'
import {
  encryptApiKey,
  ensureAiConfigInfrastructure,
} from '@/lib/ai-provider-profiles'
import { ensureAiImageConfigInfrastructure } from '@/lib/ai-image-config'
import { ensureAiPostGeneratorInfrastructure } from '@/lib/ai-post-generator/storage'
import { getPostGeneratorAvailability } from '@/lib/ai-post-generators'
import {
  getAdminDashboardData,
  getAdminPublishHubData,
  listSlimCollections,
} from '@/lib/repositories/admin-dashboard'
import { getAdminPostPage } from '@/lib/repositories/admin-posts'
import { getTools } from '@/lib/repositories/tools'
import { getPrompts } from '@/lib/repositories/prompts'
import { listBrainItems, searchBrain } from '@/lib/repositories/brain'
import { getAgentState, getKnowledgeDashboardData } from '@/lib/agent-knowledge/repository'
import { getCachedPublicPostBySlug } from '@/lib/public-post-cache'
import { getPostPublicMetaBySlug, getSitemapPosts } from '@/lib/repositories/posts'
import { getRelatedPosts } from '@/lib/related-content'
import { getSessionToken } from '@/lib/admin-auth'

const SCHEMA_SQL = readFileSync('db/schema.sql', 'utf8')
const PRE_MIGRATION_SCHEMA_SQL = readFileSync('tests/fixtures/pre-2026-12-08-schema.sql', 'utf8')
const SITE_PERF_MIGRATION_SQL = readFileSync(
  'db/migrations/2026-12-08-02-site-perf-indexes-and-ai-tables.sql',
  'utf8',
)

class CountingLocalD1 extends LocalD1 {
  preparedSqls: string[] = []
  batchCalls = 0

  override prepare(sql: string) {
    this.preparedSqls.push(sql)
    return super.prepare(sql)
  }

  override async batch(statements: Parameters<LocalD1['batch']>[0]) {
    this.batchCalls += 1
    return super.batch(statements)
  }

  resetStats() {
    this.preparedSqls = []
    this.batchCalls = 0
  }
}

function createMigratedDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(SCHEMA_SQL)
  const db = new CountingLocalD1(sqlite)
  return { sqlite, db }
}

describe('site-wide performance optimizations and safety invariants', () => {
  let sqlite: DatabaseSync
  let db: CountingLocalD1

  beforeEach(() => {
    const setup = createMigratedDb()
    sqlite = setup.sqlite
    db = setup.db
  })

  afterEach(() => {
    sqlite.close()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('applies site-perf migration idempotently and creates all expected indexes and AI image tables', () => {
    // Re-applying on synced schema.sql must succeed without error
    expect(() => sqlite.exec(SITE_PERF_MIGRATION_SQL)).not.toThrow()

    // Applying sequentially from pre-2026-12-08 schema must also succeed cleanly
    const legacy = new DatabaseSync(':memory:')
    try {
      legacy.exec(PRE_MIGRATION_SCHEMA_SQL)
      expect(() => legacy.exec(SITE_PERF_MIGRATION_SQL)).not.toThrow()
    } finally {
      legacy.close()
    }

    const indexes = (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)

    for (const indexName of [
      'idx_posts_admin_updated',
      'idx_posts_category_public',
      'idx_posts_public_kind_feed',
      'idx_tools_public_order',
      'idx_portfolio_public_order',
      'idx_notes_archived_updated',
      'idx_agent_sync_runs_started',
      'idx_agent_sync_runs_status_finished',
      'idx_agent_source_items_last_seen',
      'idx_knowledge_artifacts_updated',
    ]) {
      expect(indexes).toContain(indexName)
    }

    const imageActionsCount = sqlite
      .prepare('SELECT COUNT(*) AS count FROM ai_image_actions')
      .get() as { count: number }
    expect(imageActionsCount.count).toBe(4)
  })

  it('eliminates DDL/WRITE on AI config read path and batches getPostGeneratorAvailability into 1 batch', async () => {
    const secret = 'test-perf-secret-key'
    const encryptedKey = await encryptApiKey('sk-test-valid-key', secret)
    sqlite
      .prepare(
        `INSERT INTO ai_provider_profiles (name, provider, base_url, model, api_key_encrypted, is_default)
         VALUES ('Default Text', 'custom', 'https://api.example.com/v1', 'gpt-4o-mini', ?, 1)`,
      )
      .run(encryptedKey)
    sqlite
      .prepare(
        `INSERT INTO ai_image_provider_profiles (name, provider, base_url, model, api_key_encrypted, is_default)
         VALUES ('Default Image', 'custom', 'https://api.example.com/v1', 'dall-e-3', ?, 1)`,
      )
      .run(encryptedKey)
    sqlite
      .prepare("UPDATE ai_post_generators SET provider_mode = 'profile', text_profile_id = 1 WHERE target_key IN ('summary', 'tags', 'slug')")
      .run()
    sqlite
      .prepare("UPDATE ai_post_generators SET provider_mode = 'profile', image_profile_id = 1 WHERE target_key = 'cover'")
      .run()
    sqlite.prepare('UPDATE ai_actions SET profile_id = 1').run()
    sqlite.prepare('UPDATE ai_image_actions SET profile_id = 1').run()

    const env = { AI_CONFIG_ENCRYPTION_SECRET: secret } as Partial<CloudflareEnv>

    // Cold run: read-only probes, 0 DDL and 0 WRITE
    db.resetStats()
    await ensureAiPostGeneratorInfrastructure(db as unknown as D1Database, env)
    for (const sql of db.preparedSqls) {
      expect(sql).not.toMatch(/^\s*(CREATE|ALTER|PRAGMA|INSERT|UPDATE|DELETE)\b/i)
    }

    // Warm run: ensure* executes 0 SQL; availability executes 1 batch (3 read-only SELECTs)
    db.resetStats()
    await ensureAiConfigInfrastructure(db as unknown as D1Database, secret)
    await ensureAiImageConfigInfrastructure(db as unknown as D1Database)
    await ensureAiPostGeneratorInfrastructure(db as unknown as D1Database, env)
    expect(db.preparedSqls).toHaveLength(0)

    const availability = await getPostGeneratorAvailability(db as unknown as D1Database, env)
    expect(availability).toEqual({
      summary: true,
      tags: true,
      slug: true,
      cover: true,
    })
    expect(db.batchCalls).toBe(1)
    expect(db.preparedSqls).toHaveLength(3)
    for (const sql of db.preparedSqls) {
      expect(sql).not.toMatch(/^\s*(CREATE|ALTER|PRAGMA|INSERT|UPDATE|DELETE)\b/i)
    }
  })

  it('batches /admin dashboard telemetry into 1 db.batch without SELECT * on prompts/tools', async () => {
    sqlite
      .prepare(
        `INSERT INTO posts (slug, title, content, html, status, password, is_hidden, updated_at, published_at)
         VALUES
           ('pub-1', 'Pub 1', 'body', '<p>body</p>', 'published', NULL, 0, 1700000100, 1700000100),
           ('draft-1', 'Draft 1', 'body', '<p>body</p>', 'draft', NULL, 0, 1700000200, 1700000200),
           ('secret-1', 'Secret 1', 'body', '<p>body</p>', 'published', 'hash', 1, 1700000300, 1700000300)`,
      )
      .run()
    sqlite
      .prepare(
        `INSERT INTO portfolio_projects (slug, title, summary, status, published_payload)
         VALUES ('p1', 'Proj 1', 'Sum', 'active', '{"slug":"p1","title":"Proj 1","summary":"Sum","status":"active","tags":[]}')`,
      )
      .run()
    sqlite
      .prepare("INSERT INTO tools (name, description, is_hidden, published_payload) VALUES ('Tool A', 'Desc', 0, '{}')")
      .run()
    sqlite
      .prepare("INSERT INTO prompts (title, prompt, is_hidden, published_payload) VALUES ('Prompt A', 'Huge body', 0, '{}')")
      .run()
    sqlite
      .prepare("INSERT INTO x_drafts (id, account_id, content, status) VALUES ('xd-1', 'ai', 'Hello X', 'pending')")
      .run()
    sqlite
      .prepare("INSERT INTO notes (id, title, content, updated_at) VALUES ('n-1', 'Decision Note', 'Details', 1700000400)")
      .run()
    sqlite
      .prepare("UPDATE library_metadata SET decision_question = 'Should we ship?' WHERE kind = 'note' AND item_id = 'n-1'")
      .run()

    // Warm fallback detection (schema.sql has no 2026-12-08-01 projection columns)
    await getAdminDashboardData(db as unknown as Database)

    db.resetStats()
    const dashboard = await getAdminDashboardData(db as unknown as Database)

    expect(db.batchCalls).toBe(1)
    expect(dashboard.publishedPosts).toBe(2)
    expect(dashboard.draftPosts).toBe(1)
    expect(dashboard.privatePosts).toBe(2) // 1 encrypted + 1 unlisted
    expect(dashboard.recentPosts.map((post) => post.slug)).toEqual(['secret-1', 'draft-1', 'pub-1'])
    expect(dashboard.portfolioTotal).toBe(1)
    expect(dashboard.portfolioActive).toBe(1)
    expect(dashboard.portfolioPublished).toBe(1)
    expect(dashboard.toolsCount).toBe(1)
    expect(dashboard.promptsCount).toBe(1)
    expect(dashboard.pendingXDrafts).toBe(1)
    expect(dashboard.pendingDecisions).toBe(1)
    expect(dashboard.decisionItems).toHaveLength(1)
    for (const sql of db.preparedSqls) {
      expect(sql).not.toMatch(/SELECT\s+\*/i)
    }

    db.resetStats()
    const publishHub = await getAdminPublishHubData(db as unknown as Database)
    expect(db.preparedSqls).toHaveLength(1)
    expect(publishHub.posts).toBe(2)
    expect(publishHub.drafts).toBe(1)
    expect(publishHub.portfolio).toBe(1)
    expect(publishHub.tools).toBe(1)
    expect(publishHub.prompts).toBe(1)

    db.resetStats()
    sqlite
      .prepare("INSERT INTO projects (id, title, description, status) VALUES ('c-1', 'Col 1', '', 'active')")
      .run()
    const slimCols = await listSlimCollections(db as unknown as Database)
    expect(db.preparedSqls).toHaveLength(1)
    expect(db.preparedSqls[0]).not.toContain('library_content')
    expect(db.preparedSqls[0]).not.toContain('library_members')
    expect(slimCols.map((col) => col.id)).toEqual(['c-1'])
  })

  it('batches /admin/posts into 1 db.batch without redundant COUNT and supports long Chinese queries', async () => {
    for (let i = 1; i <= 5; i += 1) {
      sqlite
        .prepare(
          `INSERT INTO posts (slug, title, content, html, category, status, updated_at, published_at)
           VALUES (?, ?, 'body', '<p>body</p>', 'AI', ?, ?, ?)`,
        )
        .run(`post-${i}`, `工程文章 ${i}`, i <= 3 ? 'published' : 'draft', 1700000000 + i, 1700000000 + i)
    }

    db.resetStats()
    const page = await getAdminPostPage(db as unknown as Database, {
      page: 1,
      status: 'published',
      includeDbCategories: true,
    })

    expect(db.batchCalls).toBe(1)
    expect(db.preparedSqls).toHaveLength(4)
    expect(page.total).toBe(3)
    expect(page.stats.all).toBe(5)
    expect(page.stats.published).toBe(3)
    expect(page.stats.draft).toBe(2)
    expect(page.posts.map((post) => post.slug)).toEqual(['post-3', 'post-2', 'post-1'])
    expect(page.dbCategories).toContain('AI')

    // Long query (>50 UTF-8 bytes) uses instr() fallback
    db.resetStats()
    const longQuery = '工程文章'.repeat(8)
    await getAdminPostPage(db as unknown as Database, { q: longQuery })
    expect(db.preparedSqls.some((sql) => sql.includes('instr(lower(title)'))).toBe(true)
  })

  it('omits published_payload in admin tools/prompts, pushes SQL filters, and batches brain & agent queries', async () => {
    sqlite
      .prepare(
        `INSERT INTO tools (name, description, is_hidden, published_payload)
         VALUES ('Admin Tool', 'Desc', 1, '{"large":"payload"}')`,
      )
      .run()
    sqlite
      .prepare(
        `INSERT INTO prompts (title, prompt, category, is_hidden, published_payload)
         VALUES ('Prompt 1', 'Body 1', 'coding', 0, '{"title":"Prompt 1","description":null,"prompt":"Body 1","category":"coding","tags":[],"source_url":null,"is_pinned":0,"sort_order":0}')`,
      )
      .run()

    db.resetStats()
    await getTools(db as unknown as Database, { includeHidden: true })
    expect(db.preparedSqls[0]).not.toContain('SELECT *')
    expect(db.preparedSqls[0]).not.toContain('published_payload')

    db.resetStats()
    await getPrompts(db as unknown as Database, { includeHidden: true })
    expect(db.preparedSqls[0]).not.toContain('SELECT *')
    expect(db.preparedSqls[0]).not.toContain('published_payload')

    db.resetStats()
    const filteredPrompts = await getPrompts(db as unknown as Database, { category: 'coding', limit: 5 })
    expect(filteredPrompts).toHaveLength(1)
    expect(db.preparedSqls[0]).toContain("json_extract(published_payload, '$.category') = ?")
    expect(db.preparedSqls[0]).toContain('LIMIT ?')

    // Brain list without query omits LIKE '%%' and batches list+count
    db.resetStats()
    await listBrainItems(db as unknown as Database, 'notes', '', false, 1)
    expect(db.batchCalls).toBe(1)
    expect(db.preparedSqls[0]).not.toContain('LIKE')

    // Brain search batches all 7 source tables in 1 db.batch
    db.resetStats()
    await searchBrain(db as unknown as Database, 'Agent')
    expect(db.batchCalls).toBe(1)
    expect(db.preparedSqls).toHaveLength(7)

    // Agent knowledge state & dashboard batch queries in 1 db.batch
    db.resetStats()
    await getAgentState(db as unknown as D1Database, '2026-01-01', '2026-12-31')
    expect(db.batchCalls).toBe(1)

    db.resetStats()
    await getKnowledgeDashboardData(db as unknown as D1Database)
    expect(db.batchCalls).toBe(1)
  })

  it('never caches password-protected posts and skips content LIKE scan on related posts', async () => {
    sqlite
      .prepare(
        `INSERT INTO posts (slug, title, content, html, category, tags, status, password, published_at)
         VALUES
           ('open-post', 'Open Agent Post', 'body', '<p>body</p>', 'AI', '["Agent"]', 'published', NULL, 1700000100),
           ('open-peer', 'Peer Agent Post', 'body', '<p>body</p>', 'AI', '["Agent"]', 'published', NULL, 1700000050),
           ('locked-post', 'Locked Secret', 'top secret body', '<p>top secret</p>', 'AI', '["Agent"]', 'published', 'pbkdf2$hash', 1700000200)`,
      )
      .run()

    const meta = await getPostPublicMetaBySlug(db as unknown as Database, 'open-post')
    expect(meta?.slug).toBe('open-post')
    expect(meta?.content).toBe('')
    expect(meta?.html).toBe('')

    db.resetStats()
    const related = await getRelatedPosts(db as unknown as D1Database, null, meta!, 3)
    expect(related.source).toBe('rules')
    expect(related.results.map((item) => item.slug)).toEqual(['open-peer'])
    expect(db.batchCalls).toBe(1)
    expect(db.preparedSqls.every((sql) => !sql.includes('LIKE'))).toBe(true)

    const sitemapPosts = await getSitemapPosts(db as unknown as Database, 100)
    expect(sitemapPosts.map((item) => item.slug)).toEqual(['open-post', 'open-peer'])

    // Password-protected post must always read live from D1 and still return live row for password verification
    db.resetStats()
    const locked = await getCachedPublicPostBySlug(db as unknown as Database, 'locked-post')
    expect(locked?.password).toBe('pbkdf2$hash')
    // Both the sentinel check and the direct D1 bypass read ran (outside Next cache runtime)
    expect(db.preparedSqls.length).toBeGreaterThanOrEqual(2)
  })

  it('memoizes getSessionToken HMAC derivation and invalidates when secret/salt changes', async () => {
    vi.stubEnv('ADMIN_PASSWORD', 'perf-test-password')
    vi.stubEnv('ADMIN_TOKEN_SALT', 'perf-test-salt')
    const importKeySpy = vi.spyOn(crypto.subtle, 'importKey')

    const token1 = await getSessionToken()
    const token2 = await getSessionToken()
    expect(token1).toBe(token2)
    expect(importKeySpy).toHaveBeenCalledTimes(1)

    vi.stubEnv('ADMIN_TOKEN_SALT', 'rotated-salt')
    const token3 = await getSessionToken()
    expect(token3).not.toBe(token1)
    expect(importKeySpy).toHaveBeenCalledTimes(2)
  })
})
