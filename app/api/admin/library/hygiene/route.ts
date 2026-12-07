import { NextRequest, NextResponse } from 'next/server'
import { COOKIE_NAME, isAdminAuthenticated } from '@/lib/admin-auth'
import { BrainApiError, readBody } from '@/lib/agent-brain/validation'
import {
  detectDuplicatesInItems,
  evaluateLibraryQuality,
  QUALITY_REASON_META,
  type QualityContentType,
  type QualityDecision,
  type QualityDuplicateMatch,
  type QualityReason,
  type QualityReasonCode,
} from '@/lib/library/quality'
import {
  getQualityGateConfig,
  hasQualityMetadataColumns,
  saveQualityGateConfig,
} from '@/lib/library/quality-config'
import { libraryHref, type LibraryKind } from '@/lib/library/types'
import { hygieneActionSchema, parseLibrary } from '@/lib/library/validation'
import type { Database } from '@/lib/repositories/schema'
import { getRouteEnvWithDb } from '@/lib/server/route-helpers'

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
}

function ok<T>(payload: T, status = 200) {
  return NextResponse.json(payload, { status, headers: PRIVATE_HEADERS })
}

function fail(error: string, status = 500) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_HEADERS })
}

type HygieneKind = 'note' | 'inbox' | 'tool' | 'prompt' | 'artifact'

interface ScanRow {
  kind: HygieneKind
  id: string
  title: string
  content: string
  source_url: string | null
  created_at: number
  updated_at: number
  content_type: string
  summary: string
  saved_reason: string
  topics_json: string
  submitted_by: 'agent' | 'manual' | 'unknown'
  source_status: 'unknown' | 'available' | 'unavailable'
  decision_question: string
  favorite: number
  archived: number
  revision: number
  canonical_source: string | null
  quality_status?: string | null
  quality_score?: number | null
  quality_reasons_json?: string | null
  content_fingerprint?: string | null
}

export interface HygieneScanItem {
  kind: HygieneKind
  id: string
  title: string
  content_type: string
  submitted_by: 'agent' | 'manual' | 'unknown'
  source_url: string | null
  summary: string
  preview: string
  topics: string[]
  created_at: number
  revision: number
  href: string
  favorite: boolean
  archived: boolean
  collections: { id: string; title: string }[]
  protected: boolean
  protected_reasons: Array<'favorite' | 'in_collection' | 'whitelisted'>
  decision: QualityDecision
  score: number
  primary_reason: QualityReasonCode | null
  reasons: QualityReason[]
  duplicate_of?: QualityDuplicateMatch
}

export interface HygieneReasonGroup {
  code: QualityReasonCode
  label: string
  description: string
  confidence: 'high' | 'medium' | 'low'
  count: number
  items: HygieneScanItem[]
}

function parseTopics(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

function parseReasonsJson(raw?: string | null): QualityReason[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as QualityReason[]) : []
  } catch {
    return []
  }
}

function pickPrimaryReason(reasons: QualityReason[]): QualityReasonCode | null {
  if (!reasons.length) return null
  const rank = (r: QualityReason) => {
    const sevWeight = r.severity === 'reject' ? 30 : r.severity === 'quarantine' ? 20 : 10
    const conf = QUALITY_REASON_META[r.code]?.confidence
    const confWeight = conf === 'high' ? 3 : conf === 'medium' ? 2 : 1
    return sevWeight + confWeight
  }
  return [...reasons].sort((a, b) => rank(b) - rank(a))[0].code
}

async function fetchProtectedMap(db: Database, targets: Array<{ kind: HygieneKind; id: string }>) {
  const protectedKeys = new Map<string, Array<'favorite' | 'in_collection'>>()
  if (!targets.length) return protectedKeys

  const [{ results: favRows }, { results: memberRows }] = await Promise.all([
    db
      .prepare('SELECT kind, item_id FROM library_metadata WHERE favorite = 1')
      .all<{ kind: string; item_id: string }>(),
    db
      .prepare(
        `SELECT DISTINCT l.kind, l.item_id
         FROM library_members l
         JOIN projects p ON p.id = l.collection_id AND p.status != 'archived'`,
      )
      .all<{ kind: string; item_id: string }>(),
  ])

  for (const row of favRows || []) {
    const key = `${row.kind}:${row.item_id}`
    const list = protectedKeys.get(key) || []
    list.push('favorite')
    protectedKeys.set(key, list)
  }
  for (const row of memberRows || []) {
    const key = `${row.kind}:${row.item_id}`
    const list = protectedKeys.get(key) || []
    if (!list.includes('in_collection')) list.push('in_collection')
    protectedKeys.set(key, list)
  }
  return protectedKeys
}

export async function GET(req: NextRequest) {
  if (!(await isAdminAuthenticated(req.cookies.get(COOKIE_NAME)?.value))) {
    return fail('Unauthorized', 401)
  }
  const route = await getRouteEnvWithDb()
  if (!route.ok) return route.response

  try {
    const db = route.db
    const hasQualityCols = await hasQualityMetadataColumns(db)
    const config = await getQualityGateConfig(db)
    const submittedByFilter = req.nextUrl.searchParams.get('submitted_by')

    const qualitySelect = hasQualityCols
      ? `, m.quality_status, m.quality_score, m.quality_reasons_json, m.content_fingerprint`
      : ''

    const baseSelect = `
      SELECT v.kind, v.id,
        COALESCE(NULLIF(m.display_title, ''), v.title) AS title,
        substr(v.content, 1, 2000) AS content,
        v.source_url, v.created_at, v.updated_at,
        COALESCE(NULLIF(m.content_type, ''), v.kind) AS content_type,
        COALESCE(m.summary, '') AS summary,
        COALESCE(m.saved_reason, '') AS saved_reason,
        COALESCE(m.topics_json, '[]') AS topics_json,
        COALESCE(m.submitted_by, 'unknown') AS submitted_by,
        COALESCE(m.source_status, 'unknown') AS source_status,
        COALESCE(m.decision_question, '') AS decision_question,
        COALESCE(m.favorite, 0) AS favorite,
        MAX(v.archived, COALESCE(m.archived, 0)) AS archived,
        COALESCE(m.revision, 1) AS revision,
        m.canonical_source
        ${qualitySelect}
      FROM library_content v
      LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
      WHERE v.kind NOT IN ('inspiration', 'post')
    `

    const [activeRes, archivedRes, membersRes] = await Promise.all([
      db
        .prepare(`${baseSelect} AND MAX(v.archived, COALESCE(m.archived, 0)) = 0 ORDER BY v.created_at DESC LIMIT 1000`)
        .all<ScanRow>(),
      db
        .prepare(`${baseSelect} AND MAX(v.archived, COALESCE(m.archived, 0)) = 1 ORDER BY v.updated_at DESC LIMIT 200`)
        .all<ScanRow>(),
      db
        .prepare(
          `SELECT l.kind, l.item_id, p.id AS collection_id, p.title AS collection_title
           FROM library_members l
           JOIN projects p ON p.id = l.collection_id AND p.status != 'archived'`,
        )
        .all<{ kind: string; item_id: string; collection_id: string; collection_title: string }>(),
    ])

    const collectionsByItem = new Map<string, { id: string; title: string }[]>()
    for (const m of membersRes.results || []) {
      const key = `${m.kind}:${m.item_id}`
      const list = collectionsByItem.get(key) || []
      list.push({ id: m.collection_id, title: m.collection_title })
      collectionsByItem.set(key, list)
    }

    const activeRows = activeRes.results || []
    const duplicateMap = config.dedupeAllKinds
      ? detectDuplicatesInItems(
          activeRows.map((row) => ({
            kind: row.kind,
            id: row.id,
            title: row.title,
            content: row.content,
            summary: row.summary,
            source_url: row.source_url,
            canonical_source: row.canonical_source,
            content_fingerprint: row.content_fingerprint,
            favorite: Boolean(row.favorite),
            in_collection: (collectionsByItem.get(`${row.kind}:${row.id}`)?.length || 0) > 0,
            submitted_by: row.submitted_by,
            created_at: row.created_at,
            topics: parseTopics(row.topics_json),
          })),
        )
      : new Map<string, QualityDuplicateMatch>()

    const groupBuckets = new Map<QualityReasonCode, HygieneScanItem[]>()
    const protectedItems: HygieneScanItem[] = []
    let highConfidenceCount = 0

    for (const row of activeRows) {
      if (submittedByFilter && row.submitted_by !== submittedByFilter) continue
      const key = `${row.kind}:${row.id}`
      const collections = collectionsByItem.get(key) || []
      const topics = parseTopics(row.topics_json)
      const isWhitelisted =
        row.quality_status === 'whitelisted' || config.whitelistedItems.includes(key)

      const protectedReasons: Array<'favorite' | 'in_collection' | 'whitelisted'> = []
      if (row.favorite) protectedReasons.push('favorite')
      if (collections.length > 0) protectedReasons.push('in_collection')
      if (isWhitelisted) protectedReasons.push('whitelisted')
      const isProtected = protectedReasons.length > 0

      const dupMatch = duplicateMap.get(key) || null
      // Evaluate using agent-level strictness for hygiene discovery so low-signal items surface clearly
      const evaluation = evaluateLibraryQuality(
        {
          type: (row.content_type || row.kind) as QualityContentType,
          kind: row.kind,
          id: row.id,
          title: row.title,
          content: row.content,
          summary: row.summary,
          savedReason: row.saved_reason,
          sourceUrl: row.source_url,
          sourceStatus: row.source_status,
          topics,
          decisionQuestion: row.decision_question,
          submittedBy: row.submitted_by === 'manual' ? 'manual' : 'agent',
          whitelisted: false, // inspect raw quality first, then apply protection classification below
          duplicateMatch: dupMatch,
        },
        config,
      )

      if (evaluation.decision === 'allow' && evaluation.reasons.length === 0) continue

      const primaryReason = pickPrimaryReason(evaluation.reasons)
      if (!primaryReason) continue

      const item: HygieneScanItem = {
        kind: row.kind,
        id: row.id,
        title: row.title,
        content_type: row.content_type || row.kind,
        submitted_by: row.submitted_by,
        source_url: row.source_url,
        summary: row.summary,
        preview: (row.summary || row.content || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        topics,
        created_at: row.created_at,
        revision: row.revision,
        href: libraryHref(row.kind as LibraryKind, row.id),
        favorite: Boolean(row.favorite),
        archived: false,
        collections,
        protected: isProtected,
        protected_reasons: protectedReasons,
        decision: evaluation.decision,
        score: evaluation.score,
        primary_reason: primaryReason,
        reasons: evaluation.reasons,
        ...(dupMatch ? { duplicate_of: dupMatch } : {}),
      }

      if (isProtected) {
        protectedItems.push(item)
        continue
      }

      if (QUALITY_REASON_META[primaryReason].confidence === 'high') {
        highConfidenceCount += 1
      }
      const list = groupBuckets.get(primaryReason) || []
      list.push(item)
      groupBuckets.set(primaryReason, list)
    }

    const confRank = { high: 3, medium: 2, low: 1 }
    const groups: HygieneReasonGroup[] = [...groupBuckets.entries()]
      .map(([code, items]) => ({
        code,
        label: QUALITY_REASON_META[code].label,
        description: QUALITY_REASON_META[code].description,
        confidence: QUALITY_REASON_META[code].confidence,
        count: items.length,
        items,
      }))
      .sort(
        (a, b) =>
          confRank[b.confidence] - confRank[a.confidence] || b.count - a.count,
      )

    const quarantinedItems: HygieneScanItem[] = (archivedRes.results || []).map((row) => {
      const key = `${row.kind}:${row.id}`
      const collections = collectionsByItem.get(key) || []
      const storedReasons = parseReasonsJson(row.quality_reasons_json)
      return {
        kind: row.kind,
        id: row.id,
        title: row.title,
        content_type: row.content_type || row.kind,
        submitted_by: row.submitted_by,
        source_url: row.source_url,
        summary: row.summary,
        preview: (row.summary || row.content || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        topics: parseTopics(row.topics_json),
        created_at: row.created_at,
        revision: row.revision,
        href: libraryHref(row.kind as LibraryKind, row.id),
        favorite: Boolean(row.favorite),
        archived: true,
        collections,
        protected: false,
        protected_reasons: [],
        decision: row.quality_status === 'quarantined' ? 'quarantine' : 'allow',
        score: typeof row.quality_score === 'number' ? row.quality_score : 50,
        primary_reason: pickPrimaryReason(storedReasons),
        reasons: storedReasons,
      }
    })

    const flaggedCount = groups.reduce((acc, g) => acc + g.count, 0)

    return ok({
      dry_run: true,
      schema_migrated: hasQualityCols,
      summary: {
        total_active: activeRows.length,
        flagged_count: flaggedCount,
        high_confidence_count: highConfidenceCount,
        protected_count: protectedItems.length,
        archived_count: quarantinedItems.length,
      },
      groups,
      protected_items: protectedItems,
      archived_items: quarantinedItems,
      config,
    })
  } catch (error) {
    return fail(
      error instanceof BrainApiError ? error.message : '内容体检扫描失败，请稍后重试',
      error instanceof BrainApiError ? error.status : 500,
    )
  }
}

export async function POST(req: NextRequest) {
  if (!(await isAdminAuthenticated(req.cookies.get(COOKIE_NAME)?.value))) {
    return fail('Unauthorized', 401)
  }
  const route = await getRouteEnvWithDb()
  if (!route.ok) return route.response

  try {
    const db = route.db
    const input = parseLibrary(hygieneActionSchema, await readBody(req))
    const hasQualityCols = await hasQualityMetadataColumns(db)

    if (input.action === 'update_config') {
      const config = await saveQualityGateConfig(db, input.config)
      return ok({ action: 'update_config', config })
    }

    if (input.action === 'archive') {
      const protectedMap = await fetchProtectedMap(db, input.items)
      const actionable: Array<{ kind: HygieneKind; id: string }> = []
      const skippedProtected: Array<{
        kind: HygieneKind
        id: string
        reasons: Array<'favorite' | 'in_collection'>
      }> = []

      for (const item of input.items) {
        const key = `${item.kind}:${item.id}`
        const pReasons = protectedMap.get(key)
        if (pReasons && pReasons.length > 0 && !input.include_protected) {
          skippedProtected.push({ kind: item.kind, id: item.id, reasons: pReasons })
          continue
        }
        actionable.push(item)
      }

      if (actionable.length > 0) {
        const statements: D1PreparedStatement[] = []
        for (const item of actionable) {
          statements.push(
            db
              .prepare('INSERT OR IGNORE INTO library_metadata(kind, item_id) VALUES (?, ?)')
              .bind(item.kind, item.id),
          )
          if (hasQualityCols) {
            statements.push(
              db
                .prepare(
                  "UPDATE library_metadata SET archived = 1, quality_status = 'quarantined' WHERE kind = ? AND item_id = ?",
                )
                .bind(item.kind, item.id),
            )
          } else {
            statements.push(
              db
                .prepare('UPDATE library_metadata SET archived = 1 WHERE kind = ? AND item_id = ?')
                .bind(item.kind, item.id),
            )
          }
          if (item.kind === 'note') {
            statements.push(
              db
                .prepare("UPDATE notes SET archived = 1, updated_at = strftime('%s','now') WHERE id = ?")
                .bind(item.id),
            )
          } else if (item.kind === 'inbox') {
            statements.push(
              db
                .prepare(
                  "UPDATE inbox_items SET status = 'archived', updated_at = strftime('%s','now') WHERE id = ?",
                )
                .bind(item.id),
            )
          }
        }
        await db.batch(statements)
      }

      return ok({
        action: 'archive',
        archived_count: actionable.length,
        skipped_protected: skippedProtected,
        items: actionable,
      })
    }

    if (input.action === 'whitelist') {
      const currentConfig = await getQualityGateConfig(db)
      const nextWhitelist = new Set(currentConfig.whitelistedItems)
      for (const item of input.items) {
        nextWhitelist.add(`${item.kind}:${item.id}`)
      }
      await saveQualityGateConfig(db, { whitelistedItems: [...nextWhitelist] })

      const statements: D1PreparedStatement[] = []
      for (const item of input.items) {
        statements.push(
          db
            .prepare('INSERT OR IGNORE INTO library_metadata(kind, item_id) VALUES (?, ?)')
            .bind(item.kind, item.id),
        )
        if (hasQualityCols) {
          statements.push(
            db
              .prepare(
                input.restore
                  ? "UPDATE library_metadata SET quality_status = 'whitelisted', archived = 0 WHERE kind = ? AND item_id = ?"
                  : "UPDATE library_metadata SET quality_status = 'whitelisted' WHERE kind = ? AND item_id = ?",
              )
              .bind(item.kind, item.id),
          )
        } else if (input.restore) {
          statements.push(
            db
              .prepare('UPDATE library_metadata SET archived = 0 WHERE kind = ? AND item_id = ?')
              .bind(item.kind, item.id),
          )
        }
        if (input.restore) {
          if (item.kind === 'note') {
            statements.push(
              db
                .prepare("UPDATE notes SET archived = 0, updated_at = strftime('%s','now') WHERE id = ?")
                .bind(item.id),
            )
          } else if (item.kind === 'inbox') {
            statements.push(
              db
                .prepare(
                  "UPDATE inbox_items SET status = CASE WHEN target_id IS NULL THEN 'inbox' ELSE 'organized' END, updated_at = strftime('%s','now') WHERE id = ?",
                )
                .bind(item.id),
            )
          }
        }
      }
      if (statements.length > 0) await db.batch(statements)

      return ok({
        action: 'whitelist',
        whitelisted_count: input.items.length,
        restored: Boolean(input.restore),
        items: input.items,
      })
    }

    // action === 'restore'
    const statements: D1PreparedStatement[] = []
    for (const item of input.items) {
      statements.push(
        db
          .prepare('INSERT OR IGNORE INTO library_metadata(kind, item_id) VALUES (?, ?)')
          .bind(item.kind, item.id),
      )
      if (hasQualityCols) {
        statements.push(
          db
            .prepare(
              "UPDATE library_metadata SET archived = 0, quality_status = CASE WHEN quality_status = 'quarantined' THEN 'pass' ELSE quality_status END WHERE kind = ? AND item_id = ?",
            )
            .bind(item.kind, item.id),
        )
      } else {
        statements.push(
          db
            .prepare('UPDATE library_metadata SET archived = 0 WHERE kind = ? AND item_id = ?')
            .bind(item.kind, item.id),
        )
      }
      if (item.kind === 'note') {
        statements.push(
          db
            .prepare("UPDATE notes SET archived = 0, updated_at = strftime('%s','now') WHERE id = ?")
            .bind(item.id),
        )
      } else if (item.kind === 'inbox') {
        statements.push(
          db
            .prepare(
              "UPDATE inbox_items SET status = CASE WHEN target_id IS NULL THEN 'inbox' ELSE 'organized' END, updated_at = strftime('%s','now') WHERE id = ?",
            )
            .bind(item.id),
        )
      }
    }
    if (statements.length > 0) await db.batch(statements)

    return ok({
      action: 'restore',
      restored_count: input.items.length,
      items: input.items,
    })
  } catch (error) {
    return fail(
      error instanceof BrainApiError ? error.message : '存量清理操作失败，请稍后重试',
      error instanceof BrainApiError ? error.status : 500,
    )
  }
}
