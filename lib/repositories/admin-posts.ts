import type { Database } from './schema'
import type { Post } from './types'
import { mapPostWithTags } from './post-mappers'

export async function findPublicPostOptions(db: Database, query: string) {
  const { results } = await db
    .prepare(
      "SELECT slug,title FROM posts WHERE status='published' AND deleted_at IS NULL AND is_hidden=0 AND password IS NULL AND (kind='post' OR kind IS NULL) AND title LIKE ? ORDER BY published_at DESC LIMIT 30",
    )
    .bind(`%${query.slice(0, 200)}%`)
    .all<{ slug: string; title: string }>()
  return results
}

export interface AdminPostStats {
  all: number
  published: number
  draft: number
  deleted: number
  encrypted: number
  unlisted: number
  pinned: number
}

const ADMIN_POST_LIST_COLUMNS =
  'id,slug,title,description,category,tags,status,password,is_pinned,is_hidden,cover_image,kind,source_url,published_at,view_count,deleted_at'

export async function getAdminPostPage(
  db: Database,
  input: { q?: string; category?: string; status?: string; page?: number; includeDbCategories?: boolean },
) {
  const conditions: string[] = []
  const values: string[] = []
  const trimmedQ = input.q?.trim().slice(0, 200) || ''
  if (trimmedQ) {
    const pattern = `%${trimmedQ}%`
    // D1 caps LIKE/GLOB patterns at 50 UTF-8 bytes, including the surrounding %.
    const useSubstring = new TextEncoder().encode(pattern).length > 50
    if (useSubstring) {
      conditions.push(
        "(instr(lower(title), lower(?)) > 0 OR instr(lower(COALESCE(description, '')), lower(?)) > 0 OR instr(lower(content), lower(?)) > 0)",
      )
      values.push(trimmedQ, trimmedQ, trimmedQ)
    } else {
      conditions.push('(title LIKE ? OR description LIKE ? OR content LIKE ?)')
      values.push(pattern, pattern, pattern)
    }
  }
  if (input.category && input.category !== 'all') {
    conditions.push('category = ?')
    values.push(input.category)
  }
  const base = conditions.length ? conditions.join(' AND ') : '1=1'
  const live = 'deleted_at IS NULL'
  const filters: Record<string, string> = {
    published: `${live} AND status='published'`,
    draft: `${live} AND status='draft'`,
    deleted: 'deleted_at IS NOT NULL',
    encrypted: `${live} AND password IS NOT NULL`,
    unlisted: `${live} AND is_hidden=1`,
    pinned: `${live} AND is_pinned=1`,
  }
  const statusKey = input.status ?? ''
  const where = `${base} AND (${filters[statusKey] ?? '1=1'})`
  const requestedPage = Math.max(1, Math.floor(input.page || 1))
  const requestedOffset = (requestedPage - 1) * 30

  const statements = [
    db
      .prepare(
        `SELECT COUNT(*) AS "all", ${Object.entries(filters)
          .map(
            ([key, condition]) =>
              `COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END),0) AS ${key}`,
          )
          .join(', ')} FROM posts WHERE ${base}`,
      )
      .bind(...values),
    db.prepare(
      "SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category != '' ORDER BY category",
    ),
    db
      .prepare(
        `SELECT ${ADMIN_POST_LIST_COLUMNS} FROM posts WHERE ${where} ORDER BY updated_at DESC,id DESC LIMIT 30 OFFSET ?`,
      )
      .bind(...values, requestedOffset),
  ]

  if (input.includeDbCategories) {
    statements.push(db.prepare('SELECT name FROM categories ORDER BY name'))
  }

  const batchResults = (await db.batch(statements)) as Array<{ results?: unknown[] }>
  const rawStats = (batchResults[0]?.results?.[0] as AdminPostStats | undefined) ?? {
    all: 0,
    published: 0,
    draft: 0,
    deleted: 0,
    encrypted: 0,
    unlisted: 0,
    pinned: 0,
  }
  const stats: AdminPostStats = {
    all: Number(rawStats.all ?? 0),
    published: Number(rawStats.published ?? 0),
    draft: Number(rawStats.draft ?? 0),
    deleted: Number(rawStats.deleted ?? 0),
    encrypted: Number(rawStats.encrypted ?? 0),
    unlisted: Number(rawStats.unlisted ?? 0),
    pinned: Number(rawStats.pinned ?? 0),
  }
  const categoryRows = (batchResults[1]?.results || []) as Array<{ category: string }>
  let postRows = (batchResults[2]?.results || []) as Post[]
  const dbCategoryRows = input.includeDbCategories
    ? ((batchResults[3]?.results || []) as Array<{ name: string }>)
    : []

  const total = statusKey && Object.hasOwn(filters, statusKey)
    ? stats[statusKey as keyof AdminPostStats]
    : stats.all
  const totalPages = Math.max(1, Math.ceil(total / 30))
  const page = Math.min(totalPages, requestedPage)

  if (page !== requestedPage) {
    const fallbackRes = await db
      .prepare(
        `SELECT ${ADMIN_POST_LIST_COLUMNS} FROM posts WHERE ${where} ORDER BY updated_at DESC,id DESC LIMIT 30 OFFSET ?`,
      )
      .bind(...values, (page - 1) * 30)
      .all<Post>()
    postRows = fallbackRes.results
  }

  return {
    posts: postRows.map(mapPostWithTags),
    stats,
    total,
    page,
    totalPages,
    categories: categoryRows.map((row) => row.category),
    dbCategories: dbCategoryRows.map((row) => row.name),
  }
}
