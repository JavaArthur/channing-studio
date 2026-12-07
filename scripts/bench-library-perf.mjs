#!/usr/bin/env node
/**
 * Reproducible before/after benchmark for `/admin/library` core SQL + D1 RTT flows.
 * Usage: node scripts/bench-library-perf.mjs
 */
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'

const SCHEMA_SQL = readFileSync(
  new URL('../tests/fixtures/pre-2026-12-08-schema.sql', import.meta.url),
  'utf8',
)
const MIGRATION_SQL = readFileSync(
  new URL('../db/migrations/2026-12-08-01-library-perf-and-quality.sql', import.meta.url),
  'utf8',
)

const D1_RTT_MS = 25
const WARMUP = 3
const ROUNDS = 25

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

function measure(fn, warmup = WARMUP, rounds = ROUNDS) {
  for (let i = 0; i < warmup; i++) fn()
  const samples = []
  for (let i = 0; i < rounds; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  return {
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
  }
}

function seedDatabase(sqlite, totalRows) {
  const body =
    '## 架构调研与工程复盘\n\n' +
    '在 Cloudflare Workers + D1 上构建个人知识库时，视图物化与全表扫描会直接放大读行数。'.repeat(18) +
    '\n\n```ts\nconsole.log("studio benchmark payload")\n```\n'

  const baseTs = 1730000000
  const insertProject = sqlite.prepare('INSERT INTO projects(id,title,description,status) VALUES (?,?,?,?)')
  const insertPref = sqlite.prepare(
    'INSERT INTO admin_collection_preferences(collection_id,pinned,sort_order) VALUES (?,?,?)',
  )
  const insertNote = sqlite.prepare(
    'INSERT INTO notes(id,title,content,source_url,archived,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
  )
  const insertInbox = sqlite.prepare(
    'INSERT INTO inbox_items(id,title,content,source_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
  )
  const insertTool = sqlite.prepare(
    'INSERT INTO tools(name,url,description,created_at,updated_at) VALUES (?,?,?,?,?)',
  )
  const insertPrompt = sqlite.prepare(
    'INSERT INTO prompts(title,prompt,source_url,created_at,updated_at) VALUES (?,?,?,?,?)',
  )
  const insertDraft = sqlite.prepare(
    'INSERT INTO x_drafts(id,content,source_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?)',
  )
  const insertPost = sqlite.prepare(
    'INSERT INTO posts(slug,title,content,html,source_url,published_at,updated_at) VALUES (?,?,?,?,?,?,?)',
  )
  const updateMeta = sqlite.prepare(
    `UPDATE library_metadata
     SET content_type=?,summary=?,topics_json=?,favorite=?,decision_question=?
     WHERE kind=? AND item_id=?`,
  )
  const insertLink = sqlite.prepare(
    'INSERT OR IGNORE INTO project_links(project_id,kind,target_id) VALUES (?,?,?)',
  )
  const insertRecent = sqlite.prepare(
    'INSERT OR IGNORE INTO admin_recent_items(kind,item_id,viewed_at) VALUES (?,?,?)',
  )

  sqlite.exec('BEGIN')
  const collectionIds = []
  for (let c = 0; c < 15; c++) {
    const cid = `col-${c}`
    collectionIds.push(cid)
    insertProject.run(cid, `资料集 ${c}`, `主题资料集说明 ${c}`, 'active')
    if (c < 5) insertPref.run(cid, 1, c)
  }

  let sampleNoteId = ''
  let secondNoteId = ''

  for (let i = 0; i < totalRows; i++) {
    const ts = baseTs + i * 60
    const mod = i % 10
    const withKeyword = i % 37 === 0 ? ' playwright 浏览器 自动化 ' : ''
    const content = withKeyword + body + `\nItem #${i}`

    if (mod < 4) {
      // 40% notes (half article, half note)
      const id = `lib-note-${i}`
      if (!sampleNoteId) sampleNoteId = id
      else if (!secondNoteId) secondNoteId = id
      const isArticle = i % 2 === 0
      insertNote.run(
        id,
        `${isArticle ? '文章摘录' : '工程笔记'} ${i}${withKeyword}`,
        content,
        isArticle ? `https://example.com/articles/${i}` : null,
        i % 25 === 0 ? 1 : 0,
        ts,
        ts + 10,
      )
      updateMeta.run(
        isArticle ? 'article' : 'note',
        `摘要 ${i}`,
        JSON.stringify(i % 5 === 0 ? ['工程', 'AI'] : ['架构']),
        i % 20 === 0 ? 1 : 0,
        i < 75 && mod === 0 ? `是否采用方案 ${i}？` : '',
        'note',
        id,
      )
      if (i % 12 === 0) insertLink.run(collectionIds[i % collectionIds.length], 'note', id)
      if (i < 250 && i % 2 === 0) insertRecent.run('note', id, ts * 1000)
    } else if (mod === 4) {
      // 10% inbox
      const id = `inbox-${i}`
      insertInbox.run(id, `收集 ${i}`, content, `https://example.com/inbox/${i}`, 'inbox', ts, ts)
    } else if (mod === 5 || mod === 6) {
      // 20% tools
      const info = insertTool.run(`Tool ${i}`, `https://github.com/org/tool-${i}`, content, ts, ts)
      if (i % 15 === 0) {
        insertLink.run(collectionIds[i % collectionIds.length], 'tool', String(info.lastInsertRowid))
      }
    } else if (mod === 7) {
      // 10% prompts
      insertPrompt.run(`Prompt ${i}`, content, null, ts, ts)
    } else if (mod === 8) {
      // 10% x_drafts (inspiration)
      insertDraft.run(`xd-${i}`, content, null, 'pending', ts, ts)
    } else {
      // 10% posts
      insertPost.run(`post-${i}`, `文章 ${i}`, content, '<p>post</p>', null, ts, ts)
    }
  }
  sqlite.exec('COMMIT')

  return { sampleNoteId, secondNoteId, collectionId: collectionIds[0] }
}

// ---------- Legacy queries (Before) ----------
const LEGACY_FIELDS = `v.kind,v.id,COALESCE(NULLIF(m.display_title,''),v.title) AS title,substr(v.content,1,240) AS content,v.source_url,v.created_at,v.updated_at,
 COALESCE(NULLIF(m.content_type,''),v.kind) AS content_type,COALESCE(m.summary,'') AS summary,
 COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
 COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
 COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite,
 MAX(v.archived,COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision`
const LEGACY_FROM =
  'library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id'

function runLegacySuite(sqlite, ctx) {
  const decisionsList = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('[]')), phrase AS (SELECT '' AS value)
     SELECT ${LEGACY_FIELDS},0 AS collection_pinned FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND v.kind!='post'
       AND length(trim(COALESCE(m.decision_question,'')))>0
     ORDER BY v.created_at DESC,v.kind,v.id LIMIT 1 OFFSET 0`,
  )
  const decisionsCount = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('[]')), phrase AS (SELECT '' AS value)
     SELECT COUNT(*) AS total FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND v.kind!='post'
       AND length(trim(COALESCE(m.decision_question,'')))>0`,
  )
  const defaultList = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('[]')), phrase AS (SELECT '' AS value)
     SELECT ${LEGACY_FIELDS},0 AS collection_pinned FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND v.kind!='post'
     ORDER BY v.created_at DESC,v.kind,v.id LIMIT 30 OFFSET 0`,
  )
  const defaultCount = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('[]')), phrase AS (SELECT '' AS value)
     SELECT COUNT(*) AS total FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0 AND v.kind!='post'`,
  )
  const listCols = sqlite.prepare(
    `SELECT p.id,p.title,p.description,p.revision,p.status,
      COALESCE((SELECT pinned FROM admin_collection_preferences a WHERE a.collection_id=p.id),0) AS pinned,
      COALESCE((SELECT sort_order FROM admin_collection_preferences a WHERE a.collection_id=p.id),0) AS sort_order,
      (SELECT COUNT(*) FROM library_members l JOIN library_content v ON v.kind=l.kind AND v.id=l.item_id
        LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id
        WHERE l.collection_id=p.id AND v.kind!='inspiration' AND v.archived=0 AND COALESCE(m.archived,0)=0) AS item_count
     FROM projects p WHERE p.status!='archived' ORDER BY pinned DESC,sort_order,p.updated_at DESC,p.id`,
  )
  const getItem = sqlite.prepare(
    `SELECT ${LEGACY_FIELDS.replace('substr(v.content,1,240) AS content', 'v.content')}
     FROM ${LEGACY_FROM} WHERE v.kind=? AND v.id=?`,
  )
  const getItemCols = sqlite.prepare(
    `SELECT p.id,p.title FROM projects p JOIN library_members l ON l.collection_id=p.id
     WHERE l.kind=? AND l.item_id=? AND p.status!='archived' ORDER BY p.title`,
  )
  const recentWrite = sqlite.prepare(
    'INSERT INTO admin_recent_items(kind,item_id,viewed_at) VALUES (?,?,?) ON CONFLICT(kind,item_id) DO UPDATE SET viewed_at=excluded.viewed_at',
  )
  const recentTrim = sqlite.prepare(
    'DELETE FROM admin_recent_items WHERE rowid NOT IN (SELECT rowid FROM admin_recent_items ORDER BY viewed_at DESC,rowid DESC LIMIT 100)',
  )
  const kwTitle = "COALESCE(NULLIF(m.display_title,''),v.title)"
  const kwText = `${kwTitle} || char(10) || COALESCE(m.summary,'') || char(10) || COALESCE(m.topics_json,'') || char(10) || COALESCE(m.saved_reason,'') || char(10) || v.content || char(10) || COALESCE(v.source_url,'')`
  const kwList = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('["playwright","浏览器"]')), phrase AS (SELECT 'playwright 浏览器' AS value)
     SELECT ${LEGACY_FIELDS},0 AS collection_pinned FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0
       AND NOT EXISTS (SELECT 1 FROM terms WHERE instr(lower(${kwText}),terms.value)=0)
     ORDER BY v.created_at DESC,v.kind,v.id LIMIT 30 OFFSET 0`,
  )
  const kwCount = sqlite.prepare(
    `WITH terms AS (SELECT value FROM json_each('["playwright","浏览器"]')), phrase AS (SELECT 'playwright 浏览器' AS value)
     SELECT COUNT(*) AS total FROM ${LEGACY_FROM}
     WHERE v.kind!='inspiration' AND MAX(v.archived,COALESCE(m.archived,0))=0
       AND NOT EXISTS (SELECT 1 FROM terms WHERE instr(lower(${kwText}),terms.value)=0)`,
  )

  const layoutDecisions = measure(() => {
    decisionsList.all()
    decisionsCount.get()
  })
  const searchDefault = measure(() => {
    defaultList.all()
    defaultCount.get()
  })
  const collections = measure(() => {
    listCols.all()
  })
  const singleItem = measure(() => {
    getItem.get('note', ctx.sampleNoteId)
    getItemCols.all('note', ctx.sampleNoteId)
  })
  const keywordSearch = measure(() => {
    kwList.all()
    kwCount.get()
  })

  // Full cold load (Before): layout decisions + search + listCollections x3 + getItem x2 + recent write
  const coldLoadSql = measure(() => {
    decisionsList.all()
    decisionsCount.get()
    defaultList.all()
    defaultCount.get()
    listCols.all()
    getItem.get('note', ctx.sampleNoteId)
    getItemCols.all('note', ctx.sampleNoteId)
    // Hydration mount: GET /usage
    listCols.all()
    // POST /usage action=read: getItem + recent write + reload()
    getItem.get('note', ctx.sampleNoteId)
    getItemCols.all('note', ctx.sampleNoteId)
    recentWrite.run('note', ctx.sampleNoteId, Date.now())
    recentTrim.run()
    listCols.all()
  })

  // Item click switch (Before): full SSR (search + listCollections + getItem) + read (getItem + write + reload)
  const switchItemSql = measure(() => {
    defaultList.all()
    defaultCount.get()
    listCols.all()
    getItem.get('note', ctx.secondNoteId)
    getItemCols.all('note', ctx.secondNoteId)
    getItem.get('note', ctx.secondNoteId)
    getItemCols.all('note', ctx.secondNoteId)
    recentWrite.run('note', ctx.secondNoteId, Date.now())
    recentTrim.run()
    listCols.all()
  })

  return {
    layoutDecisions,
    searchDefault,
    collections,
    singleItem,
    keywordSearch,
    coldLoadSql,
    switchItemSql,
    // Serial RTT count:
    // Cold load: 4 SSR serial RTTs (layout -> search+cols -> getItem1 -> getItem2) + 4 client RTTs (usage + read.getItem1 + read.getItem2 + read.write + reload) = 8 RTTs
    coldLoadRtts: 8,
    // Item switch: 3 SSR serial RTTs + 3 client read RTTs = 6 RTTs
    switchItemRtts: 6,
  }
}

// ---------- Optimized queries (After) ----------
const PROJ_FIELDS = `m.kind,m.item_id AS id,COALESCE(NULLIF(m.display_title,''),m.source_title) AS title,
 m.content_preview AS content,m.source_url,m.source_created_at AS created_at,m.source_updated_at AS updated_at,
 COALESCE(NULLIF(m.content_type,''),m.kind) AS content_type,COALESCE(m.summary,'') AS summary,
 COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
 COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
 COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite,
 m.effective_archived AS archived,COALESCE(m.revision,1) AS revision`

function runOptimizedSuite(sqlite, ctx) {
  const decisionsCount = sqlite.prepare(
    `SELECT COUNT(*) AS total FROM library_metadata
     WHERE has_decision=1 AND effective_archived=0 AND kind!='inspiration' AND kind!='post'`,
  )
  const pinnedCols = sqlite.prepare(
    `SELECT p.id,p.title,p.description,p.revision,p.status,a.pinned,a.sort_order,0 AS item_count
     FROM admin_collection_preferences a
     JOIN projects p ON p.id=a.collection_id
     WHERE a.pinned=1 AND p.status!='archived'
     ORDER BY a.sort_order,p.updated_at DESC,p.id LIMIT 6`,
  )
  const defaultList = sqlite.prepare(
    `SELECT ${PROJ_FIELDS},0 AS collection_pinned FROM library_metadata m
     WHERE m.effective_archived=0 AND m.kind!='inspiration' AND m.kind!='post'
     ORDER BY m.source_created_at DESC,m.kind,m.item_id LIMIT 30 OFFSET 0`,
  )
  const defaultCount = sqlite.prepare(
    `SELECT COUNT(*) AS total FROM library_metadata m
     WHERE m.effective_archived=0 AND m.kind!='inspiration' AND m.kind!='post'`,
  )
  const listCols = sqlite.prepare(
    `WITH member_counts AS (
      SELECT l.collection_id, COUNT(*) AS item_count
      FROM library_members l
      JOIN library_metadata m ON m.kind=l.kind AND m.item_id=l.item_id
      WHERE m.kind!='inspiration' AND m.effective_archived=0
      GROUP BY l.collection_id
    )
    SELECT p.id,p.title,p.description,p.revision,p.status,
      COALESCE(a.pinned,0) AS pinned,COALESCE(a.sort_order,0) AS sort_order,
      COALESCE(mc.item_count,0) AS item_count
    FROM projects p
    LEFT JOIN admin_collection_preferences a ON a.collection_id=p.id
    LEFT JOIN member_counts mc ON mc.collection_id=p.id
    WHERE p.status!='archived'
    ORDER BY pinned DESC,sort_order,p.updated_at DESC,p.id`,
  )
  const getNote = sqlite.prepare(
    `SELECT 'note' AS kind,s.id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
      s.content,s.source_url,s.created_at,s.updated_at,
      COALESCE(NULLIF(m.content_type,''),'note') AS content_type,COALESCE(m.summary,'') AS summary,
      COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
      COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
      COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite,
      MAX(s.archived,COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
     FROM notes s
     LEFT JOIN library_metadata m ON m.kind='note' AND m.item_id=s.id
     WHERE s.id=?`,
  )
  const getNoteCols = sqlite.prepare(
    `SELECT p.id,p.title FROM project_links l JOIN projects p ON p.id=l.project_id
     WHERE l.kind='note' AND l.target_id=? AND p.status!='archived' ORDER BY p.title`,
  )
  const fastReadInsert = sqlite.prepare(
    `INSERT INTO admin_recent_items(kind,item_id,viewed_at)
     SELECT ?,?,? WHERE EXISTS (
       SELECT 1 FROM library_metadata WHERE kind=? AND item_id=? AND effective_archived=0
     )
     ON CONFLICT(kind,item_id) DO UPDATE SET viewed_at=excluded.viewed_at`,
  )
  const recentTrim = sqlite.prepare(
    'DELETE FROM admin_recent_items WHERE rowid NOT IN (SELECT rowid FROM admin_recent_items ORDER BY viewed_at DESC,rowid DESC LIMIT 100)',
  )
  const kwTitle = "COALESCE(NULLIF(m.display_title,''),v.title)"
  const kwText = `${kwTitle} || char(10) || COALESCE(m.summary,'') || char(10) || COALESCE(m.topics_json,'') || char(10) || COALESCE(m.saved_reason,'') || char(10) || v.content || char(10) || COALESCE(v.source_url,'')`
  const kwSinglePass = sqlite.prepare(
    `WITH core_sources AS (
      SELECT 'note' AS kind,id,title,content,source_url,created_at,updated_at,archived FROM notes WHERE archived=0
      UNION ALL SELECT 'inbox',id,title,content,source_url,created_at,updated_at,status!='inbox' FROM inbox_items WHERE status='inbox'
      UNION ALL SELECT 'tool',CAST(id AS TEXT),name,COALESCE(description,''),url,created_at,updated_at,0 FROM tools
      UNION ALL SELECT 'prompt',CAST(id AS TEXT),title,prompt,source_url,created_at,updated_at,0 FROM prompts
      LIMIT -1
    ),
    search_sources AS (
      SELECT * FROM core_sources
      UNION ALL SELECT 'artifact',artifact_key,title,summary,public_url,first_seen_at,updated_at,status!='active' FROM knowledge_artifacts WHERE status='active'
      UNION ALL SELECT 'post',slug,title,content,source_url,published_at,updated_at,deleted_at IS NOT NULL FROM posts WHERE deleted_at IS NULL
    )
    SELECT ${LEGACY_FIELDS},0 AS collection_pinned,COUNT(*) OVER() AS total_count
    FROM search_sources v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id
    WHERE MAX(v.archived,COALESCE(m.archived,0))=0
      AND instr(lower(${kwText}),'playwright')>0
      AND instr(lower(${kwText}),'浏览器')>0
    ORDER BY v.created_at DESC,v.kind,v.id LIMIT 30 OFFSET 0`,
  )

  const layoutDecisions = measure(() => {
    decisionsCount.get()
  })
  const searchDefault = measure(() => {
    defaultList.all()
    defaultCount.get()
  })
  const collections = measure(() => {
    listCols.all()
  })
  const singleItem = measure(() => {
    getNote.get(ctx.sampleNoteId)
    getNoteCols.all(ctx.sampleNoteId)
  })
  const keywordSearch = measure(() => {
    kwSinglePass.all()
  })

  // Full cold load (After): layout (decisions + pinned) + parallel (search + listCollections + getItem) + silent read (no reload!)
  const coldLoadSql = measure(() => {
    decisionsCount.get()
    pinnedCols.all()
    defaultList.all()
    defaultCount.get()
    listCols.all()
    getNote.get(ctx.sampleNoteId)
    getNoteCols.all(ctx.sampleNoteId)
    fastReadInsert.run('note', ctx.sampleNoteId, Date.now(), 'note', ctx.sampleNoteId)
    recentTrim.run()
  })

  // Item click switch (After): ONLY action='get' (1 batch) + background silent read (no SSR, no list, no collections)
  const switchItemSql = measure(() => {
    getNote.get(ctx.secondNoteId)
    getNoteCols.all(ctx.secondNoteId)
  })

  // EXPLAIN QUERY PLAN verification
  const plans = {
    defaultList: sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT ${PROJ_FIELDS},0 AS collection_pinned FROM library_metadata m
         WHERE m.effective_archived=0 AND m.kind!='inspiration' AND m.kind!='post'
         ORDER BY m.source_created_at DESC,m.kind,m.item_id LIMIT 30 OFFSET 0`,
      )
      .all()
      .map((r) => r.detail),
    decisions: sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT COUNT(*) AS total FROM library_metadata
         WHERE has_decision=1 AND effective_archived=0 AND kind!='inspiration' AND kind!='post'`,
      )
      .all()
      .map((r) => r.detail),
    singleItem: sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT s.id,s.title FROM notes s
         LEFT JOIN library_metadata m ON m.kind='note' AND m.item_id=s.id WHERE s.id=?`,
      )
      .all(ctx.sampleNoteId)
      .map((r) => r.detail),
    collections: sqlite
      .prepare(
        `EXPLAIN QUERY PLAN WITH member_counts AS (
          SELECT l.collection_id, COUNT(*) AS item_count
          FROM library_members l
          JOIN library_metadata m ON m.kind=l.kind AND m.item_id=l.item_id
          WHERE m.kind!='inspiration' AND m.effective_archived=0
          GROUP BY l.collection_id
        )
        SELECT p.id,COALESCE(mc.item_count,0) FROM projects p
        LEFT JOIN member_counts mc ON mc.collection_id=p.id WHERE p.status!='archived'`,
      )
      .all()
      .map((r) => r.detail),
  }

  return {
    layoutDecisions,
    searchDefault,
    collections,
    singleItem,
    keywordSearch,
    coldLoadSql,
    switchItemSql,
    // Parallel SSR: layout (1 RTT) -> Promise.all([search, cols, getItem]) (1 RTT) + silent background read (non-blocking) = 2 SSR RTTs
    coldLoadRtts: 2,
    // Client item switch: 1 API RTT (0 RTT on LRU cache hit)
    switchItemRtts: 1,
    plans,
  }
}

function fmt(ms) {
  return ms < 0.1 ? `${ms.toFixed(4)} ms` : `${ms.toFixed(2)} ms`
}

function ratio(before, after) {
  if (after <= 0) return '∞'
  return `${(before / after).toFixed(1)}x`
}

for (const n of [1000, 5000]) {
  console.log(`\n==================== BENCHMARK N = ${n} ====================`)
  const beforeDb = new DatabaseSync(':memory:')
  beforeDb.exec(SCHEMA_SQL)
  const beforeCtx = seedDatabase(beforeDb, n)
  const before = runLegacySuite(beforeDb, beforeCtx)
  beforeDb.close()

  const afterDb = new DatabaseSync(':memory:')
  afterDb.exec(SCHEMA_SQL)
  const afterCtx = seedDatabase(afterDb, n)
  const migStart = performance.now()
  afterDb.exec(MIGRATION_SQL)
  const migMs = performance.now() - migStart
  const after = runOptimizedSuite(afterDb, afterCtx)
  afterDb.close()

  console.log(`Migration backfill + index creation time (N=${n}): ${migMs.toFixed(2)} ms`)

  const rows = [
    ['Layout decisions badge', before.layoutDecisions, after.layoutDecisions],
    ['searchLibrary (default p1)', before.searchDefault, after.searchDefault],
    ['listCollections (15 cols)', before.collections, after.collections],
    ['getLibraryItem (note PK)', before.singleItem, after.singleItem],
    ['Keyword search (2 terms)', before.keywordSearch, after.keywordSearch],
    ['Cold load total SQL', before.coldLoadSql, after.coldLoadSql],
    ['Item switch total SQL', before.switchItemSql, after.switchItemSql],
  ]

  console.log('\n[Pure SQL Latency (node:sqlite)]')
  console.log(
    '| Scenario | Before P50 | Before P95 | After P50 | After P95 | Speedup (P50) |',
  )
  console.log('|---|---:|---:|---:|---:|---:|')
  for (const [label, b, a] of rows) {
    console.log(
      `| ${label} | ${fmt(b.p50)} | ${fmt(b.p95)} | ${fmt(a.p50)} | ${fmt(a.p95)} | **${ratio(b.p50, a.p50)}** |`,
    )
  }

  const beforeColdE2e = before.coldLoadRtts * D1_RTT_MS + before.coldLoadSql.p50
  const afterColdE2e = after.coldLoadRtts * D1_RTT_MS + after.coldLoadSql.p50
  const beforeSwitchE2e = before.switchItemRtts * D1_RTT_MS + before.switchItemSql.p50
  const afterSwitchE2e = after.switchItemRtts * D1_RTT_MS + after.switchItemSql.p50

  console.log(`\n[Simulated Cloudflare D1 E2E (RTT=${D1_RTT_MS}ms)]`)
  console.log(
    `- Cold load (?item=...): ${before.coldLoadRtts} RTT + ${fmt(before.coldLoadSql.p50)} = ${fmt(beforeColdE2e)} -> ${after.coldLoadRtts} RTT + ${fmt(after.coldLoadSql.p50)} = ${fmt(afterColdE2e)} (**${ratio(beforeColdE2e, afterColdE2e)}**)`,
  )
  console.log(
    `- Item click switch:     ${before.switchItemRtts} RTT + ${fmt(before.switchItemSql.p50)} = ${fmt(beforeSwitchE2e)} -> ${after.switchItemRtts} RTT + ${fmt(after.switchItemSql.p50)} = ${fmt(afterSwitchE2e)} (**${ratio(beforeSwitchE2e, afterSwitchE2e)}**, LRU hit <1ms)`,
  )

  if (n === 5000) {
    console.log('\n[EXPLAIN QUERY PLAN (After, N=5000)]')
    for (const [k, lines] of Object.entries(after.plans)) {
      console.log(`- ${k}:`)
      for (const line of lines) console.log(`    ${line}`)
    }
  }
}
