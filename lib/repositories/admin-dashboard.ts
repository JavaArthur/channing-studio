import type { Database } from './schema'
import { libraryHref, type LibraryKind } from '@/lib/library/types'
import { DEFAULT_HOME_MODULES, parseStudioSettings, type HomeModulesConfig } from '@/lib/studio-content'

export interface AdminDashboardPostSummary {
  slug: string
  title: string
  category: string | null
  status: 'draft' | 'published' | 'deleted'
  has_password: boolean
  is_hidden: number
  published_at: number
}

export interface AdminDashboardLibraryItem {
  kind: LibraryKind
  id: string
  title: string
  summary: string
  content_type: string
  topics: string[]
  decision_question: string
  created_at: number
  updated_at: number
  href: string
}

export interface AdminDashboardData {
  publishedPosts: number
  draftPosts: number
  privatePosts: number
  recentPosts: AdminDashboardPostSummary[]
  libraryTotal: number
  libraryItems: AdminDashboardLibraryItem[]
  pendingDecisions: number
  decisionItems: AdminDashboardLibraryItem[]
  portfolioTotal: number
  portfolioActive: number
  portfolioPublished: number
  toolsCount: number
  promptsCount: number
  pendingXDrafts: number
  homeModules: HomeModulesConfig
}

export interface AdminPublishHubData {
  posts: number
  drafts: number
  portfolio: number
  tools: number
  prompts: number
  homeModules: HomeModulesConfig
}

export interface SlimCollectionRow {
  id: string
  title: string
  description: string
  revision: number
  status?: string
  pinned: number
  sort_order: number
  item_count: number
}

interface DashboardScalarRow {
  published_posts: number
  draft_posts: number
  private_posts: number
  portfolio_total: number
  portfolio_active: number
  portfolio_published: number
  tools_count: number
  prompts_count: number
  pending_x_drafts: number
  home_modules_json: string | null
  library_total: number
  pending_decisions: number
}

interface DashboardPostRow {
  slug: string
  title: string
  category: string | null
  status: 'draft' | 'published' | 'deleted'
  has_password: number
  is_hidden: number
  published_at: number
}

interface DashboardLibraryRow {
  kind: LibraryKind
  id: string
  title: string
  summary: string
  content_type: string
  topics_json: string
  decision_question: string
  created_at: number
  updated_at: number
}

const projectionSupportCache = new WeakMap<object, boolean>()

function isMissingProjectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return /no such column:\s*(?:m\.)?(effective_archived|source_title|source_created_at|source_updated_at|has_decision|quality_status)/i.test(
    error.message,
  )
}

function parseTopics(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function mapLibraryRow(row: DashboardLibraryRow): AdminDashboardLibraryItem {
  return {
    kind: row.kind,
    id: row.id,
    title: row.title,
    summary: row.summary || '',
    content_type: row.content_type || '',
    topics: parseTopics(row.topics_json),
    decision_question: row.decision_question || '',
    created_at: Number(row.created_at) || 0,
    updated_at: Number(row.updated_at) || 0,
    href: libraryHref(row.kind, row.id),
  }
}

function mapDashboardResult(
  scalar: DashboardScalarRow | undefined,
  postRows: DashboardPostRow[],
  recentLibraryRows: DashboardLibraryRow[],
  decisionRows: DashboardLibraryRow[],
): AdminDashboardData {
  const homeModules = scalar?.home_modules_json
    ? parseStudioSettings({ studio_home_modules: scalar.home_modules_json }).homeModules
    : { ...DEFAULT_HOME_MODULES }

  return {
    publishedPosts: Number(scalar?.published_posts ?? 0),
    draftPosts: Number(scalar?.draft_posts ?? 0),
    privatePosts: Number(scalar?.private_posts ?? 0),
    recentPosts: postRows.map((row) => ({
      slug: row.slug,
      title: row.title,
      category: row.category,
      status: row.status || 'published',
      has_password: Boolean(row.has_password),
      is_hidden: Number(row.is_hidden ?? 0),
      published_at: Number(row.published_at ?? 0),
    })),
    libraryTotal: Number(scalar?.library_total ?? 0),
    libraryItems: recentLibraryRows.map(mapLibraryRow),
    pendingDecisions: Number(scalar?.pending_decisions ?? 0),
    decisionItems: decisionRows.map(mapLibraryRow),
    portfolioTotal: Number(scalar?.portfolio_total ?? 0),
    portfolioActive: Number(scalar?.portfolio_active ?? 0),
    portfolioPublished: Number(scalar?.portfolio_published ?? 0),
    toolsCount: Number(scalar?.tools_count ?? 0),
    promptsCount: Number(scalar?.prompts_count ?? 0),
    pendingXDrafts: Number(scalar?.pending_x_drafts ?? 0),
    homeModules,
  }
}

const RECENT_POSTS_SQL = `
  SELECT slug, title, category, status,
         (password IS NOT NULL) AS has_password,
         is_hidden, published_at
  FROM posts
  WHERE deleted_at IS NULL
  ORDER BY updated_at DESC, id DESC
  LIMIT 5
`

const CORE_COUNTS_SUBQUERIES = `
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
  (SELECT value FROM site_settings WHERE key = 'studio_home_modules') AS home_modules_json
`

async function getAdminDashboardDataFallback(db: Database): Promise<AdminDashboardData> {
  const [scalarRes, postsRes, recentLibRes, decisionsRes] = (await db.batch([
    db.prepare(`
      SELECT
        ${CORE_COUNTS_SUBQUERIES},
        (SELECT COUNT(*) FROM library_content v
           LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
           WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0) AS library_total,
        (SELECT COUNT(*) FROM library_content v
           LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
           WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
             AND length(trim(COALESCE(m.decision_question, ''))) > 0) AS pending_decisions
    `),
    db.prepare(RECENT_POSTS_SQL),
    db.prepare(`
      SELECT v.kind, v.id,
             COALESCE(NULLIF(m.display_title, ''), v.title) AS title,
             COALESCE(m.summary, '') AS summary,
             COALESCE(m.content_type, '') AS content_type,
             COALESCE(m.topics_json, '[]') AS topics_json,
             COALESCE(m.decision_question, '') AS decision_question,
             v.created_at, v.updated_at
      FROM library_content v
      LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
      WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
      ORDER BY v.updated_at DESC, v.kind, v.id
      LIMIT 6
    `),
    db.prepare(`
      SELECT v.kind, v.id,
             COALESCE(NULLIF(m.display_title, ''), v.title) AS title,
             COALESCE(m.summary, '') AS summary,
             COALESCE(m.content_type, '') AS content_type,
             COALESCE(m.topics_json, '[]') AS topics_json,
             COALESCE(m.decision_question, '') AS decision_question,
             v.created_at, v.updated_at
      FROM library_content v
      LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
      WHERE v.kind != 'inspiration' AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
        AND length(trim(COALESCE(m.decision_question, ''))) > 0
      ORDER BY v.updated_at DESC, v.kind, v.id
      LIMIT 3
    `),
  ])) as Array<{ results?: unknown[] }>

  return mapDashboardResult(
    (scalarRes.results?.[0] as DashboardScalarRow | undefined),
    (postsRes.results || []) as DashboardPostRow[],
    (recentLibRes.results || []) as DashboardLibraryRow[],
    (decisionsRes.results || []) as DashboardLibraryRow[],
  )
}

/**
 * Fetches all /admin command desk telemetry and recent lists in a single D1 batch,
 * avoiding SELECT * on prompts/tools/portfolio and reusing indexed projections.
 */
export async function getAdminDashboardData(db: Database): Promise<AdminDashboardData> {
  if (projectionSupportCache.get(db) === false) {
    return getAdminDashboardDataFallback(db)
  }

  try {
    const [scalarRes, postsRes, recentLibRes, decisionsRes] = (await db.batch([
      db.prepare(`
        SELECT
          ${CORE_COUNTS_SUBQUERIES},
          (SELECT COUNT(*) FROM library_metadata
             WHERE kind != 'inspiration' AND effective_archived = 0
               AND COALESCE(quality_status, 'allow') NOT IN ('quarantine', 'quarantined')) AS library_total,
          (SELECT COUNT(*) FROM library_metadata
             WHERE kind != 'inspiration' AND effective_archived = 0 AND has_decision = 1
               AND COALESCE(quality_status, 'allow') NOT IN ('quarantine', 'quarantined')) AS pending_decisions
      `),
      db.prepare(RECENT_POSTS_SQL),
      db.prepare(`
        SELECT kind, item_id AS id,
               COALESCE(NULLIF(display_title, ''), source_title) AS title,
               summary, content_type, topics_json, decision_question,
               source_created_at AS created_at, source_updated_at AS updated_at
        FROM library_metadata
        WHERE kind != 'inspiration' AND effective_archived = 0
          AND COALESCE(quality_status, 'allow') NOT IN ('quarantine', 'quarantined')
        ORDER BY source_updated_at DESC, kind, item_id
        LIMIT 6
      `),
      db.prepare(`
        SELECT kind, item_id AS id,
               COALESCE(NULLIF(display_title, ''), source_title) AS title,
               summary, content_type, topics_json, decision_question,
               source_created_at AS created_at, source_updated_at AS updated_at
        FROM library_metadata
        WHERE kind != 'inspiration' AND effective_archived = 0 AND has_decision = 1
          AND COALESCE(quality_status, 'allow') NOT IN ('quarantine', 'quarantined')
        ORDER BY source_updated_at DESC, kind, item_id
        LIMIT 3
      `),
    ])) as Array<{ results?: unknown[] }>

    projectionSupportCache.set(db, true)
    return mapDashboardResult(
      (scalarRes.results?.[0] as DashboardScalarRow | undefined),
      (postsRes.results || []) as DashboardPostRow[],
      (recentLibRes.results || []) as DashboardLibraryRow[],
      (decisionsRes.results || []) as DashboardLibraryRow[],
    )
  } catch (error) {
    if (isMissingProjectionError(error)) {
      projectionSupportCache.set(db, false)
      return getAdminDashboardDataFallback(db)
    }
    throw error
  }
}

/** Single scalar query for /admin/publish combining publication counts and home module switches. */
export async function getAdminPublishHubData(db: Database): Promise<AdminPublishHubData> {
  const row = await db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status = 'published') AS posts,
        (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND status = 'draft') AS drafts,
        (SELECT COUNT(*) FROM portfolio_projects WHERE published_payload IS NOT NULL AND status != 'archived') AS portfolio,
        (SELECT COUNT(*) FROM tools WHERE is_hidden = 0 AND published_payload IS NOT NULL) AS tools,
        (SELECT COUNT(*) FROM prompts WHERE is_hidden = 0 AND published_payload IS NOT NULL) AS prompts,
        (SELECT value FROM site_settings WHERE key = 'studio_home_modules') AS home_modules_json
    `)
    .first<{
      posts: number
      drafts: number
      portfolio: number
      tools: number
      prompts: number
      home_modules_json: string | null
    }>()

  const homeModules = row?.home_modules_json
    ? parseStudioSettings({ studio_home_modules: row.home_modules_json }).homeModules
    : { ...DEFAULT_HOME_MODULES }

  return {
    posts: Number(row?.posts ?? 0),
    drafts: Number(row?.drafts ?? 0),
    portfolio: Number(row?.portfolio ?? 0),
    tools: Number(row?.tools ?? 0),
    prompts: Number(row?.prompts ?? 0),
    homeModules,
  }
}

/** Slim collection list without member-count subqueries/joins, for selectors such as /admin/learning. */
export async function listSlimCollections(db: Database, archived = false): Promise<SlimCollectionRow[]> {
  const statusFilter = archived ? "p.status = 'archived'" : "p.status != 'archived'"
  const { results } = await db
    .prepare(`
      SELECT p.id, p.title, p.description, p.revision, p.status,
             COALESCE(a.pinned, 0) AS pinned,
             COALESCE(a.sort_order, 0) AS sort_order,
             0 AS item_count
      FROM projects p
      LEFT JOIN admin_collection_preferences a ON a.collection_id = p.id
      WHERE ${statusFilter}
      ORDER BY pinned DESC, sort_order, p.updated_at DESC, p.id
    `)
    .all<SlimCollectionRow>()
  return results
}
