#!/usr/bin/env node
/**
 * Local D1 site-wide performance benchmark (before vs after optimization).
 * Measures SQL query count, DDL/WRITE count, D1 round-trips, SQLite compute latency,
 * and realistic D1 network-inclusive latency (simulated 12ms per D1 round-trip).
 *
 * Usage: node scripts/bench-site-perf.mjs
 */

import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'

const SCHEMA_SQL = readFileSync(
  new URL('../tests/fixtures/pre-2026-12-08-schema.sql', import.meta.url),
  'utf8',
)
const SITE_PERF_MIGRATION_SQL = readFileSync(
  new URL('../db/migrations/2026-12-08-02-site-perf-indexes-and-ai-tables.sql', import.meta.url),
  'utf8',
)
const SIMULATED_D1_RTT_MS = 12

class InstrumentedD1 {
  constructor(sqlite) {
    this.sqlite = sqlite
    this.sqlCount = 0
    this.writeOrDdlCount = 0
    this.roundTrips = 0
  }

  reset() {
    this.sqlCount = 0
    this.writeOrDdlCount = 0
    this.roundTrips = 0
  }

  _recordSql(sql) {
    this.sqlCount += 1
    if (/^\s*(CREATE|ALTER|DROP|PRAGMA|INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) {
      this.writeOrDdlCount += 1
    }
  }

  prepare(sql) {
    const makeStmt = (values = []) => ({
      sql,
      values,
      bind: (...next) => makeStmt(next),
      first: async () => {
        this.roundTrips += 1
        this._recordSql(sql)
        return this.sqlite.prepare(sql).get(...values) ?? null
      },
      all: async () => {
        this.roundTrips += 1
        this._recordSql(sql)
        return { results: this.sqlite.prepare(sql).all(...values) }
      },
      run: async () => {
        this.roundTrips += 1
        this._recordSql(sql)
        const res = this.sqlite.prepare(sql).run(...values)
        return { meta: { last_row_id: Number(res.lastInsertRowid), changes: Number(res.changes) } }
      },
    })
    return makeStmt()
  }

  async batch(statements) {
    this.roundTrips += 1
    this.sqlite.exec('BEGIN IMMEDIATE')
    try {
      const results = statements.map((stmt) => {
        this._recordSql(stmt.sql)
        const prepared = this.sqlite.prepare(stmt.sql)
        if (prepared.columns().length) {
          return { results: prepared.all(...stmt.values), meta: { changes: 0 } }
        }
        const res = prepared.run(...stmt.values)
        return { results: [], meta: { changes: Number(res.changes) } }
      })
      this.sqlite.exec('COMMIT')
      return results
    } catch (error) {
      this.sqlite.exec('ROLLBACK')
      throw error
    }
  }
}

function seedBenchmarkDatabase(withSiteMigration) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(SCHEMA_SQL)
  if (withSiteMigration) {
    sqlite.exec(SITE_PERF_MIGRATION_SQL)
  } else {
    // Ensure AI image tables exist for the legacy path so both sides operate on same data
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS ai_image_provider_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'custom',
        provider_name TEXT NOT NULL DEFAULT '',
        provider_type TEXT NOT NULL DEFAULT 'openai_images',
        provider_category TEXT NOT NULL DEFAULT '',
        api_key_url TEXT NOT NULL DEFAULT '',
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        api_key_encrypted TEXT NOT NULL DEFAULT '',
        api_key_masked TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );
      CREATE TABLE IF NOT EXISTS ai_image_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action_key TEXT UNIQUE NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL,
        prompt TEXT NOT NULL,
        aspect_ratio TEXT NOT NULL DEFAULT 'auto',
        resolution TEXT NOT NULL DEFAULT 'auto',
        size TEXT NOT NULL DEFAULT 'auto',
        quality TEXT NOT NULL DEFAULT 'auto',
        profile_id INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_enabled INTEGER NOT NULL DEFAULT 1,
        is_builtin INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );
    `)
  }

  sqlite.exec('BEGIN')
  const baseTs = 1700000000
  const largeBody = '这是一段用于性能压测的技术文章长正文内容，包含 Agent 架构、RAG 检索与分布式工程实践。'.repeat(60)
  const insertPost = sqlite.prepare(`
    INSERT INTO posts (slug, title, content, html, description, category, tags, status, password, is_pinned, is_hidden, kind, published_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'post', ?, ?)
  `)
  for (let i = 1; i <= 500; i += 1) {
    const status = i % 5 === 0 ? 'draft' : 'published'
    const password = i % 25 === 0 ? 'pbkdf2$hash' : null
    const hidden = i % 20 === 0 ? 1 : 0
    const category = i % 3 === 0 ? 'AI' : i % 3 === 1 ? 'AI工具' : '未分类'
    insertPost.run(
      `post-${i}`,
      `工程实战文章 ${i} · Agent 与系统架构`,
      largeBody,
      `<p>${largeBody}</p>`,
      `文章 ${i} 摘要说明`,
      category,
      '["Agent","架构"]',
      status,
      password,
      i <= 3 ? 1 : 0,
      hidden,
      baseTs + i * 100,
      baseTs + ((i * 73) % 500) * 100,
    )
  }

  const insertPrompt = sqlite.prepare(`
    INSERT INTO prompts (title, description, prompt, category, tags, is_pinned, is_hidden, sort_order, published_payload, updated_at)
    VALUES (?, ?, ?, 'coding', '["Agent"]', ?, ?, ?, ?, ?)
  `)
  const longPrompt = '你是一位资深系统架构师，请按以下结构拆解需求并给出可验证的工程落地步骤。'.repeat(80)
  for (let i = 1; i <= 300; i += 1) {
    const payload = JSON.stringify({
      title: `提示词 ${i}`,
      description: `描述 ${i}`,
      prompt: longPrompt,
      category: 'coding',
      tags: ['Agent'],
      source_url: null,
      is_pinned: i <= 5 ? 1 : 0,
      sort_order: i,
    })
    insertPrompt.run(`提示词 ${i}`, `描述 ${i}`, longPrompt, i <= 5 ? 1 : 0, i % 4 === 0 ? 1 : 0, i, payload, baseTs + i)
  }

  const insertTool = sqlite.prepare(`
    INSERT INTO tools (name, url, type, description, tags, is_pinned, is_hidden, sort_order, published_payload, created_at, updated_at)
    VALUES (?, ?, 'repo', ?, '["CLI"]', ?, ?, ?, ?, ?, ?)
  `)
  for (let i = 1; i <= 200; i += 1) {
    const payload = JSON.stringify({
      name: `Tool ${i}`,
      url: `https://example.com/tool-${i}`,
      type: 'repo',
      description: `Engineering tool ${i} description`,
      tags: ['CLI'],
      icon: null,
      is_pinned: i <= 5 ? 1 : 0,
      sort_order: i,
    })
    insertTool.run(`Tool ${i}`, `https://example.com/tool-${i}`, `Engineering tool ${i}`, i <= 5 ? 1 : 0, i % 3 === 0 ? 1 : 0, i, payload, baseTs + i, baseTs + i)
  }

  const insertPortfolio = sqlite.prepare(`
    INSERT INTO portfolio_projects (slug, title, summary, status, tags, links, published_payload, updated_at)
    VALUES (?, ?, ?, ?, '["AI"]', '[{"label":"Docs","url":"https://example.com"}]', ?, ?)
  `)
  for (let i = 1; i <= 50; i += 1) {
    const payload = i % 2 === 0
      ? JSON.stringify({ slug: `proj-${i}`, title: `Project ${i}`, summary: `Summary ${i}`, status: 'active', tags: ['AI'] })
      : null
    insertPortfolio.run(`proj-${i}`, `Project ${i}`, `Summary ${i}`, i % 3 === 0 ? 'maintained' : 'active', payload, baseTs + i)
  }

  const insertXDraft = sqlite.prepare(`
    INSERT INTO x_drafts (id, account_id, content, status, created_at, updated_at)
    VALUES (?, 'ai', ?, ?, ?, ?)
  `)
  for (let i = 1; i <= 500; i += 1) {
    insertXDraft.run(`xd-${i}`, `X draft content ${i} discussing AI engineering`, i % 3 === 0 ? 'pending' : 'posted', baseTs + i, baseTs + i)
  }

  const insertNote = sqlite.prepare(`
    INSERT INTO notes (id, title, content, archived, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?)
  `)
  for (let i = 1; i <= 300; i += 1) {
    insertNote.run(`note-${i}`, `技术笔记 ${i}`, largeBody.slice(0, 800), baseTs + i, baseTs + i)
  }
  sqlite.exec("UPDATE library_metadata SET decision_question = '是否纳入下季度架构路线？' WHERE kind = 'note' AND item_id IN ('note-1','note-2','note-3','note-4','note-5')")

  sqlite.prepare(`
    INSERT INTO ai_provider_profiles (name, provider, base_url, model, api_key_encrypted, is_default)
    VALUES ('Default Text', 'custom', 'https://api.example.com/v1', 'gpt-4o-mini', 'sk-demo-key', 1)
  `).run()
  sqlite.prepare(`
    INSERT INTO ai_image_provider_profiles (name, provider, base_url, model, api_key_encrypted, is_default)
    VALUES ('Default Image', 'custom', 'https://api.example.com/v1', 'dall-e-3', 'sk-demo-key', 1)
  `).run()
  sqlite.exec("UPDATE ai_post_generators SET provider_mode = 'profile', text_profile_id = 1 WHERE target_key IN ('summary','tags','slug')")
  sqlite.exec("UPDATE ai_post_generators SET provider_mode = 'profile', image_profile_id = 1 WHERE target_key = 'cover'")
  sqlite.exec('COMMIT')
  return sqlite
}

// ── Scenario 1: /api/admin/model-status?kind=generators ──
async function legacyModelStatusGenerators(db) {
  const ensureText = async () => {
    await db.prepare('CREATE TABLE IF NOT EXISTS ai_provider_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL)').run()
    await db.prepare('CREATE TABLE IF NOT EXISTS ai_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, action_key TEXT UNIQUE NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL, prompt TEXT NOT NULL)').run()
    await db.prepare('PRAGMA table_info(ai_actions)').all()
    await db.prepare('SELECT COUNT(*) as count FROM ai_actions').first()
    await db.prepare('SELECT COUNT(*) as count FROM ai_provider_profiles').first()
    const def = await db.prepare('SELECT id FROM ai_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1').first()
    if (def?.id) await db.prepare('UPDATE ai_actions SET profile_id = ? WHERE profile_id IS NULL').bind(def.id).run()
  }
  const ensureImage = async () => {
    await db.prepare('CREATE TABLE IF NOT EXISTS ai_image_provider_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL)').run()
    await db.prepare('CREATE TABLE IF NOT EXISTS ai_image_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, action_key TEXT UNIQUE NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL, prompt TEXT NOT NULL)').run()
    await db.prepare('PRAGMA table_info(ai_image_actions)').all()
    await db.prepare('SELECT COUNT(*) as count FROM ai_image_actions').first()
    const def = await db.prepare('SELECT id FROM ai_image_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1').first()
    if (def?.id) await db.prepare('UPDATE ai_image_actions SET profile_id = ? WHERE profile_id IS NULL').bind(def.id).run()
  }
  await ensureText()
  await ensureImage()
  await db.prepare('CREATE TABLE IF NOT EXISTS ai_post_generators (id INTEGER PRIMARY KEY AUTOINCREMENT, target_key TEXT UNIQUE NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL, prompt TEXT NOT NULL)').run()
  await db.prepare('PRAGMA table_info(ai_post_generators)').all()
  for (const key of ['summary', 'tags', 'slug', 'cover']) {
    const existing = await db.prepare('SELECT id, prompt, is_builtin FROM ai_post_generators WHERE target_key = ? LIMIT 1').bind(key).first()
    if (existing?.id) {
      await db.prepare("UPDATE ai_post_generators SET updated_at = strftime('%s', 'now') WHERE id = ?").bind(existing.id).run()
    }
  }
  await db.prepare('SELECT id FROM ai_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1').first()
  await db.prepare('SELECT id FROM ai_image_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1').first()
  await db.prepare("UPDATE ai_post_generators SET text_profile_id = 1 WHERE target_key IN ('summary','tags','slug') AND text_profile_id IS NULL").run()
  await db.prepare("UPDATE ai_post_generators SET image_profile_id = 1 WHERE target_key = 'cover' AND image_profile_id IS NULL").run()
  const { results: rows } = await db.prepare('SELECT * FROM ai_post_generators').all()
  for (const gen of rows) {
    if (gen.target_key !== 'cover') {
      await ensureText()
      await db.prepare('SELECT * FROM ai_provider_profiles WHERE id = ? LIMIT 1').bind(gen.text_profile_id || 1).first()
    } else {
      await ensureImage()
      await db.prepare('SELECT * FROM ai_image_provider_profiles WHERE id = ? LIMIT 1').bind(gen.image_profile_id || 1).first()
    }
  }
}

async function optimizedModelStatusGenerators(db) {
  await db.batch([
    db.prepare(`
      SELECT target_key, provider_mode, text_profile_id, image_profile_id
      FROM ai_post_generators
      ORDER BY CASE target_key WHEN 'summary' THEN 1 WHEN 'tags' THEN 2 WHEN 'slug' THEN 3 WHEN 'cover' THEN 4 ELSE 99 END ASC
    `),
    db.prepare('SELECT id, provider, base_url, model, api_key_encrypted, is_default, updated_at FROM ai_provider_profiles ORDER BY is_default DESC, id ASC'),
    db.prepare('SELECT id, base_url, model, api_key_encrypted, is_default FROM ai_image_provider_profiles ORDER BY is_default DESC, id ASC'),
  ])
}

// ── Scenario 2: /admin Command Desk Dashboard ──
async function legacyAdminDashboard(db) {
  await Promise.all([
    // getAdminPostPage (2 serial rounds, 4 SQL)
    (async () => {
      await Promise.all([
        db.prepare(`SELECT COUNT(*) AS "all",
          COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='published' THEN 1 ELSE 0 END),0) AS published,
          COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='draft' THEN 1 ELSE 0 END),0) AS draft,
          COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END),0) AS deleted,
          COALESCE(SUM(CASE WHEN deleted_at IS NULL AND password IS NOT NULL THEN 1 ELSE 0 END),0) AS encrypted,
          COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_hidden=1 THEN 1 ELSE 0 END),0) AS unlisted,
          COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_pinned=1 THEN 1 ELSE 0 END),0) AS pinned
          FROM posts WHERE 1=1`).first(),
        db.prepare('SELECT COUNT(*) AS n FROM posts WHERE 1=1 AND (1=1)').first(),
        db.prepare("SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category != '' ORDER BY category").all(),
      ])
      await db.prepare('SELECT id,slug,title,description,category,tags,status,password,is_pinned,is_hidden,cover_image,kind,source_url,published_at,view_count,deleted_at FROM posts WHERE 1=1 AND (1=1) ORDER BY updated_at DESC,id DESC LIMIT 30 OFFSET 0').all()
    })(),
    // searchLibrary recent 6
    db.batch([
      db.prepare("SELECT v.*, m.summary FROM library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 ORDER BY v.updated_at DESC,v.kind,v.id LIMIT 6"),
      db.prepare("SELECT COUNT(*) AS n FROM library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0"),
    ]),
    // searchLibrary decisions 3
    db.batch([
      db.prepare("SELECT v.*, m.decision_question FROM library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND length(trim(COALESCE(m.decision_question,'')))>0 ORDER BY v.updated_at DESC,v.kind,v.id LIMIT 3"),
      db.prepare("SELECT COUNT(*) AS n FROM library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND length(trim(COALESCE(m.decision_question,'')))>0"),
    ]),
    // Full-table SELECT * on portfolio, tools, prompts (with JSON.parse)
    db.prepare('SELECT * FROM portfolio_projects ORDER BY is_pinned DESC, sort_order, updated_at DESC, id').all().then((r) => r.results.map((row) => (row.published_payload ? JSON.parse(row.published_payload) : null))),
    db.prepare('SELECT * FROM tools ORDER BY is_pinned DESC, sort_order ASC, created_at DESC').all().then((r) => r.results.map((row) => (row.tags ? JSON.parse(row.tags) : []))),
    db.prepare('SELECT * FROM prompts ORDER BY is_pinned DESC, sort_order ASC, updated_at DESC').all().then((r) => r.results.map((row) => (row.tags ? JSON.parse(row.tags) : []))),
    // listXDrafts
    db.batch([
      db.prepare("SELECT * FROM x_drafts WHERE status = 'pending' ORDER BY created_at DESC LIMIT 1"),
      db.prepare("SELECT COUNT(*) AS n FROM x_drafts WHERE status = 'pending'"),
    ]),
    // getStudioContent
    db.prepare("SELECT key, value FROM site_settings WHERE key IN ('studio_profile','studio_labs','studio_featured_posts','studio_home_modules','studio_revision')").all(),
  ])
}

async function optimizedAdminDashboard(db) {
  await db.batch([
    db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status = 'published') AS published_posts,
        (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status = 'draft') AS draft_posts,
        (SELECT COALESCE(SUM(CASE WHEN password IS NOT NULL THEN 1 ELSE 0 END) + SUM(CASE WHEN is_hidden = 1 THEN 1 ELSE 0 END), 0)
           FROM posts WHERE deleted_at IS NULL) AS private_posts,
        (SELECT COUNT(*) FROM portfolio_projects) AS portfolio_total,
        (SELECT COUNT(*) FROM portfolio_projects WHERE status = 'active') AS portfolio_active,
        (SELECT COUNT(*) FROM portfolio_projects WHERE published_payload IS NOT NULL AND length(trim(published_payload)) > 0) AS portfolio_published,
        (SELECT COUNT(*) FROM tools) AS tools_count,
        (SELECT COUNT(*) FROM prompts) AS prompts_count,
        (SELECT COUNT(*) FROM x_drafts WHERE status = 'pending') AS pending_x_drafts,
        (SELECT value FROM site_settings WHERE key = 'studio_home_modules') AS home_modules_json,
        (SELECT COUNT(*) FROM library_content v LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0) AS library_total,
        (SELECT COUNT(*) FROM library_content v LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0 AND length(trim(COALESCE(m.decision_question, ''))) > 0) AS pending_decisions
    `),
    db.prepare(`
      SELECT slug, title, category, status, (password IS NOT NULL) AS has_password, is_hidden, published_at
      FROM posts WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 5
    `),
    db.prepare(`
      SELECT v.kind, v.id, COALESCE(NULLIF(m.display_title, ''), v.title) AS title, COALESCE(m.summary, '') AS summary, v.created_at, v.updated_at
      FROM library_content v LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
      WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
      ORDER BY v.updated_at DESC, v.kind, v.id LIMIT 6
    `),
    db.prepare(`
      SELECT v.kind, v.id, COALESCE(NULLIF(m.display_title, ''), v.title) AS title, COALESCE(m.decision_question, '') AS decision_question, v.updated_at
      FROM library_content v LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
      WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0 AND length(trim(COALESCE(m.decision_question, ''))) > 0
      ORDER BY v.updated_at DESC, v.kind, v.id LIMIT 3
    `),
  ])
}

// ── Scenario 3: /admin/posts ──
async function legacyAdminPosts(db) {
  await Promise.all([
    db.prepare(`SELECT COUNT(*) AS "all",
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='published' THEN 1 ELSE 0 END),0) AS published,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='draft' THEN 1 ELSE 0 END),0) AS draft,
      COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END),0) AS deleted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND password IS NOT NULL THEN 1 ELSE 0 END),0) AS encrypted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_hidden=1 THEN 1 ELSE 0 END),0) AS unlisted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_pinned=1 THEN 1 ELSE 0 END),0) AS pinned
      FROM posts WHERE 1=1`).first(),
    db.prepare("SELECT COUNT(*) AS n FROM posts WHERE 1=1 AND (deleted_at IS NULL AND status='published')").first(),
    db.prepare("SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category != '' ORDER BY category").all(),
  ])
  await db.prepare("SELECT id,slug,title,description,category,tags,status,password,is_pinned,is_hidden,cover_image,kind,source_url,published_at,view_count,deleted_at FROM posts WHERE 1=1 AND (deleted_at IS NULL AND status='published') ORDER BY updated_at DESC,id DESC LIMIT 30 OFFSET 0").all()
  await db.prepare('SELECT name, slug, post_count FROM categories ORDER BY name').all()
}

async function optimizedAdminPosts(db) {
  await db.batch([
    db.prepare(`SELECT COUNT(*) AS "all",
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='published' THEN 1 ELSE 0 END),0) AS published,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND status='draft' THEN 1 ELSE 0 END),0) AS draft,
      COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END),0) AS deleted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND password IS NOT NULL THEN 1 ELSE 0 END),0) AS encrypted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_hidden=1 THEN 1 ELSE 0 END),0) AS unlisted,
      COALESCE(SUM(CASE WHEN deleted_at IS NULL AND is_pinned=1 THEN 1 ELSE 0 END),0) AS pinned
      FROM posts WHERE 1=1`),
    db.prepare("SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category != '' ORDER BY category"),
    db.prepare("SELECT id,slug,title,description,category,tags,status,password,is_pinned,is_hidden,cover_image,kind,source_url,published_at,view_count,deleted_at FROM posts WHERE 1=1 AND (deleted_at IS NULL AND status='published') ORDER BY updated_at DESC,id DESC LIMIT 30 OFFSET 0"),
    db.prepare('SELECT name FROM categories ORDER BY name'),
  ])
}

async function runBenchmark(label, iterations, legacyFn, optimizedFn, legacyDb, optDb) {
  // Warm up
  await legacyFn(legacyDb)
  await optimizedFn(optDb)

  const legacyTimes = []
  let legacyMetrics = null
  for (let i = 0; i < iterations; i += 1) {
    legacyDb.reset()
    const t0 = performance.now()
    await legacyFn(legacyDb)
    legacyTimes.push(performance.now() - t0)
    legacyMetrics = {
      sql: legacyDb.sqlCount,
      writes: legacyDb.writeOrDdlCount,
      rtt: legacyDb.roundTrips,
    }
  }

  const optTimes = []
  let optMetrics = null
  for (let i = 0; i < iterations; i += 1) {
    optDb.reset()
    const t0 = performance.now()
    await optimizedFn(optDb)
    optTimes.push(performance.now() - t0)
    optMetrics = {
      sql: optDb.sqlCount,
      writes: optDb.writeOrDdlCount,
      rtt: optDb.roundTrips,
    }
  }

  const median = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  }
  const legacyCpu = median(legacyTimes)
  const optCpu = median(optTimes)
  const legacyTotalMs = legacyCpu + legacyMetrics.rtt * SIMULATED_D1_RTT_MS
  const optTotalMs = optCpu + optMetrics.rtt * SIMULATED_D1_RTT_MS

  return {
    label,
    legacy: { ...legacyMetrics, cpuMs: legacyCpu, totalMs: legacyTotalMs },
    optimized: { ...optMetrics, cpuMs: optCpu, totalMs: optTotalMs },
    cpuSpeedup: legacyCpu / Math.max(optCpu, 0.001),
    totalSpeedup: legacyTotalMs / Math.max(optTotalMs, 0.001),
  }
}

async function main() {
  const legacySqlite = seedBenchmarkDatabase(false)
  const optSqlite = seedBenchmarkDatabase(true)
  const legacyDb = new InstrumentedD1(legacySqlite)
  const optDb = new InstrumentedD1(optSqlite)

  try {
    const results = [
      await runBenchmark(
        'GET /api/admin/model-status?kind=generators',
        20,
        legacyModelStatusGenerators,
        optimizedModelStatusGenerators,
        legacyDb,
        optDb,
      ),
      await runBenchmark(
        'GET /admin (Command Desk)',
        20,
        legacyAdminDashboard,
        optimizedAdminDashboard,
        legacyDb,
        optDb,
      ),
      await runBenchmark(
        'GET /admin/posts (page=1)',
        20,
        legacyAdminPosts,
        optimizedAdminPosts,
        legacyDb,
        optDb,
      ),
    ]

    console.log('\n=== Channing Studio Site-Wide Performance Benchmark ===')
    console.log('Dataset: 500 posts, 300 prompts, 200 tools, 50 portfolio, 500 x_drafts, 300 notes')
    console.log(`Simulated D1 RTT: ${SIMULATED_D1_RTT_MS}ms per D1 HTTP call / batch\n`)

    console.log('| Endpoint / Flow | Before SQL (DDL/Write) | After SQL (DDL/Write) | Before RTT | After RTT | Local CPU (Before -> After) | Est. D1 Latency (Before -> After) | Speedup |')
    console.log('|---|---:|---:|---:|---:|---:|---:|---:|')
    for (const r of results) {
      console.log(
        `| ${r.label} | ${r.legacy.sql} (${r.legacy.writes}) | ${r.optimized.sql} (${r.optimized.writes}) | ${r.legacy.rtt} | ${r.optimized.rtt} | ${r.legacy.cpuMs.toFixed(2)}ms -> ${r.optimized.cpuMs.toFixed(2)}ms (${r.cpuSpeedup.toFixed(1)}x) | ${r.legacy.totalMs.toFixed(1)}ms -> ${r.optimized.totalMs.toFixed(1)}ms | **${r.totalSpeedup.toFixed(1)}x** |`,
      )
    }
    console.log('')

    // Verify EXPLAIN QUERY PLAN for key new indexes
    const plans = [
      ['posts admin updated order', "SELECT slug FROM posts WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 5"],
      ['posts category public', "SELECT slug FROM posts WHERE category = 'AI' AND status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0 ORDER BY is_pinned DESC, published_at DESC LIMIT 20"],
      ['tools public order', "SELECT id FROM tools WHERE is_hidden = 0 AND published_payload IS NOT NULL ORDER BY is_pinned DESC, sort_order ASC, created_at DESC LIMIT 4"],
      ['portfolio public order', "SELECT id FROM portfolio_projects WHERE published_payload IS NOT NULL AND status != 'archived' ORDER BY is_pinned DESC, sort_order, updated_at DESC, id"],
      ['notes archived updated', "SELECT id FROM notes WHERE archived = 0 ORDER BY updated_at DESC, id LIMIT 30"],
    ]
    console.log('=== EXPLAIN QUERY PLAN (with new indexes) ===')
    for (const [name, sql] of plans) {
      const plan = optSqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((row) => row.detail).join(' | ')
      console.log(`- ${name}: ${plan}`)
    }
  } finally {
    legacySqlite.close()
    optSqlite.close()
  }
}

await main()
