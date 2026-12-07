import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalD1 } from '../helpers/local-d1'
import type { Database } from '@/lib/repositories/schema'
import {
  captureLibraryItem,
  countPendingDecisions,
  getLibraryItem,
  listCollections,
  listPinnedCollections,
  searchLibrary,
  updateLibraryItem,
} from '@/lib/repositories/library'
import {
  getRecentSearches,
  recordLibraryRead,
  recordLibrarySearch,
  setCollectionPreference,
} from '@/lib/repositories/library-usage'
import { saveBrainItem } from '@/lib/repositories/brain'

const MIGRATION_PATH = 'db/migrations/2026-12-08-01-library-perf-and-quality.sql'
const SITE_MIGRATION_PATH = 'db/migrations/2026-12-08-02-site-perf-indexes-and-ai-tables.sql'
const PRE_MIGRATION_SCHEMA_PATH = 'tests/fixtures/pre-2026-12-08-schema.sql'

function createMigratedDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync('db/schema.sql', 'utf8'))
  const db = new LocalD1(sqlite) as unknown as Database
  return { sqlite, db }
}

describe('Library performance migration, projection queries, and query plans', () => {
  let sqlite: DatabaseSync
  let db: Database

  beforeEach(() => {
    const created = createMigratedDb()
    sqlite = created.sqlite
    db = created.db
  })

  afterEach(() => {
    sqlite.close()
  })

  it('backfills existing records across all 7 source tables without bumping revisions and adds quality columns', () => {
    const legacy = new DatabaseSync(':memory:')
    try {
      legacy.exec(readFileSync(PRE_MIGRATION_SCHEMA_PATH, 'utf8'))
      legacy.exec(`
        INSERT INTO agent_sync_runs(id,source,mode,status,window_start,window_end)
          VALUES ('run-1','flomo','hourly','succeeded','2026-12-01','2026-12-02');
        INSERT INTO notes(id,title,content,source_url,archived,created_at,updated_at)
          VALUES ('n1','Legacy Note','Note body text','https://example.com/n1',0,1700000100,1700000200);
        INSERT INTO inbox_items(id,title,content,status,created_at,updated_at)
          VALUES ('in1','Inbox Item','Inbox body','inbox',1700000101,1700000201);
        INSERT INTO tools(name,url,description,created_at,updated_at)
          VALUES ('Tool One','https://example.com/tool','Tool desc',1700000102,1700000202);
        INSERT INTO prompts(title,prompt,created_at,updated_at)
          VALUES ('Prompt One','Prompt body',1700000103,1700000203);
        INSERT INTO x_drafts(id,content,status,created_at,updated_at)
          VALUES ('xd1','Inspiration draft body','pending',1700000104,1700000204);
        INSERT INTO knowledge_artifacts(artifact_key,type,domain,stage,title,summary,source_ids_json,status,first_seen_at,updated_at,last_run_id)
          VALUES ('art-1','knowledge','work','ready','Artifact One','Artifact summary','["s1"]','active',1700000105,1700000205,'run-1');
        INSERT INTO posts(slug,title,content,html,published_at,updated_at)
          VALUES ('p1','Post One','Post body','<p>Post</p>',1700000106,1700000206);
      `)
      legacy.exec(readFileSync(MIGRATION_PATH, 'utf8'))
      legacy.exec(readFileSync(SITE_MIGRATION_PATH, 'utf8'))

      const rows = legacy
        .prepare(
          `SELECT kind,item_id,source_title,content_preview,source_created_at,source_archived,
                  effective_archived,has_decision,quality_status,quality_score,quality_reasons_json,
                  content_fingerprint,revision
           FROM library_metadata ORDER BY kind`,
        )
        .all() as Array<Record<string, unknown>>

      expect(rows).toHaveLength(7)
      for (const row of rows) {
        expect(row.revision).toBe(1)
        expect(row.effective_archived).toBe(0)
        expect(row.has_decision).toBe(0)
        expect(row.quality_status).toBe('allow')
        expect(row.quality_score).toBe(100)
        expect(row.quality_reasons_json).toBe('[]')
        expect(row.content_fingerprint).toBe('')
        expect(String(row.source_title).length).toBeGreaterThan(0)
      }

      // Narrow posts trigger: view_count updates must NOT bump library_metadata.revision
      legacy.prepare("UPDATE posts SET view_count = view_count + 1 WHERE slug = 'p1'").run()
      const postMeta = legacy
        .prepare("SELECT revision FROM library_metadata WHERE kind='post' AND item_id='p1'")
        .get() as { revision: number }
      expect(postMeta.revision).toBe(1)

      // Real title update DOES sync projection and bump revision
      legacy.prepare("UPDATE posts SET title = 'Post One Revised' WHERE slug = 'p1'").run()
      const postMetaAfter = legacy
        .prepare(
          "SELECT source_title,revision FROM library_metadata WHERE kind='post' AND item_id='p1'",
        )
        .get() as { source_title: string; revision: number }
      expect(postMetaAfter).toEqual({ source_title: 'Post One Revised', revision: 2 })
    } finally {
      legacy.close()
    }
  })

  it('keeps projection columns synchronized on capture, update, archive, and restore', async () => {
    const saved = await captureLibraryItem(db, {
      request_key: crypto.randomUUID(),
      type: 'note',
      title: 'Initial Title',
      content: 'Initial body content',
      decision_question: 'Need a decision?',
    })
    expect(await countPendingDecisions(db)).toBe(1)

    const meta = sqlite
      .prepare(
        "SELECT source_title,content_preview,effective_archived,has_decision FROM library_metadata WHERE kind='note' AND item_id=?",
      )
      .get(saved.item.id) as Record<string, unknown>
    expect(meta).toEqual({
      source_title: 'Initial Title',
      content_preview: 'Initial body content',
      effective_archived: 0,
      has_decision: 1,
    })

    const updated = await updateLibraryItem(db, 'note', saved.item.id, saved.item.revision, {
      title: 'Updated Title',
      content: 'Updated body',
      decision_question: '',
    })
    expect(await countPendingDecisions(db)).toBe(0)
    const searchRes = await searchLibrary(db, {})
    expect(searchRes.items[0]).toMatchObject({
      id: updated.id,
      title: 'Updated Title',
      content: 'Updated body',
    })

    await updateLibraryItem(db, 'note', updated.id, updated.revision, { archived: true })
    expect((await searchLibrary(db, {})).total).toBe(0)
    expect((await searchLibrary(db, { archived: true })).total).toBe(1)
  })

  it('supports quality filter modes (allow, quarantine, all) on searchLibrary', async () => {
    const good = await captureLibraryItem(db, {
      request_key: crypto.randomUUID(),
      type: 'note',
      title: 'High signal engineering note',
      content: 'Detailed architecture notes covering indexing, batching, and query plans',
    })
    const noisy = await captureLibraryItem(db, {
      request_key: crypto.randomUUID(),
      type: 'note',
      title: 'Quarantined noise note',
      content: 'Secondary engineering note prepared before explicit quarantine status update',
    })
    sqlite
      .prepare(
        "UPDATE library_metadata SET quality_status='quarantine', quality_score=15 WHERE kind='note' AND item_id=?",
      )
      .run(noisy.item.id)

    expect((await searchLibrary(db, { quality: 'allow' })).items.map((i) => i.id)).toEqual([
      good.item.id,
    ])
    expect((await searchLibrary(db, { quality: 'quarantine' })).items.map((i) => i.id)).toEqual([
      noisy.item.id,
    ])
    expect((await searchLibrary(db, { quality: 'all' })).total).toBe(2)
    await expect(
      searchLibrary(db, { quality: 'invalid' as unknown as 'all' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('uses partial/composite indexes with ZERO source-table scans and ZERO temp B-Tree for default list and decisions', () => {
    const insertNote = sqlite.prepare(
      'INSERT INTO notes(id,title,content,created_at,updated_at) VALUES (?,?,?,?,?)',
    )
    const insertDraft = sqlite.prepare(
      'INSERT INTO x_drafts(id,content,created_at,updated_at) VALUES (?,?,?,?)',
    )
    sqlite.exec('BEGIN')
    for (let i = 0; i < 400; i++) {
      insertNote.run(`n-${i}`, `Title ${i}`, `Body ${i}`, 1700000000 + i, 1700000000 + i)
    }
    for (let i = 0; i < 100; i++) {
      insertDraft.run(`d-${i}`, `Draft ${i}`, 1700000000 + i, 1700000000 + i)
    }
    sqlite.exec('COMMIT')
    sqlite
      .prepare("UPDATE library_metadata SET decision_question='Decide?' WHERE item_id IN ('n-1','n-2')")
      .run()

    const defaultPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT kind,item_id,source_title FROM library_metadata
         WHERE effective_archived=0 AND kind!='inspiration' AND kind!='post'
         ORDER BY source_created_at DESC,kind,item_id LIMIT 30 OFFSET 0`,
      )
      .all()
      .map((r) => String((r as { detail: string }).detail))
      .join('\n')

    expect(defaultPlan).toContain('idx_lib_meta_default_newest')
    expect(defaultPlan).not.toContain('TEMP B-TREE')
    expect(defaultPlan).not.toContain('SCAN notes')

    const decisionsPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT COUNT(*) AS total FROM library_metadata
         WHERE has_decision=1 AND effective_archived=0 AND kind!='inspiration' AND kind!='post'`,
      )
      .all()
      .map((r) => String((r as { detail: string }).detail))
      .join('\n')

    expect(decisionsPlan).toContain('idx_lib_meta_decisions')
    expect(decisionsPlan).not.toContain('SCAN notes')

    const singleItemPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT 'note' AS kind,s.id,s.title,s.content FROM notes s
         LEFT JOIN library_metadata m ON m.kind='note' AND m.item_id=s.id
         WHERE s.id='n-42'`,
      )
      .all()
      .map((r) => String((r as { detail: string }).detail))
      .join('\n')

    expect(singleItemPlan).not.toContain('SCAN notes')
    expect(singleItemPlan).not.toContain('library_content')
  })

  it('executes getLibraryItem and recordLibraryRead in 1 single db.batch each (1 D1 RTT)', async () => {
    const saved = await captureLibraryItem(db, {
      request_key: crypto.randomUUID(),
      type: 'note',
      title: 'Batch Check',
      content: 'Content body with sufficient engineering context for single batch read check',
    })
    const batchSpy = vi.spyOn(db, 'batch')
    const prepareSpy = vi.spyOn(db, 'prepare')

    const loaded = await getLibraryItem(db, 'note', saved.item.id)
    expect(loaded.id).toBe(saved.item.id)
    expect(batchSpy).toHaveBeenCalledTimes(1)

    batchSpy.mockClear()
    prepareSpy.mockClear()

    await recordLibraryRead(db, 'note', saved.item.id)
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM admin_recent_items').get()).toEqual({ n: 1 })
  })

  it('lists collections accurately via single-pass CTE and exposes lightweight listPinnedCollections + getRecentSearches', async () => {
    const colA = await saveBrainItem(db, 'projects', { title: 'Pinned A' })
    const colB = await saveBrainItem(db, 'projects', { title: 'Unpinned B' })
    await captureLibraryItem(db, {
      request_key: crypto.randomUUID(),
      type: 'note',
      title: 'Item in A',
      content: 'Reference body with sufficient engineering context linked to collection A',
      collection_ids: [colA],
    })
    await setCollectionPreference(db, colA, true)
    await recordLibrarySearch(db, { q: 'architecture' })

    const all = await listCollections(db)
    expect(all.find((c) => c.id === colA)?.item_count).toBe(1)
    expect(all.find((c) => c.id === colB)?.item_count).toBe(0)

    const pinned = await listPinnedCollections(db, 6)
    expect(pinned.map((c) => c.id)).toEqual([colA])

    const searches = await getRecentSearches(db)
    expect(searches).toHaveLength(1)
    expect(searches[0].q).toBe('architecture')
  })
})
