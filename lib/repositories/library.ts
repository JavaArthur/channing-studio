import type { Database } from './schema'
import { BrainApiError } from '@/lib/agent-brain/validation'
import {
  canonicalSource,
  captureSchema,
  libraryChangesSchema,
  librarySearchSchema,
  parseLibrary,
} from '@/lib/library/validation'
import {
  libraryHref,
  type LibraryItem,
  type LibraryKind,
  type LibraryQuery,
} from '@/lib/library/types'
import { searchTerms, searchMatch } from '@/lib/library/search'
import { journalTopics } from '@/lib/library/journal'
import {
  canonicalizeSourceUrl,
  computeContentFingerprint,
  evaluateLibraryQuality,
  normalizeTitleForDedupe,
  type QualityEvaluation,
} from '@/lib/library/quality'
import {
  findActiveLibraryDuplicate,
  getQualityGateConfig,
  QualityGateError,
  updateLibraryQualityMetadata,
} from '@/lib/library/quality-config'
import { PUBLIC_CACHE_TAGS, revalidatePublicTags } from '@/lib/public-cache'
import type { z } from 'zod'

export type LibraryQualityFilter =
  | 'allow'
  | 'quarantine'
  | 'quarantined'
  | 'clean'
  | 'flagged'
  | 'all'

export type LibrarySearchInput = LibraryQuery & {
  quality?: LibraryQualityFilter
}

const QUALITY_FILTERS = new Set<string>([
  'allow',
  'quarantine',
  'quarantined',
  'clean',
  'flagged',
  'all',
])

const projectionSupportCache = new WeakMap<object, boolean>()

function isMissingProjectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return /no such column:\s*(?:m\.)?(effective_archived|source_title|content_preview|source_url|source_created_at|source_updated_at|source_archived|has_decision|quality_status)/i.test(
    error.message,
  )
}

function qualityClauseFor(quality?: LibraryQualityFilter): string | null {
  if (!quality || quality === 'all') return null
  if (quality === 'allow' || quality === 'clean') {
    return "COALESCE(m.quality_status,'allow') NOT IN ('quarantine','quarantined')"
  }
  if (quality === 'quarantine' || quality === 'quarantined') {
    return "COALESCE(m.quality_status,'allow') IN ('quarantine','quarantined')"
  }
  if (quality === 'flagged') {
    return "m.quality_status='flagged'"
  }
  return null
}

type Row = Omit<LibraryItem, 'topics' | 'favorite' | 'archived' | 'href'> & {
  topics_json: string
  favorite: number
  archived: number
}

type WindowRow = Row & { total_count?: number }

const legacyFields = `v.kind,v.id,COALESCE(NULLIF(m.display_title,''),v.title) AS title,v.content,v.source_url,v.created_at,v.updated_at,
 COALESCE(NULLIF(m.content_type,''),v.kind) AS content_type,COALESCE(m.summary,'') AS summary,
 COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
 COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
 COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite,
 MAX(v.archived,COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision`

const legacyFrom =
  'library_content v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id'

const projectionFields = `m.kind,m.item_id AS id,COALESCE(NULLIF(m.display_title,''),m.source_title) AS title,
 m.content_preview AS content,m.source_url,m.source_created_at AS created_at,m.source_updated_at AS updated_at,
 COALESCE(NULLIF(m.content_type,''),m.kind) AS content_type,COALESCE(m.summary,'') AS summary,
 COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
 COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
 COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite,
 m.effective_archived AS archived,COALESCE(m.revision,1) AS revision`

function decorate(row: WindowRow): LibraryItem {
  let topics: string[] = []
  try {
    const value = JSON.parse(row.topics_json)
    if (Array.isArray(value)) topics = value.filter((t) => typeof t === 'string')
  } catch {}
  const { topics_json: _topics, total_count: _total, ...rest } = row
  void _topics
  void _total
  let sourceUrl: string | null = null
  try {
    const url = new URL(row.source_url || '')
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
      sourceUrl = url.href
  } catch {}
  return {
    ...rest,
    source_url: sourceUrl,
    topics,
    favorite: !!row.favorite,
    archived: !!row.archived,
    href: libraryHref(row.kind, row.id),
  }
}

function buildSingleKindItemQuery(kind: LibraryKind, id: string): { sql: string; bindings: unknown[] } {
  const metaTail = `COALESCE(NULLIF(m.content_type,''),?) AS content_type,COALESCE(m.summary,'') AS summary,
    COALESCE(m.saved_reason,'') AS saved_reason,COALESCE(m.topics_json,'[]') AS topics_json,
    COALESCE(m.submitted_by,'unknown') AS submitted_by,COALESCE(m.source_status,'unknown') AS source_status,
    COALESCE(m.decision_question,'') AS decision_question,COALESCE(m.favorite,0) AS favorite`

  switch (kind) {
    case 'note':
      return {
        sql: `SELECT 'note' AS kind,s.id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
          s.content,s.source_url,s.created_at,s.updated_at,${metaTail},
          MAX(s.archived,COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
          FROM notes s
          LEFT JOIN library_metadata m ON m.kind='note' AND m.item_id=s.id
          WHERE s.id=?`,
        bindings: ['note', id],
      }
    case 'inbox':
      return {
        sql: `SELECT 'inbox' AS kind,s.id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
          s.content,s.source_url,s.created_at,s.updated_at,${metaTail},
          MAX(s.status!='inbox',COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
          FROM inbox_items s
          LEFT JOIN library_metadata m ON m.kind='inbox' AND m.item_id=s.id
          WHERE s.id=?`,
        bindings: ['inbox', id],
      }
    case 'tool':
      return {
        sql: `SELECT 'tool' AS kind,CAST(s.id AS TEXT) AS id,COALESCE(NULLIF(m.display_title,''),s.name) AS title,
          COALESCE(s.description,'') AS content,s.url AS source_url,s.created_at,s.updated_at,${metaTail},
          COALESCE(m.archived,0) AS archived,COALESCE(m.revision,1) AS revision
          FROM tools s
          LEFT JOIN library_metadata m ON m.kind='tool' AND m.item_id=CAST(s.id AS TEXT)
          WHERE s.id=CAST(? AS INTEGER) AND CAST(s.id AS TEXT)=?`,
        bindings: ['tool', id, id],
      }
    case 'prompt':
      return {
        sql: `SELECT 'prompt' AS kind,CAST(s.id AS TEXT) AS id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
          s.prompt AS content,s.source_url,s.created_at,s.updated_at,${metaTail},
          COALESCE(m.archived,0) AS archived,COALESCE(m.revision,1) AS revision
          FROM prompts s
          LEFT JOIN library_metadata m ON m.kind='prompt' AND m.item_id=CAST(s.id AS TEXT)
          WHERE s.id=CAST(? AS INTEGER) AND CAST(s.id AS TEXT)=?`,
        bindings: ['prompt', id, id],
      }
    case 'inspiration':
      return {
        sql: `SELECT 'inspiration' AS kind,s.id,COALESCE(NULLIF(m.display_title,''),substr(s.content,1,80)) AS title,
          s.content,s.source_url,s.created_at,s.updated_at,${metaTail},
          MAX(s.status='discarded',COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
          FROM x_drafts s
          LEFT JOIN library_metadata m ON m.kind='inspiration' AND m.item_id=s.id
          WHERE s.id=?`,
        bindings: ['inspiration', id],
      }
    case 'artifact':
      return {
        sql: `SELECT 'artifact' AS kind,s.artifact_key AS id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
          s.summary AS content,s.public_url AS source_url,s.first_seen_at AS created_at,s.updated_at,${metaTail},
          MAX(s.status!='active',COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
          FROM knowledge_artifacts s
          LEFT JOIN library_metadata m ON m.kind='artifact' AND m.item_id=s.artifact_key
          WHERE s.artifact_key=?`,
        bindings: ['artifact', id],
      }
    case 'post':
      return {
        sql: `SELECT 'post' AS kind,s.slug AS id,COALESCE(NULLIF(m.display_title,''),s.title) AS title,
          s.content,s.source_url,s.published_at AS created_at,s.updated_at,${metaTail},
          MAX(s.deleted_at IS NOT NULL,COALESCE(m.archived,0)) AS archived,COALESCE(m.revision,1) AS revision
          FROM posts s
          LEFT JOIN library_metadata m ON m.kind='post' AND m.item_id=s.slug
          WHERE s.slug=?`,
        bindings: ['post', id],
      }
  }
}

function buildItemCollectionsQuery(kind: LibraryKind, id: string): { sql: string; bindings: unknown[] } {
  if (kind === 'post') {
    return {
      sql: `SELECT DISTINCT p.id,p.title
        FROM project_links l
        JOIN projects p ON p.id=l.project_id
        WHERE l.kind='post'
          AND l.target_id IN (?,COALESCE((SELECT CAST(id AS TEXT) FROM posts WHERE slug=?),?))
          AND p.status!='archived'
        ORDER BY p.title`,
      bindings: [id, id, id],
    }
  }
  if (kind === 'note' || kind === 'tool' || kind === 'prompt') {
    return {
      sql: `SELECT p.id,p.title
        FROM project_links l
        JOIN projects p ON p.id=l.project_id
        WHERE l.kind=? AND l.target_id=? AND p.status!='archived'
        ORDER BY p.title`,
      bindings: [kind, id],
    }
  }
  return {
    sql: `SELECT p.id,p.title
      FROM library_collection_links l
      JOIN projects p ON p.id=l.collection_id
      WHERE l.kind=? AND l.item_id=? AND p.status!='archived'
      ORDER BY p.title`,
    bindings: [kind, id],
  }
}

export async function getLibraryItem(
  db: Database,
  kind: LibraryKind,
  id: string,
): Promise<LibraryItem> {
  const itemQuery = buildSingleKindItemQuery(kind, id)
  const colQuery = buildItemCollectionsQuery(kind, id)
  const [itemRes, colRes] = (await db.batch([
    db.prepare(itemQuery.sql).bind(...itemQuery.bindings),
    db.prepare(colQuery.sql).bind(...colQuery.bindings),
  ])) as unknown as [
    { results: Row[] },
    { results: { id: string; title: string }[] },
  ]
  const row = itemRes.results[0]
  if (!row) throw new BrainApiError(404, '内容不存在')
  return { ...decorate(row), collections: colRes.results }
}

export async function countPendingDecisions(db: Database): Promise<number> {
  const fallback = async () => {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM library_content v
         LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id
         WHERE v.kind!='inspiration' AND v.kind!='post'
           AND MAX(v.archived,COALESCE(m.archived,0))=0
           AND length(trim(COALESCE(m.decision_question,'')))>0`,
      )
      .first<{ total: number }>()
    return row?.total ?? 0
  }

  if (projectionSupportCache.get(db) === false) return fallback()
  try {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM library_metadata
         WHERE has_decision=1
           AND effective_archived=0
           AND kind!='inspiration'
           AND kind!='post'`,
      )
      .first<{ total: number }>()
    projectionSupportCache.set(db, true)
    return row?.total ?? 0
  } catch (error) {
    if (isMissingProjectionError(error)) {
      projectionSupportCache.set(db, false)
      return fallback()
    }
    throw error
  }
}

async function searchLibraryProjection(
  db: Database,
  query: z.output<typeof librarySearchSchema>,
  quality?: LibraryQualityFilter,
) {
  const archivedFlag = query.archived ? 1 : 0
  const filters: string[] = [`m.effective_archived=${archivedFlag}`, "m.kind!='inspiration'"]
  const values: (string | number)[] = []

  if (query.kind === 'article') {
    filters.push("m.content_type='article'")
  } else if (query.kind) {
    filters.push('m.kind=?')
    values.push(query.kind)
    if (query.kind === 'note') filters.push("m.content_type!='article'")
  } else if (!query.collection && !query.recent) {
    filters.push("m.kind!='post'")
  }

  if (query.topic) {
    filters.push("EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value=?)")
    values.push(query.topic)
  }

  if (query.journal) {
    filters.push("m.kind='note' AND m.content_type!='article'")
    const topics =
      query.journal === 'all' ? Object.values(journalTopics) : [journalTopics[query.journal]]
    filters.push(
      "EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value IN (SELECT value FROM json_each(?)))",
    )
    values.push(JSON.stringify(topics))
  }

  if (query.favorite) filters.push('m.favorite=1')
  if (query.decisions) filters.push('m.has_decision=1')

  const qualityClause = qualityClauseFor(quality)
  if (qualityClause) filters.push(qualityClause)

  let fromClause = 'library_metadata m'
  let pinExpr = '0'
  const selectBindings: (string | number)[] = []

  if (query.recent) {
    fromClause = 'admin_recent_items r JOIN library_metadata m ON m.kind=r.kind AND m.item_id=r.item_id'
    if (query.collection) {
      filters.push(
        'EXISTS (SELECT 1 FROM library_members l WHERE l.kind=m.kind AND l.item_id=m.item_id AND l.collection_id=?)',
      )
      values.push(query.collection)
      pinExpr =
        'COALESCE((SELECT pinned FROM library_member_preferences p WHERE p.kind=m.kind AND p.item_id=m.item_id AND p.collection_id=?),0)'
      selectBindings.push(query.collection)
    }
  } else if (query.collection) {
    fromClause = `library_members l
      JOIN library_metadata m ON m.kind=l.kind AND m.item_id=l.item_id
      LEFT JOIN library_member_preferences p ON p.collection_id=l.collection_id AND p.kind=m.kind AND p.item_id=m.item_id`
    filters.unshift('l.collection_id=?')
    values.unshift(query.collection)
    pinExpr = 'COALESCE(p.pinned,0)'
  }

  const titleExpr = "COALESCE(NULLIF(m.display_title,''),m.source_title)"
  let order = {
    newest: 'm.source_created_at DESC',
    updated: 'm.source_updated_at DESC',
    title: `${titleExpr} COLLATE NOCASE`,
    relevance: 'm.source_created_at DESC',
  }[query.sort || 'newest']

  if (query.recent) order = `r.viewed_at DESC,${order}`
  if (query.collection) order = `collection_pinned DESC,${order}`

  const where = filters.join(' AND ')
  const page = query.page ?? 1
  const limit = query.limit ?? 30

  const [rows, count] = (await db.batch([
    db
      .prepare(
        `SELECT ${projectionFields},${pinExpr} AS collection_pinned
         FROM ${fromClause}
         WHERE ${where}
         ORDER BY ${order},m.kind,m.item_id
         LIMIT ? OFFSET ?`,
      )
      .bind(...selectBindings, ...values, limit, (page - 1) * limit),
    db
      .prepare(`SELECT COUNT(*) AS total FROM ${fromClause} WHERE ${where}`)
      .bind(...values),
  ])) as unknown as [
    { results: Row[]; meta?: { rows_read?: number } },
    { results: { total: number }[]; meta?: { rows_read?: number } },
  ]

  const total = count.results[0]?.total ?? 0
  return {
    items: rows.results.map((row) => {
      const item = decorate(row)
      return {
        ...item,
        content: item.content.slice(0, 240),
      }
    }),
    total,
    page,
    limit,
    has_more: page * limit < total,
    ...(rows.meta?.rows_read !== undefined
      ? { rows_read: rows.meta.rows_read + (count.meta?.rows_read || 0) }
      : {}),
  }
}

function buildKeywordSourceCte(
  effectiveKind: LibraryKind | null,
  archived: boolean,
): { ctePrefix: string; fromTable: string } {
  if (effectiveKind === 'note') {
    const cond = archived ? '' : ' WHERE archived=0'
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'note' AS kind,id,title,content,source_url,created_at,updated_at,archived FROM notes${cond})`,
    }
  }
  if (effectiveKind === 'inbox') {
    const cond = archived ? '' : " WHERE status='inbox'"
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'inbox' AS kind,id,title,content,source_url,created_at,updated_at,status!='inbox' AS archived FROM inbox_items${cond})`,
    }
  }
  if (effectiveKind === 'tool') {
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'tool' AS kind,CAST(id AS TEXT) AS id,name AS title,COALESCE(description,'') AS content,url AS source_url,created_at,updated_at,0 AS archived FROM tools)`,
    }
  }
  if (effectiveKind === 'prompt') {
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'prompt' AS kind,CAST(id AS TEXT) AS id,title,prompt AS content,source_url,created_at,updated_at,0 AS archived FROM prompts)`,
    }
  }
  if (effectiveKind === 'artifact') {
    const cond = archived ? '' : " WHERE status='active'"
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'artifact' AS kind,artifact_key AS id,title,summary AS content,public_url AS source_url,first_seen_at AS created_at,updated_at,status!='active' AS archived FROM knowledge_artifacts${cond})`,
    }
  }
  if (effectiveKind === 'post') {
    const cond = archived ? '' : ' WHERE deleted_at IS NULL'
    return {
      ctePrefix: '',
      fromTable: `(SELECT 'post' AS kind,slug AS id,title,content,source_url,published_at AS created_at,updated_at,deleted_at IS NOT NULL AS archived FROM posts${cond})`,
    }
  }

  // Multi-table keyword search: excludes x_drafts completely, pushes archived=0 down,
  // and keeps each compound SELECT <= 4 terms to respect D1's 5-term compound limit.
  const noteCond = archived ? '' : ' WHERE archived=0'
  const inboxCond = archived ? '' : " WHERE status='inbox'"
  const artifactCond = archived ? '' : " WHERE status='active'"
  const postCond = archived ? '' : ' WHERE deleted_at IS NULL'

  const ctePrefix = `core_sources AS (
    SELECT 'note' AS kind,id,title,content,source_url,created_at,updated_at,archived FROM notes${noteCond}
    UNION ALL SELECT 'inbox',id,title,content,source_url,created_at,updated_at,status!='inbox' FROM inbox_items${inboxCond}
    UNION ALL SELECT 'tool',CAST(id AS TEXT),name,COALESCE(description,''),url,created_at,updated_at,0 FROM tools
    UNION ALL SELECT 'prompt',CAST(id AS TEXT),title,prompt,source_url,created_at,updated_at,0 FROM prompts
    LIMIT -1
  ),
  search_sources AS (
    SELECT * FROM core_sources
    UNION ALL SELECT 'artifact',artifact_key,title,summary,public_url,first_seen_at,updated_at,status!='active' FROM knowledge_artifacts${artifactCond}
    UNION ALL SELECT 'post',slug,title,content,source_url,published_at,updated_at,deleted_at IS NOT NULL FROM posts${postCond}
  ), `

  return { ctePrefix, fromTable: 'search_sources' }
}

async function searchLibraryKeyword(
  db: Database,
  query: z.output<typeof librarySearchSchema>,
  terms: string[],
  quality?: LibraryQualityFilter,
) {
  const page = query.page ?? 1
  const limit = query.limit ?? 30
  if (query.kind === 'inspiration') {
    return { items: [], total: 0, page, limit, has_more: false }
  }

  const effectiveKind: LibraryKind | null = query.journal
    ? 'note'
    : query.kind === 'article'
      ? 'note'
      : query.kind ?? null

  const { ctePrefix, fromTable } = buildKeywordSourceCte(effectiveKind, !!query.archived)
  const from = `${fromTable} v LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id`

  const filters = ['MAX(v.archived,COALESCE(m.archived,0))=?']
  const values: (string | number)[] = [query.archived ? 1 : 0]

  if (query.kind === 'article') filters.push("m.content_type='article'")
  else if (query.kind === 'note') filters.push("COALESCE(m.content_type,'')!='article'")

  const title = "COALESCE(NULLIF(m.display_title,''),v.title)"
  const text = `${title} || char(10) || COALESCE(m.summary,'') || char(10) || COALESCE(m.topics_json,'') || char(10) || COALESCE(m.saved_reason,'') || char(10) || v.content || char(10) || COALESCE(v.source_url,'')`
  for (const term of terms) {
    filters.push(`instr(lower(${text}),?)>0`)
    values.push(term)
  }

  if (query.collection) {
    filters.push(
      'EXISTS (SELECT 1 FROM library_members l WHERE l.kind=v.kind AND l.item_id=v.id AND l.collection_id=?)',
    )
    values.push(query.collection)
  }
  if (query.topic) {
    filters.push("EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value=?)")
    values.push(query.topic)
  }
  if (query.journal) {
    filters.push("COALESCE(m.content_type,'')!='article'")
    const topics =
      query.journal === 'all' ? Object.values(journalTopics) : [journalTopics[query.journal]]
    filters.push(
      "EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value IN (SELECT value FROM json_each(?)))",
    )
    values.push(JSON.stringify(topics))
  }
  if (query.favorite) filters.push('m.favorite=1')
  if (query.decisions) filters.push("length(trim(COALESCE(m.decision_question,'')))>0")
  if (query.recent) {
    filters.push(
      'EXISTS (SELECT 1 FROM admin_recent_items r WHERE r.kind=v.kind AND r.item_id=v.id)',
    )
  }
  const qualityClause = qualityClauseFor(quality)
  if (qualityClause) filters.push(qualityClause)

  const cte = ctePrefix ? `WITH ${ctePrefix.replace(/,\s*$/, '')} ` : ''
  const phrase = (query.q || '').trim().toLowerCase()
  const orderBindings: (string | number)[] = []
  let rankExpr = 'v.created_at DESC'
  if (query.sort === 'relevance') {
    const scoreParts: string[] = []
    orderBindings.push(phrase, phrase)
    for (const term of terms) {
      scoreParts.push(
        `(CASE WHEN instr(lower(${title}),?)>0 THEN 20 ELSE 0 END + CASE WHEN instr(lower(COALESCE(m.summary,'') || ' ' || COALESCE(m.topics_json,'')),?)>0 THEN 8 ELSE 0 END + CASE WHEN instr(lower(COALESCE(m.saved_reason,'')),?)>0 THEN 4 ELSE 0 END + CASE WHEN instr(lower(v.content || ' ' || COALESCE(v.source_url,'')),?)>0 THEN 1 ELSE 0 END)`,
      )
      orderBindings.push(term, term, term, term)
    }
    rankExpr = `CASE WHEN lower(${title})=? THEN 2 WHEN instr(lower(${title}),?)>0 THEN 1 ELSE 0 END DESC,(${scoreParts.join(' + ')}) DESC,v.created_at DESC`
  }

  let order = {
    newest: 'v.created_at DESC',
    updated: 'v.updated_at DESC',
    title: `${title} COLLATE NOCASE`,
    relevance: rankExpr,
  }[query.sort || 'newest']
  if (query.recent) {
    order =
      '(SELECT viewed_at FROM admin_recent_items r WHERE r.kind=v.kind AND r.item_id=v.id) DESC,' +
      order
  }
  const pin = query.collection
    ? 'COALESCE((SELECT pinned FROM library_member_preferences p WHERE p.kind=v.kind AND p.item_id=v.id AND p.collection_id=?),0)'
    : '0'
  const where = filters.join(' AND ')

  // Single-pass window COUNT(*) OVER() avoids scanning full text twice.
  const rows = (await db
    .prepare(
      `${cte}SELECT ${legacyFields},${pin} AS collection_pinned,COUNT(*) OVER() AS total_count
       FROM ${from}
       WHERE ${where}
       ORDER BY ${order},v.kind,v.id
       LIMIT ? OFFSET ?`,
    )
    .bind(
      ...(query.collection ? [query.collection] : []),
      ...values,
      ...orderBindings,
      limit,
      (page - 1) * limit,
    )
    .all<WindowRow>()) as unknown as { results: WindowRow[]; meta?: { rows_read?: number } }

  let total = rows.results[0]?.total_count ?? 0
  let extraRowsRead = 0
  if (rows.results.length === 0 && page > 1) {
    const countRes = (await db
      .prepare(`${cte}SELECT COUNT(*) AS total FROM ${from} WHERE ${where}`)
      .bind(...values)
      .all<{ total: number }>()) as unknown as {
      results: { total: number }[]
      meta?: { rows_read?: number }
    }
    total = countRes.results[0]?.total ?? 0
    extraRowsRead = countRes.meta?.rows_read || 0
  }

  return {
    items: rows.results.map((row) => {
      const item = decorate(row)
      return {
        ...item,
        match: searchMatch(item, terms),
        content: item.content.slice(0, 240),
      }
    }),
    total,
    page,
    limit,
    has_more: page * limit < total,
    ...(rows.meta?.rows_read !== undefined
      ? { rows_read: rows.meta.rows_read + extraRowsRead }
      : {}),
  }
}

async function searchLibraryLegacy(
  db: Database,
  query: z.output<typeof librarySearchSchema>,
  terms: string[],
) {
  const filters = ["v.kind!='inspiration'", 'MAX(v.archived,COALESCE(m.archived,0))=?']
  const values: (string | number)[] = [query.archived ? 1 : 0]
  if (query.kind === 'article') filters.push("m.content_type='article'")
  else if (query.kind) {
    filters.push('v.kind=?')
    values.push(query.kind)
    if (query.kind === 'note') filters.push("COALESCE(m.content_type,'')!='article'")
  } else if (!query.collection && !query.q && !query.recent) filters.push("v.kind!='post'")
  const title = "COALESCE(NULLIF(m.display_title,''),v.title)"
  const text = `${title} || char(10) || COALESCE(m.summary,'') || char(10) || COALESCE(m.topics_json,'') || char(10) || COALESCE(m.saved_reason,'') || char(10) || v.content || char(10) || COALESCE(v.source_url,'')`
  if (terms.length)
    filters.push(`NOT EXISTS (SELECT 1 FROM terms WHERE instr(lower(${text}),terms.value)=0)`)
  if (query.collection) {
    filters.push(
      'EXISTS (SELECT 1 FROM library_members l WHERE l.kind=v.kind AND l.item_id=v.id AND l.collection_id=?)',
    )
    values.push(query.collection)
  }
  if (query.topic) {
    filters.push("EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value=?)")
    values.push(query.topic)
  }
  if (query.journal) {
    filters.push("v.kind='note' AND COALESCE(m.content_type,'')!='article'")
    const topics =
      query.journal === 'all' ? Object.values(journalTopics) : [journalTopics[query.journal]]
    filters.push(
      "EXISTS (SELECT 1 FROM json_each(COALESCE(m.topics_json,'[]')) WHERE value IN (SELECT value FROM json_each(?)))",
    )
    values.push(JSON.stringify(topics))
  }
  if (query.favorite) filters.push('m.favorite=1')
  if (query.decisions) filters.push("length(trim(COALESCE(m.decision_question,'')))>0")
  if (query.recent)
    filters.push(
      'EXISTS (SELECT 1 FROM admin_recent_items r WHERE r.kind=v.kind AND r.item_id=v.id)',
    )
  const cte = 'WITH terms AS (SELECT value FROM json_each(?)), phrase AS (SELECT ? AS value) '
  const rank = `CASE WHEN lower(${title})=(SELECT value FROM phrase) THEN 2 WHEN instr(lower(${title}),(SELECT value FROM phrase))>0 THEN 1 ELSE 0 END DESC,
    (SELECT COALESCE(SUM(CASE WHEN instr(lower(${title}),value)>0 THEN 20 ELSE 0 END + CASE WHEN instr(lower(COALESCE(m.summary,'') || ' ' || COALESCE(m.topics_json,'')),value)>0 THEN 8 ELSE 0 END + CASE WHEN instr(lower(COALESCE(m.saved_reason,'')),value)>0 THEN 4 ELSE 0 END + CASE WHEN instr(lower(v.content || ' ' || COALESCE(v.source_url,'')),value)>0 THEN 1 ELSE 0 END),0) FROM terms) DESC,v.created_at DESC`
  let order = {
    newest: 'v.created_at DESC',
    updated: 'v.updated_at DESC',
    title: `${title} COLLATE NOCASE`,
    relevance: terms.length ? rank : 'v.created_at DESC',
  }[query.sort || 'newest']
  if (query.recent)
    order =
      '(SELECT viewed_at FROM admin_recent_items r WHERE r.kind=v.kind AND r.item_id=v.id) DESC,' +
      order
  const pin = query.collection
    ? 'COALESCE((SELECT pinned FROM library_member_preferences p WHERE p.kind=v.kind AND p.item_id=v.id AND p.collection_id=?),0)'
    : '0'
  if (query.collection && !terms.length) order = 'collection_pinned DESC,' + order
  const where = filters.join(' AND ')
  const page = query.page ?? 1
  const limit = query.limit ?? 30
  const common = [JSON.stringify(terms), (query.q || '').trim().toLowerCase()]
  const [rows, count] = (await db.batch([
    db
      .prepare(
        `${cte} SELECT ${terms.length ? legacyFields : legacyFields.replace('v.content,', 'substr(v.content,1,240) AS content,')},${pin} AS collection_pinned FROM ${legacyFrom} WHERE ${where} ORDER BY ${order},v.kind,v.id LIMIT ? OFFSET ?`,
      )
      .bind(
        ...common,
        ...(query.collection ? [query.collection] : []),
        ...values,
        limit,
        (page - 1) * limit,
      ),
    db
      .prepare(`${cte} SELECT COUNT(*) AS total FROM ${legacyFrom} WHERE ${where}`)
      .bind(...common, ...values),
  ])) as unknown as [
    { results: Row[]; meta?: { rows_read?: number } },
    { results: { total: number }[]; meta?: { rows_read?: number } },
  ]
  const total = count.results[0]?.total ?? 0
  return {
    items: rows.results.map((row) => {
      const item = decorate(row)
      return {
        ...item,
        ...(terms.length ? { match: searchMatch(item, terms) } : {}),
        content: item.content.slice(0, 240),
      }
    }),
    total,
    page,
    limit,
    has_more: page * limit < total,
    ...(rows.meta?.rows_read !== undefined
      ? { rows_read: rows.meta.rows_read + (count.meta?.rows_read || 0) }
      : {}),
  }
}

export async function searchLibrary(db: Database, input: LibrarySearchInput = {}) {
  const { quality: rawQuality, ...restInput } = input
  let quality: LibraryQualityFilter | undefined
  if (rawQuality !== undefined) {
    if (typeof rawQuality !== 'string' || !QUALITY_FILTERS.has(rawQuality)) {
      throw new BrainApiError(400, '无效的质量筛选参数')
    }
    quality = rawQuality as LibraryQualityFilter
  }

  const query = parseLibrary(librarySearchSchema, restInput)
  const terms = searchTerms(query.q || '')

  if (terms.length > 0) {
    try {
      return await searchLibraryKeyword(
        db,
        query,
        terms,
        projectionSupportCache.get(db) === false ? undefined : quality,
      )
    } catch (error) {
      if (isMissingProjectionError(error)) {
        projectionSupportCache.set(db, false)
        return searchLibraryKeyword(db, query, terms, undefined)
      }
      throw error
    }
  }

  if (projectionSupportCache.get(db) === false) {
    return searchLibraryLegacy(db, query, terms)
  }

  try {
    const result = await searchLibraryProjection(db, query, quality)
    projectionSupportCache.set(db, true)
    return result
  } catch (error) {
    if (isMissingProjectionError(error)) {
      projectionSupportCache.set(db, false)
      return searchLibraryLegacy(db, query, terms)
    }
    throw error
  }
}

export type CollectionRow = {
  id: string
  title: string
  description: string
  revision: number
  status?: string
  pinned: number
  sort_order: number
  item_count: number
}

export async function listCollections(db: Database, archived = false): Promise<CollectionRow[]> {
  const statusFilter = archived ? "p.status='archived'" : "p.status!='archived'"
  const fallback = async () => {
    const { results } = await db
      .prepare(
        `WITH member_counts AS (
          SELECT l.collection_id, COUNT(*) AS item_count
          FROM library_members l
          JOIN library_content v ON v.kind=l.kind AND v.id=l.item_id
          LEFT JOIN library_metadata m ON m.kind=v.kind AND m.item_id=v.id
          WHERE v.kind!='inspiration' AND v.archived=0 AND COALESCE(m.archived,0)=0
          GROUP BY l.collection_id
        )
        SELECT p.id,p.title,p.description,p.revision,p.status,
          COALESCE(a.pinned,0) AS pinned,
          COALESCE(a.sort_order,0) AS sort_order,
          COALESCE(mc.item_count,0) AS item_count
        FROM projects p
        LEFT JOIN admin_collection_preferences a ON a.collection_id=p.id
        LEFT JOIN member_counts mc ON mc.collection_id=p.id
        WHERE ${statusFilter}
        ORDER BY pinned DESC,sort_order,p.updated_at DESC,p.id`,
      )
      .all<CollectionRow>()
    return results
  }

  if (projectionSupportCache.get(db) === false) return fallback()
  try {
    const { results } = await db
      .prepare(
        `WITH member_counts AS (
          SELECT l.collection_id, COUNT(*) AS item_count
          FROM library_members l
          JOIN library_metadata m ON m.kind=l.kind AND m.item_id=l.item_id
          WHERE m.kind!='inspiration' AND m.effective_archived=0
          GROUP BY l.collection_id
        )
        SELECT p.id,p.title,p.description,p.revision,p.status,
          COALESCE(a.pinned,0) AS pinned,
          COALESCE(a.sort_order,0) AS sort_order,
          COALESCE(mc.item_count,0) AS item_count
        FROM projects p
        LEFT JOIN admin_collection_preferences a ON a.collection_id=p.id
        LEFT JOIN member_counts mc ON mc.collection_id=p.id
        WHERE ${statusFilter}
        ORDER BY pinned DESC,sort_order,p.updated_at DESC,p.id`,
      )
      .all<CollectionRow>()
    projectionSupportCache.set(db, true)
    return results
  } catch (error) {
    if (isMissingProjectionError(error)) {
      projectionSupportCache.set(db, false)
      return fallback()
    }
    throw error
  }
}

export async function listPinnedCollections(db: Database, limit = 6): Promise<CollectionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id,p.title,p.description,p.revision,p.status,
        a.pinned,a.sort_order,0 AS item_count
      FROM admin_collection_preferences a
      JOIN projects p ON p.id=a.collection_id
      WHERE a.pinned=1 AND p.status!='archived'
      ORDER BY a.sort_order,p.updated_at DESC,p.id
      LIMIT ?`,
    )
    .bind(limit)
    .all<CollectionRow>()
  return results
}

async function hash(value: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  )
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function captureLibraryItem(
  db: Database,
  input: z.input<typeof captureSchema>,
  submittedBy: 'agent' | 'manual' = 'agent',
) {
  const data = parseLibrary(captureSchema, input)
  const { request_key, ...body } = data
  const key = await hash(request_key)
  const requestHash = await hash(JSON.stringify(body))
  const kind: LibraryKind = data.type === 'article' ? 'note' : data.type

  // Fast idempotency check before running quality gate or writes
  const existingReceipt = await db
    .prepare('SELECT request_hash,kind,item_id,created FROM library_captures WHERE key_hash=?')
    .bind(key)
    .first<{ request_hash: string; kind: LibraryKind; item_id: string; created: number }>()
  if (existingReceipt) {
    if (existingReceipt.request_hash !== requestHash)
      throw new BrainApiError(409, '同一 request_key 不能用于不同内容')
    const item = await getLibraryItem(db, existingReceipt.kind, existingReceipt.item_id)
    return {
      item,
      href: item.href,
      replayed: true,
      reused_source: !existingReceipt.created,
    }
  }

  const source = canonicalSource(data.source_url)
  const dedupeSource = ['tool', 'article'].includes(data.type) ? source : null
  // Canonicalize matching historical URLs directly on the target source table (no full-view scan).
  let legacyDuplicate: string | null = null
  if (dedupeSource) {
    const url = new URL(dedupeSource)
    const legacySql =
      kind === 'tool'
        ? `SELECT CAST(id AS TEXT) AS id,url AS source_url FROM tools WHERE instr(url,?)=1`
        : `SELECT id,source_url FROM notes WHERE instr(source_url,?)=1`
    const { results } = await db
      .prepare(legacySql)
      .bind(url.origin + url.pathname)
      .all<{ id: string; source_url: string }>()
    legacyDuplicate =
      results.find((row) => {
        try {
          return canonicalSource(row.source_url) === dedupeSource
        } catch {
          return false
        }
      })?.id ?? null
  }
  const duplicateSql = dedupeSource
    ? kind === 'tool'
      ? `SELECT CAST(s.id AS TEXT) FROM tools s LEFT JOIN library_metadata m ON m.kind='tool' AND m.item_id=CAST(s.id AS TEXT) WHERE m.canonical_source=? OR s.url=? OR CAST(s.id AS TEXT)=? LIMIT 1`
      : `SELECT s.id FROM notes s LEFT JOIN library_metadata m ON m.kind='note' AND m.item_id=s.id WHERE m.canonical_source=? OR s.source_url=? OR s.id=? LIMIT 1`
    : 'SELECT NULL WHERE 0'
  const duplicateValues = dedupeSource ? [dedupeSource, dedupeSource, legacyDuplicate] : []

  // Check if same-kind tool/article source already exists (will reuse_source instead of creating a new row)
  let willReuseSource = Boolean(legacyDuplicate)
  if (dedupeSource && !willReuseSource) {
    const existingSource = await db
      .prepare(duplicateSql)
      .bind(...duplicateValues)
      .first<Record<string, unknown>>()
    willReuseSource = Boolean(existingSource)
  }

  // Ingestion quality gate (skipped only when reusing an existing same-kind source URL)
  let evaluation: QualityEvaluation | null = null
  if (!willReuseSource) {
    const config = await getQualityGateConfig(db)
    const canonical = canonicalizeSourceUrl(data.source_url)
    const normalizedTitle = normalizeTitleForDedupe(data.title)
    const fingerprint = computeContentFingerprint(data.title, data.content, data.summary)
    const skipSameKindUrlFor: LibraryKind | null =
      data.type === 'tool' ? 'tool' : data.type === 'article' ? 'note' : null
    const duplicateMatch =
      config.enabled &&
      config.dedupeAllKinds &&
      !data.bypass_quality_gate &&
      data.type !== 'inspiration'
        ? await findActiveLibraryDuplicate(db, {
            canonicalSource: canonical,
            normalizedTitle,
            contentFingerprint: fingerprint,
            skipSameKindUrlFor,
          })
        : null

    evaluation = evaluateLibraryQuality(
      {
        type: data.type,
        title: data.title,
        content: data.content,
        summary: data.summary,
        savedReason: data.saved_reason,
        sourceUrl: data.source_url,
        sourceStatus: data.source_status,
        topics: data.topics,
        decisionQuestion: data.decision_question,
        submittedBy,
        bypassQualityGate: data.bypass_quality_gate,
        duplicateMatch,
      },
      config,
    )
    if (evaluation.decision === 'reject') {
      throw new QualityGateError(evaluation)
    }
  }

  for (const id of data.collection_ids) {
    if (
      !(await db
        .prepare("SELECT id FROM projects WHERE id=? AND status!='archived'")
        .bind(id)
        .first())
    )
      throw new BrainApiError(404, '主题资料集不存在或已归档')
  }
  const candidate = `lib-${crypto.randomUUID()}`
  const execution = crypto.randomUUID()
  const table = { note: 'notes', tool: 'tools', prompt: 'prompts', inspiration: 'x_drafts' }[
    kind as 'note' | 'tool' | 'prompt' | 'inspiration'
  ]
  const content = data.content || data.summary
  const columns =
    kind === 'tool'
      ? 'name,url,description,tags'
      : kind === 'prompt'
        ? 'title,prompt,description,source_url,tags,is_hidden'
        : kind === 'inspiration'
          ? 'id,content,source_url,source_type'
          : 'id,title,content,source_url'
  const insertValues =
    kind === 'tool'
      ? [data.title, data.source_url ?? null, content, JSON.stringify(data.topics)]
      : kind === 'prompt'
        ? [
            data.title,
            content,
            data.summary,
            data.source_url ?? null,
            JSON.stringify(data.topics),
            1,
          ]
        : kind === 'inspiration'
          ? [candidate, content, data.source_url ?? null, submittedBy]
          : [candidate, data.title, content, data.source_url ?? null]
  const receiptId = kind === 'tool' || kind === 'prompt' ? 'CAST(last_insert_rowid() AS TEXT)' : '?'
  const statements = [
    db
      .prepare(
        `INSERT INTO ${table}(${columns}) SELECT ${insertValues.map(() => '?').join(',')}
      WHERE NOT EXISTS(SELECT 1 FROM library_captures WHERE key_hash=?) AND NOT EXISTS(${duplicateSql})`,
      )
      .bind(...insertValues, key, ...duplicateValues),
    db
      .prepare(
        `INSERT OR IGNORE INTO library_captures(key_hash,request_hash,execution_id,kind,item_id,created)
      SELECT ?,?,?,?,CASE WHEN changes()>0 THEN ${receiptId} ELSE (${duplicateSql}) END,changes()>0
      WHERE changes()>0 OR EXISTS(${duplicateSql})`,
      )
      .bind(
        key,
        requestHash,
        execution,
        kind,
        ...(receiptId === '?' ? [candidate] : []),
        ...duplicateValues,
        ...duplicateValues,
      ),
    db
      .prepare(
        `UPDATE library_metadata SET display_title=?,content_type=?,summary=?,saved_reason=?,topics_json=?,submitted_by=?,source_status=?,decision_question=?,canonical_source=?
      WHERE kind=? AND item_id=(SELECT item_id FROM library_captures WHERE key_hash=? AND execution_id=? AND created=1)`,
      )
      .bind(
        kind === 'inspiration' ? data.title : '',
        data.type,
        data.summary,
        data.saved_reason,
        JSON.stringify(data.topics),
        submittedBy,
        data.source_status,
        data.decision_question,
        dedupeSource,
        kind,
        key,
        execution,
      ),
  ]
  for (const collection of data.collection_ids) {
    const legacy = ['note', 'tool', 'prompt'].includes(kind)
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO ${legacy ? 'project_links(project_id,kind,target_id)' : 'library_collection_links(collection_id,kind,item_id)'}
      SELECT ?,kind,item_id FROM library_captures WHERE key_hash=? AND execution_id=?`,
        )
        .bind(collection, key, execution),
    )
  }
  await db.batch(statements)
  const receipt = await db
    .prepare(
      'SELECT request_hash,item_id,execution_id,created FROM library_captures WHERE key_hash=?',
    )
    .bind(key)
    .first<{ request_hash: string; item_id: string; execution_id: string; created: number }>()
  if (!receipt) throw new BrainApiError(409, '保存冲突，请重新读取后重试')
  if (receipt.request_hash !== requestHash)
    throw new BrainApiError(409, '同一 request_key 不能用于不同内容')
  const replayed = receipt.execution_id !== execution
  const reusedSource = !receipt.created

  if (!replayed && !reusedSource && evaluation) {
    const qualityStatus =
      evaluation.decision === 'quarantine'
        ? 'quarantined'
        : data.bypass_quality_gate
          ? 'whitelisted'
          : evaluation.reasons.length > 0
            ? 'flagged'
            : 'pass'
    await updateLibraryQualityMetadata(db, kind, receipt.item_id, {
      ...(evaluation.decision === 'quarantine' ? { archived: true } : {}),
      qualityStatus,
      qualityScore: evaluation.score,
      qualityReasons: evaluation.reasons,
      contentFingerprint: evaluation.content_fingerprint,
      canonicalSource: evaluation.canonical_source,
    })
  }

  const item = await getLibraryItem(db, kind, receipt.item_id)
  return {
    item,
    href: item.href,
    replayed,
    reused_source: reusedSource,
    ...(evaluation && !replayed && !reusedSource
      ? {
          decision: evaluation.decision,
          score: evaluation.score,
          reasons: evaluation.reasons,
          quarantined: evaluation.decision === 'quarantine',
          quality: {
            decision: evaluation.decision,
            score: evaluation.score,
            reasons: evaluation.reasons,
          },
        }
      : {}),
  }
}

export async function updateLibraryItem(
  db: Database,
  kind: LibraryKind,
  id: string,
  revision: number,
  input: z.input<typeof libraryChangesSchema>,
) {
  const changes = parseLibrary(libraryChangesSchema, input)
  const current = await getLibraryItem(db, kind, id)
  if (current.revision !== revision)
    throw new BrainApiError(412, '内容已被修改，请刷新并核对后重试')
  const sourceKeys = ['title', 'content', 'source_url'] as const
  if (['artifact', 'post'].includes(kind) && sourceKeys.some((key) => key in changes))
    throw new BrainApiError(
      400,
      kind === 'post' ? '请在文章编辑器修改正文' : '同步成果正文由来源维护',
    )
  const execution = crypto.randomUUID()
  const sets = ['mutation_id=?']
  const values: (string | number | null)[] = [execution]
  for (const key of [
    'summary',
    'saved_reason',
    'source_status',
    'decision_question',
    'favorite',
    'archived',
  ] as const) {
    if (changes[key] !== undefined) {
      sets.push(`${key}=?`)
      values.push(
        typeof changes[key] === 'boolean' ? Number(changes[key]) : (changes[key] as string),
      )
    }
  }
  if (kind === 'inspiration' && changes.title !== undefined) {
    sets.push('display_title=?')
    values.push(changes.title)
  }
  if (changes.topics !== undefined) {
    sets.push('topics_json=?')
    values.push(JSON.stringify(changes.topics))
  }
  if (changes.source_url !== undefined) {
    sets.push('canonical_source=?')
    values.push(
      ['tool', 'article'].includes(current.content_type)
        ? canonicalSource(changes.source_url)
        : null,
    )
  }
  const statements = [
    db
      .prepare(
        `UPDATE library_metadata SET ${sets.join(',')} WHERE kind=? AND item_id=? AND revision=?`,
      )
      .bind(...values, kind, id, revision),
  ]
  const tables = {
    note: 'notes',
    inbox: 'inbox_items',
    tool: 'tools',
    prompt: 'prompts',
    inspiration: 'x_drafts',
  } as const
  if (kind in tables) {
    const updates: string[] = []
    const params: (string | number | null)[] = []
    for (const key of sourceKeys)
      if (changes[key] !== undefined) {
        if (key === 'title' && kind === 'inspiration') continue
        const col =
          kind === 'tool'
            ? { title: 'name', content: 'description', source_url: 'url' }[key]
            : kind === 'prompt' && key === 'content'
              ? 'prompt'
              : key
        updates.push(`${col}=?`)
        params.push(changes[key] ?? null)
      }
    if (changes.archived !== undefined) {
      if (kind === 'note') {
        updates.push('archived=?')
        params.push(Number(changes.archived))
      }
      if (kind === 'inspiration')
        updates.push(
          changes.archived
            ? "status='discarded'"
            : "status=CASE WHEN status='discarded' THEN 'pending' ELSE status END",
        )
      if (kind === 'inbox')
        updates.push(
          changes.archived
            ? "status='archived'"
            : "status=CASE WHEN target_id IS NULL THEN 'inbox' ELSE 'organized' END",
        )
    }
    updates.push("updated_at=strftime('%s','now')")
    statements.push(
      db
        .prepare(
          `UPDATE ${tables[kind as keyof typeof tables]} SET ${updates.join(',')}
      WHERE id=? AND EXISTS (SELECT 1 FROM library_metadata WHERE kind=? AND item_id=? AND mutation_id=?)`,
        )
        .bind(...params, id, kind, id, execution),
    )
  }
  const results = await db.batch(statements)
  if (!results[0].meta?.changes) throw new BrainApiError(412, '内容已被修改，请刷新并核对后重试')
  return getLibraryItem(db, kind, id)
}

export async function linkLibraryCollection(
  db: Database,
  collection: string,
  kind: LibraryKind,
  id: string,
  revision: number,
  remove = false,
) {
  await getLibraryItem(db, kind, id)
  const project = await db
    .prepare("SELECT revision FROM projects WHERE id=? AND status!='archived'")
    .bind(collection)
    .first<{ revision: number }>()
  if (!project) throw new BrainApiError(404, '主题资料集不存在')
  if (project.revision !== revision) throw new BrainApiError(412, '资料集已被修改，请刷新后重试')
  const legacy = ['note', 'tool', 'prompt', 'post'].includes(kind)
  let target = id
  if (kind === 'post') {
    const row = await db
      .prepare('SELECT id FROM posts WHERE slug=?')
      .bind(id)
      .first<{ id: number }>()
    if (!row) throw new BrainApiError(404, '文章不存在')
    target = String(row.id)
  }
  const table = legacy ? 'project_links' : 'library_collection_links'
  const collectionKey = legacy ? 'project_id' : 'collection_id'
  const itemKey = legacy ? 'target_id' : 'item_id'
  const guard = "EXISTS (SELECT 1 FROM projects WHERE id=? AND revision=? AND status!='archived')"
  const result = await db.batch([
    db
      .prepare(
        remove
          ? `DELETE FROM ${table} WHERE ${collectionKey}=? AND kind=? AND ${itemKey}=? AND ${guard}`
          : `INSERT OR IGNORE INTO ${table}(${collectionKey},kind,${itemKey}) SELECT ?,?,? WHERE ${guard}`,
      )
      .bind(collection, kind, target, collection, revision),
  ])
  const after = await db
    .prepare('SELECT revision FROM projects WHERE id=?')
    .bind(collection)
    .first<{ revision: number }>()
  if (!result[0].meta?.changes && after?.revision !== revision)
    throw new BrainApiError(412, '资料集已被修改，请刷新后重试')
  return getLibraryItem(db, kind, id)
}

export async function draftFromLibrary(
  db: Database,
  kind: LibraryKind,
  id: string,
  revision: number,
) {
  const item = await getLibraryItem(db, kind, id)
  if (item.revision !== revision) throw new BrainApiError(412, '内容已变化，请刷新后重试')
  if (item.archived) throw new BrainApiError(409, '请先恢复内容再创建草稿')
  const slug = `library-${kind}-${await hash(id)}`
  const content = [
    item.summary && item.summary !== item.content ? item.summary : '',
    item.content,
    item.saved_reason ? `## 我的收录理由\n\n${item.saved_reason}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const clipping = item.content_type === 'article' ? 'clipping' : 'post'
  await db
    .prepare(
      `INSERT INTO posts(slug,title,content,html,description,status,kind,source_url)
    SELECT ?,?,?,'',?,'draft',?,? WHERE EXISTS (SELECT 1 FROM library_metadata WHERE kind=? AND item_id=? AND revision=?)
    ON CONFLICT(slug) DO NOTHING`,
    )
    .bind(slug, item.title, content, item.summary, clipping, item.source_url, kind, id, revision)
    .run()
  const post = await db
    .prepare('SELECT slug,deleted_at FROM posts WHERE slug=?')
    .bind(slug)
    .first<{ slug: string; deleted_at: number | null }>()
  if (!post) throw new BrainApiError(412, '内容已变化，请刷新后重试')
  if (post.deleted_at) throw new BrainApiError(409, '已有草稿在回收站，请先恢复')
  return { href: `/editor?edit=${encodeURIComponent(slug)}` }
}

export interface PublicLibraryFields {
  title: string
  description: string
  content?: string
  url?: string | null
}

export async function getLibraryPublication(db: Database, kind: 'tool' | 'prompt', id: string) {
  const item = await getLibraryItem(db, kind, id)
  const table = kind === 'tool' ? 'tools' : 'prompts'
  const row = await db
    .prepare(`SELECT published_payload,is_hidden FROM ${table} WHERE id=?`)
    .bind(id)
    .first<{ published_payload: string | null; is_hidden: number }>()
  const payload = row?.published_payload ? JSON.parse(row.published_payload) : null
  const privateFields: PublicLibraryFields = {
    title: item.title,
    description: (item.summary || (kind === 'tool' ? item.content : '')).slice(0, 2000),
    content: item.content,
    url: item.source_url,
  }
  const fields: PublicLibraryFields = payload
    ? {
        title: kind === 'tool' ? payload.name : payload.title,
        description: payload.description || '',
        content: kind === 'prompt' ? payload.prompt : '',
        url: (kind === 'tool' ? payload.url : payload.source_url) || null,
      }
    : privateFields
  return {
    fields,
    privateFields,
    revision: item.revision,
    has_snapshot: !!payload,
    published: !!payload && row?.is_hidden === 0,
  }
}

export async function publishLibraryResource(
  db: Database,
  kind: 'tool' | 'prompt',
  id: string,
  revision: number,
  publicFields: PublicLibraryFields,
  publish = true,
) {
  const item = await getLibraryItem(db, kind, id)
  if (item.revision !== revision) throw new BrainApiError(412, '内容已变化，请核对最新版本后再发布')
  const table = kind === 'tool' ? 'tools' : 'prompts'
  const row = await db
    .prepare(`SELECT published_payload FROM ${table} WHERE id=?`)
    .bind(id)
    .first<{ published_payload: string | null }>()
  const old = row?.published_payload ? JSON.parse(row.published_payload) : {}
  const payload =
    kind === 'tool'
      ? {
          type: 'url',
          tags: [],
          icon: null,
          is_pinned: 0,
          sort_order: 0,
          ...old,
          name: publicFields.title,
          description: publicFields.description,
          url: publicFields.url === undefined ? (old.url ?? item.source_url) : publicFields.url,
        }
      : {
          tags: [],
          category: '',
          is_pinned: 0,
          sort_order: 0,
          ...old,
          title: publicFields.title,
          description: publicFields.description,
          prompt: publicFields.content ?? old.prompt ?? item.content,
          source_url: publicFields.url === undefined ? (old.source_url ?? null) : publicFields.url,
        }
  const result = await db
    .prepare(
      `UPDATE ${table} SET published_payload=CASE WHEN ? THEN ? ELSE published_payload END,is_hidden=? WHERE id=?
    AND EXISTS (SELECT 1 FROM library_metadata WHERE kind=? AND item_id=? AND revision=?)`,
    )
    .bind(Number(publish), JSON.stringify(payload), publish ? 0 : 1, id, kind, id, revision)
    .run()
  if (!result.meta.changes) throw new BrainApiError(412, '内容已变化，请核对最新版本后再发布')
  revalidatePublicTags(kind === 'tool' ? PUBLIC_CACHE_TAGS.tools : PUBLIC_CACHE_TAGS.prompts)
  return getLibraryItem(db, kind, id)
}

export async function updateLibraryCollection(
  db: Database,
  id: string,
  revision: number,
  changes: { title: string; description: string; archived: boolean },
) {
  const result = await db
    .prepare(
      'UPDATE projects SET title=?,description=?,status=?,updated_at=unixepoch() WHERE id=? AND revision=?',
    )
    .bind(
      changes.title,
      changes.description,
      changes.archived ? 'archived' : 'active',
      id,
      revision,
    )
    .run()
  if (!result.meta?.changes) throw new BrainApiError(412, '资料集已被修改，请刷新后核对')
  return (await listCollections(db, changes.archived)).find((item) => item.id === id)
}

export async function getPublicationSummary(db: Database) {
  return db
    .prepare(
      `SELECT
    (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status='published') AS posts,
    (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status='draft') AS drafts,
    (SELECT COUNT(*) FROM tools WHERE is_hidden=0 AND published_payload IS NOT NULL) AS tools,
    (SELECT COUNT(*) FROM prompts WHERE is_hidden=0 AND published_payload IS NOT NULL) AS prompts,
    (SELECT COUNT(*) FROM portfolio_projects WHERE published_payload IS NOT NULL AND status!='archived') AS portfolio`,
    )
    .first<{ posts: number; drafts: number; tools: number; prompts: number; portfolio: number }>()
}
