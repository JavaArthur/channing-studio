import { BrainApiError } from '@/lib/agent-brain/validation'
import type { Database } from '@/lib/repositories/schema'
import { libraryHref, type LibraryKind } from './types'
import {
  canonicalizeSourceUrl,
  computeContentFingerprint,
  DEFAULT_QUALITY_GATE_CONFIG,
  isAggregatorUrl,
  isUnsafeOrLocalUrl,
  mergeQualityGateConfig,
  normalizeTitleForDedupe,
  type QualityDecision,
  type QualityDuplicateMatch,
  type QualityEvaluation,
  type QualityGateConfig,
  type QualityReason,
} from './quality'
import { parseLibrary, qualityGateConfigPatchSchema } from './validation'

export const QUALITY_GATE_CONFIG_KEY = 'library_quality_gate_config'

export class QualityGateError extends BrainApiError {
  readonly code = 'QUALITY_GATE_REJECTED' as const
  readonly evaluation: QualityEvaluation
  readonly quality: {
    decision: QualityDecision
    score: number
    reasons: QualityReason[]
  }
  readonly duplicateOf?: QualityDuplicateMatch
  readonly hint: string

  constructor(evaluation: QualityEvaluation, message?: string) {
    const status = evaluation.duplicate_of ? 409 : 422
    const defaultMsg =
      message ||
      evaluation.reasons.map((r) => r.message).join('；') ||
      '内容未通过资料库入库质量门禁'
    super(status, defaultMsg)
    this.evaluation = evaluation
    this.quality = {
      decision: evaluation.decision,
      score: evaluation.score,
      reasons: evaluation.reasons,
    }
    this.duplicateOf = evaluation.duplicate_of
    this.hint = buildQualityRejectionHint(evaluation)
  }
}

export function buildQualityRejectionHint(evaluation: QualityEvaluation): string {
  if (evaluation.duplicate_of) {
    return `资料库已有高度重复条目（${evaluation.duplicate_of.href}），请改用 update_library_item 增量补充或直接引用原条目，避免重复入库。`
  }
  const codes = new Set(evaluation.reasons.map((r) => r.code))
  if (codes.has('BOT_ROUTINE_LOG')) {
    return '无需为无新发现的每日巡检写入笔记；如有值得长期沉淀的单条内容，请拆出后通过 capture_library_item 附上 summary 和 topics 提交。'
  }
  if (codes.has('SCRAPE_FAILURE_OR_PAYWALL')) {
    return '页面抓取失败或命中验证码/登录墙，请先核实原文内容，或提供有实质信息的 summary/saved_reason 后再提交。'
  }
  if (codes.has('INVALID_OR_UNSAFE_URL')) {
    return '请提供合法且可公开访问的 HTTP(S) 原始链接，不要包含凭据或本地内网地址。'
  }
  if (codes.has('EMPTY_OR_SYMBOL_ONLY') || codes.has('TOO_SHORT_LOW_SIGNAL')) {
    return '请补充有实质信息的正文、摘要、代码块或保存理由，或在确需强制收录时显式传入 bypass_quality_gate: true。'
  }
  return '请优化内容信息量或改用 capture_library_item 补充 summary、topics 与 saved_reason 后重试。'
}

const schemaSupportCache = new WeakMap<Database, boolean>()

export function resetQualitySchemaCache(db: Database): void {
  schemaSupportCache.delete(db)
}

export async function hasQualityMetadataColumns(db: Database): Promise<boolean> {
  const cached = schemaSupportCache.get(db)
  if (cached !== undefined) return cached
  try {
    const { results } = await db
      .prepare('PRAGMA table_info(library_metadata)')
      .all<{ name: string }>()
    const cols = new Set((results || []).map((r) => r.name))
    const supported =
      cols.has('quality_status') &&
      cols.has('quality_score') &&
      cols.has('quality_reasons_json') &&
      cols.has('content_fingerprint')
    schemaSupportCache.set(db, supported)
    return supported
  } catch {
    return false
  }
}

export async function getQualityGateConfig(db: Database): Promise<QualityGateConfig> {
  try {
    const row = await db
      .prepare('SELECT value FROM site_settings WHERE key = ?')
      .bind(QUALITY_GATE_CONFIG_KEY)
      .first<{ value: string }>()
    if (!row?.value) return mergeQualityGateConfig(DEFAULT_QUALITY_GATE_CONFIG)
    const parsed = JSON.parse(row.value)
    const validated = qualityGateConfigPatchSchema.safeParse(parsed)
    if (!validated.success) return mergeQualityGateConfig(DEFAULT_QUALITY_GATE_CONFIG)
    return mergeQualityGateConfig(validated.data as Partial<QualityGateConfig>)
  } catch {
    return mergeQualityGateConfig(DEFAULT_QUALITY_GATE_CONFIG)
  }
}

export async function saveQualityGateConfig(
  db: Database,
  patch: unknown,
): Promise<QualityGateConfig> {
  const parsed = parseLibrary(qualityGateConfigPatchSchema, patch)
  if (parsed.blockTitlePatterns) {
    for (const pattern of parsed.blockTitlePatterns) {
      try {
        new RegExp(pattern, 'i')
      } catch {
        throw new BrainApiError(400, `无效的标题屏蔽正则表达式: ${pattern}`)
      }
    }
  }
  const current = await getQualityGateConfig(db)
  const merged = mergeQualityGateConfig({
    ...current,
    ...parsed,
    minChars: {
      ...current.minChars,
      ...(parsed.minChars || {}),
    },
  })
  await db
    .prepare('INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)')
    .bind(QUALITY_GATE_CONFIG_KEY, JSON.stringify(merged))
    .run()
  return merged
}

export async function findActiveLibraryDuplicate(
  db: Database,
  params: {
    canonicalSource: string | null
    normalizedTitle: string
    contentFingerprint: string
    excludeKind?: LibraryKind
    excludeId?: string
    /** Skip matching same-kind URL for tool/article so captureLibraryItem can reuse_source cleanly */
    skipSameKindUrlFor?: LibraryKind | null
  },
): Promise<QualityDuplicateMatch | null> {
  const hasQualityCols = await hasQualityMetadataColumns(db)
  const canonicalUsable =
    params.canonicalSource &&
    !isUnsafeOrLocalUrl(params.canonicalSource).placeholder &&
    !isAggregatorUrl(params.canonicalSource)
      ? params.canonicalSource
      : null

  // 1. Direct canonical URL lookup
  if (canonicalUsable) {
    let urlPrefix = canonicalUsable
    try {
      const u = new URL(canonicalUsable)
      urlPrefix = u.origin + u.pathname
    } catch {}
    const { results } = await db
      .prepare(
        `SELECT v.kind, v.id, COALESCE(NULLIF(m.display_title,''), v.title) AS title, v.source_url, m.canonical_source
         FROM library_content v
         LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
         WHERE v.kind NOT IN ('inspiration', 'post')
           AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
           AND (m.canonical_source = ? OR v.source_url = ? OR instr(COALESCE(v.source_url, ''), ?) = 1)
         LIMIT 20`,
      )
      .bind(canonicalUsable, canonicalUsable, urlPrefix)
      .all<{
        kind: LibraryKind
        id: string
        title: string
        source_url: string | null
        canonical_source: string | null
      }>()

    for (const row of results || []) {
      if (row.kind === params.excludeKind && row.id === params.excludeId) continue
      if (params.skipSameKindUrlFor && row.kind === params.skipSameKindUrlFor) continue
      const rowCanonical = row.canonical_source || canonicalizeSourceUrl(row.source_url)
      if (rowCanonical === canonicalUsable) {
        return {
          kind: row.kind,
          id: row.id,
          title: row.title,
          href: libraryHref(row.kind, row.id),
          match_type: 'source_url',
        }
      }
    }
  }

  // 2. Direct fingerprint index lookup when quality columns exist
  if (hasQualityCols && params.contentFingerprint) {
    const fpRow = await db
      .prepare(
        `SELECT v.kind, v.id, COALESCE(NULLIF(m.display_title,''), v.title) AS title
         FROM library_content v
         JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
         WHERE v.kind NOT IN ('inspiration', 'post')
           AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
           AND m.content_fingerprint = ?
         LIMIT 1`,
      )
      .bind(params.contentFingerprint)
      .first<{ kind: LibraryKind; id: string; title: string }>()

    if (fpRow && !(fpRow.kind === params.excludeKind && fpRow.id === params.excludeId)) {
      return {
        kind: fpRow.kind,
        id: fpRow.id,
        title: fpRow.title,
        href: libraryHref(fpRow.kind, fpRow.id),
        match_type: 'fingerprint',
      }
    }
  }

  // 3. Normalized title & fallback fingerprint scan over recent active items
  const { results: activeRows } = await db
    .prepare(
      `SELECT v.kind, v.id, COALESCE(NULLIF(m.display_title,''), v.title) AS title,
              substr(v.content, 1, 800) AS content, COALESCE(m.summary, '') AS summary
       FROM library_content v
       LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
       WHERE v.kind NOT IN ('inspiration', 'post')
         AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
       ORDER BY v.updated_at DESC
       LIMIT 500`,
    )
    .all<{
      kind: LibraryKind
      id: string
      title: string
      content: string
      summary: string
    }>()

  for (const row of activeRows || []) {
    if (row.kind === params.excludeKind && row.id === params.excludeId) continue
    if (params.contentFingerprint) {
      const rowFp = computeContentFingerprint(row.title, row.content, row.summary)
      if (rowFp === params.contentFingerprint) {
        return {
          kind: row.kind,
          id: row.id,
          title: row.title,
          href: libraryHref(row.kind, row.id),
          match_type: 'fingerprint',
        }
      }
    }
    if (params.normalizedTitle.length >= 8) {
      const rowNormTitle = normalizeTitleForDedupe(row.title)
      if (rowNormTitle === params.normalizedTitle) {
        return {
          kind: row.kind,
          id: row.id,
          title: row.title,
          href: libraryHref(row.kind, row.id),
          match_type: 'title',
        }
      }
    }
  }

  return null
}

export async function updateLibraryQualityMetadata(
  db: Database,
  kind: LibraryKind,
  itemId: string,
  params: {
    archived?: boolean
    qualityStatus: 'pass' | 'flagged' | 'quarantined' | 'whitelisted'
    qualityScore: number
    qualityReasons: QualityReason[]
    contentFingerprint: string
    canonicalSource?: string | null
    submittedBy?: 'agent' | 'manual' | 'unknown'
  },
): Promise<void> {
  const hasQualityCols = await hasQualityMetadataColumns(db)
  const sets: string[] = []
  const values: Array<string | number | null> = []

  if (params.archived !== undefined) {
    sets.push('archived = ?')
    values.push(params.archived ? 1 : 0)
  }
  if (params.canonicalSource !== undefined) {
    sets.push('canonical_source = ?')
    values.push(params.canonicalSource)
  }
  if (params.submittedBy !== undefined) {
    sets.push('submitted_by = ?')
    values.push(params.submittedBy)
  }
  if (hasQualityCols) {
    sets.push(
      'quality_status = ?',
      'quality_score = ?',
      'quality_reasons_json = ?',
      'content_fingerprint = ?',
    )
    values.push(
      params.qualityStatus,
      Math.round(params.qualityScore),
      JSON.stringify(params.qualityReasons.map((r) => ({ code: r.code, severity: r.severity, message: r.message }))),
      params.contentFingerprint,
    )
  }

  if (sets.length === 0) return

  await db
    .prepare('INSERT OR IGNORE INTO library_metadata(kind, item_id) VALUES (?, ?)')
    .bind(kind, itemId)
    .run()

  await db
    .prepare(`UPDATE library_metadata SET ${sets.join(', ')} WHERE kind = ? AND item_id = ?`)
    .bind(...values, kind, itemId)
    .run()
}
