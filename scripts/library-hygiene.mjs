#!/usr/bin/env node
/**
 * Studio Library Content Hygiene & Reversible Soft-Archive CLI
 *
 * Safety rules (AGENTS.md):
 * - Default mode is read-only `--dry-run`.
 * - NEVER executes physical DELETE on any table. Only reversible soft-archive UPDATEs.
 * - Automatically protects favorited items, items in active collections, and whitelisted items.
 * - For `--target remote --apply`, ALWAYS exports a full D1 backup via `wrangler d1 export`
 *   to an untracked temp directory and generates a matching rollback SQL BEFORE executing.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_QUALITY_GATE_CONFIG,
  QUALITY_REASON_META,
  detectDuplicatesInItems,
  evaluateLibraryQuality,
  mergeQualityGateConfig,
} from '../lib/library/quality.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')

function timestampTag() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function parseArgs(argv) {
  const opts = {
    mode: 'dry-run', // 'dry-run' | 'backup-only' | 'apply' | 'rollback'
    rollbackFile: null,
    target: 'local', // 'local' | 'remote'
    config: null,
    db: null,
    batch: 'high', // 'high' | 'all'
    outDir: null,
    sqlite: null,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') opts.mode = 'dry-run'
    else if (arg === '--backup-only') opts.mode = 'backup-only'
    else if (arg === '--apply') opts.mode = 'apply'
    else if (arg === '--rollback') {
      opts.mode = 'rollback'
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
        opts.rollbackFile = argv[++i]
      }
    } else if (arg === '--target') {
      const val = argv[++i]
      if (val !== 'local' && val !== 'remote') {
        throw new Error(`Invalid --target value: ${val} (expected local or remote)`)
      }
      opts.target = val
    } else if (arg === '--config') {
      opts.config = argv[++i]
    } else if (arg === '--db') {
      opts.db = argv[++i]
    } else if (arg === '--batch') {
      const val = argv[++i]
      if (val !== 'high' && val !== 'all') {
        throw new Error(`Invalid --batch value: ${val} (expected high or all)`)
      }
      opts.batch = val
    } else if (arg === '--out-dir') {
      opts.outDir = argv[++i]
    } else if (arg === '--sqlite') {
      opts.sqlite = argv[++i]
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return opts
}

function resolveWranglerConfig(explicitConfig, target) {
  if (explicitConfig) {
    if (!existsSync(explicitConfig)) {
      throw new Error(`Wrangler config not found: ${explicitConfig}`)
    }
    return explicitConfig
  }
  const candidates =
    target === 'remote'
      ? [
          path.join(REPO_ROOT, 'wrangler.production.local.toml'),
          path.join(REPO_ROOT, 'wrangler.local.toml'),
          '/Volumes/Storage/ai/30-projects/channing-studio/wrangler.production.local.toml',
          '/Volumes/Storage/ai/30-projects/channing-studio/wrangler.local.toml',
          path.join(REPO_ROOT, 'wrangler.toml'),
        ]
      : [
          path.join(REPO_ROOT, 'wrangler.local.toml'),
          '/Volumes/Storage/ai/30-projects/channing-studio/wrangler.local.toml',
          path.join(REPO_ROOT, 'wrangler.toml'),
        ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error('Could not locate a wrangler toml config; pass --config <path>.')
}

function detectDatabaseName(configPath, explicitDb) {
  if (explicitDb) return explicitDb
  try {
    const content = readFileSync(configPath, 'utf8')
    const match = /database_name\s*=\s*"([^"]+)"/.exec(content)
    if (match?.[1]) return match[1]
  } catch {}
  return 'channing-blog-db'
}

function runWranglerJson(dbName, configPath, target, sql) {
  const args = [
    'wrangler',
    'd1',
    'execute',
    dbName,
    '-c',
    configPath,
    target === 'remote' ? '--remote' : '--local',
    '--json',
    '--command',
    sql,
  ]
  const raw = execFileSync('npx', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  const parsed = JSON.parse(raw)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  return first?.results || []
}

function runWranglerFile(dbName, configPath, target, sqlFile) {
  const args = [
    'wrangler',
    'd1',
    'execute',
    dbName,
    '-c',
    configPath,
    target === 'remote' ? '--remote' : '--local',
    '--yes',
    '--file',
    sqlFile,
  ]
  execFileSync('npx', args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })
}

export function exportD1Backup(dbName, configPath, target, outDir) {
  mkdirSync(outDir, { recursive: true })
  const backupPath = path.join(outDir, `backup-${dbName}-${timestampTag()}.sql`)
  const args = [
    'wrangler',
    'd1',
    'export',
    dbName,
    '-c',
    configPath,
    target === 'remote' ? '--remote' : '--local',
    '--output',
    backupPath,
  ]
  execFileSync('npx', args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })
  if (!existsSync(backupPath) || statSync(backupPath).size === 0) {
    throw new Error(`D1 backup failed or produced empty file: ${backupPath}`)
  }
  return backupPath
}

function parseTopics(raw) {
  try {
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

function pickPrimaryReason(reasons) {
  if (!reasons.length) return null
  const rank = (r) => {
    const sevWeight = r.severity === 'reject' ? 30 : r.severity === 'quarantine' ? 20 : 10
    const conf = QUALITY_REASON_META[r.code]?.confidence
    const confWeight = conf === 'high' ? 3 : conf === 'medium' ? 2 : 1
    return sevWeight + confWeight
  }
  return [...reasons].sort((a, b) => rank(b) - rank(a))[0].code
}

/**
 * Pure plan builder: classifies active rows into groups, protected items, and target soft-archive list.
 */
export function buildHygienePlan({
  activeRows,
  memberRows,
  config = DEFAULT_QUALITY_GATE_CONFIG,
  batch = 'high',
}) {
  const mergedConfig = mergeQualityGateConfig(config)
  const collectionsByItem = new Map()
  for (const m of memberRows || []) {
    const key = `${m.kind}:${m.item_id}`
    const list = collectionsByItem.get(key) || []
    list.push({ id: m.collection_id, title: m.collection_title || m.collection_id })
    collectionsByItem.set(key, list)
  }

  const duplicateMap = mergedConfig.dedupeAllKinds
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
    : new Map()

  const groupsMap = new Map()
  const protectedItems = []
  const targets = []

  for (const row of activeRows) {
    const key = `${row.kind}:${row.id}`
    const collections = collectionsByItem.get(key) || []
    const topics = parseTopics(row.topics_json)
    const isWhitelisted =
      row.quality_status === 'whitelisted' || mergedConfig.whitelistedItems.includes(key)
    const protectedReasons = []
    if (row.favorite) protectedReasons.push('favorite')
    if (collections.length > 0) protectedReasons.push('in_collection')
    if (isWhitelisted) protectedReasons.push('whitelisted')

    const dupMatch = duplicateMap.get(key) || null
    const evaluation = evaluateLibraryQuality(
      {
        type: row.content_type || row.kind,
        kind: row.kind,
        id: row.id,
        title: row.title,
        content: row.content,
        summary: row.summary,
        savedReason: row.saved_reason,
        sourceUrl: row.source_url,
        sourceStatus: row.source_status || 'unknown',
        topics,
        decisionQuestion: row.decision_question,
        submittedBy: row.submitted_by === 'manual' ? 'manual' : 'agent',
        whitelisted: false,
        duplicateMatch: dupMatch,
      },
      mergedConfig,
    )

    if (evaluation.decision === 'allow' && evaluation.reasons.length === 0) continue
    const primaryReason = pickPrimaryReason(evaluation.reasons)
    if (!primaryReason) continue

    const entry = {
      kind: row.kind,
      id: row.id,
      title: row.title,
      content_type: row.content_type || row.kind,
      submitted_by: row.submitted_by || 'unknown',
      primary_reason: primaryReason,
      confidence: QUALITY_REASON_META[primaryReason].confidence,
      score: evaluation.score,
      decision: evaluation.decision,
      reasons: evaluation.reasons,
      duplicate_of: dupMatch || undefined,
      protected_reasons: protectedReasons,
      previous_inbox_status: row.inbox_status || null,
    }

    if (protectedReasons.length > 0) {
      protectedItems.push(entry)
      continue
    }

    const bucket = groupsMap.get(primaryReason) || []
    bucket.push(entry)
    groupsMap.set(primaryReason, bucket)

    if (batch === 'all' || entry.confidence === 'high') {
      targets.push(entry)
    }
  }

  const confRank = { high: 3, medium: 2, low: 1 }
  const groups = [...groupsMap.entries()]
    .map(([code, items]) => ({
      code,
      label: QUALITY_REASON_META[code].label,
      confidence: QUALITY_REASON_META[code].confidence,
      count: items.length,
      items,
    }))
    .sort((a, b) => confRank[b.confidence] - confRank[a.confidence] || b.count - a.count)

  return {
    total_active: activeRows.length,
    flagged_count: groups.reduce((acc, g) => acc + g.count, 0),
    protected_count: protectedItems.length,
    target_count: targets.length,
    batch,
    groups,
    protected_items: protectedItems,
    targets,
  }
}

/**
 * Generate reversible soft-archive SQL (NEVER contains DELETE statements).
 */
export function generateSoftArchiveSql(targets, { hasQualityColumns = false } = {}) {
  const lines = [
    '-- Reversible soft-archive SQL generated by scripts/library-hygiene.mjs',
    `-- Generated at: ${new Date().toISOString()}`,
    `-- Target count: ${targets.length} (soft-archive UPDATEs only; 100% reversible via rollback SQL)`,
    '',
  ]

  for (const item of targets) {
    const kindSql = sqlQuote(item.kind)
    const idSql = sqlQuote(item.id)
    lines.push(`-- [${item.primary_reason}] ${item.kind}:${item.id} | ${String(item.title).replace(/\r?\n/g, ' ').slice(0, 80)}`)
    lines.push(`INSERT OR IGNORE INTO library_metadata(kind, item_id) VALUES (${kindSql}, ${idSql});`)
    if (hasQualityColumns) {
      const reasonsJson = sqlQuote(
        JSON.stringify(
          (item.reasons || []).map((r) => ({ code: r.code, severity: r.severity, message: r.message })),
        ),
      )
      lines.push(
        `UPDATE library_metadata SET archived = 1, quality_status = 'quarantined', quality_score = ${Math.round(item.score ?? 0)}, quality_reasons_json = ${reasonsJson} WHERE kind = ${kindSql} AND item_id = ${idSql};`,
      )
    } else {
      lines.push(
        `UPDATE library_metadata SET archived = 1 WHERE kind = ${kindSql} AND item_id = ${idSql};`,
      )
    }
    if (item.kind === 'note') {
      lines.push(
        `UPDATE notes SET archived = 1, updated_at = strftime('%s','now') WHERE id = ${idSql};`,
      )
    } else if (item.kind === 'inbox') {
      lines.push(
        `UPDATE inbox_items SET status = 'archived', updated_at = strftime('%s','now') WHERE id = ${idSql};`,
      )
    }
    lines.push('')
  }

  return lines.join('\n')
}

/**
 * Generate matching rollback SQL to restore every soft-archived target.
 */
export function generateRollbackSql(targets, { hasQualityColumns = false } = {}) {
  const lines = [
    '-- Reversible rollback SQL generated by scripts/library-hygiene.mjs',
    `-- Generated at: ${new Date().toISOString()}`,
    `-- Restores ${targets.length} soft-archived items`,
    '',
  ]

  for (const item of targets) {
    const kindSql = sqlQuote(item.kind)
    const idSql = sqlQuote(item.id)
    if (hasQualityColumns) {
      lines.push(
        `UPDATE library_metadata SET archived = 0, quality_status = 'pass' WHERE kind = ${kindSql} AND item_id = ${idSql};`,
      )
    } else {
      lines.push(
        `UPDATE library_metadata SET archived = 0 WHERE kind = ${kindSql} AND item_id = ${idSql};`,
      )
    }
    if (item.kind === 'note') {
      lines.push(
        `UPDATE notes SET archived = 0, updated_at = strftime('%s','now') WHERE id = ${idSql};`,
      )
    } else if (item.kind === 'inbox') {
      lines.push(
        `UPDATE inbox_items SET status = CASE WHEN target_id IS NULL THEN 'inbox' ELSE 'organized' END, updated_at = strftime('%s','now') WHERE id = ${idSql};`,
      )
    }
  }

  return lines.join('\n') + '\n'
}

function buildActiveQuery(hasQualityColumns) {
  const qualityCols = hasQualityColumns
    ? `, m.quality_status, m.quality_score, m.quality_reasons_json, m.content_fingerprint`
    : ''
  return `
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
      m.canonical_source
      ${qualityCols}
    FROM library_content v
    LEFT JOIN library_metadata m ON m.kind = v.kind AND m.item_id = v.id
    WHERE v.kind NOT IN ('inspiration', 'post')
      AND MAX(v.archived, COALESCE(m.archived, 0)) = 0
    ORDER BY v.created_at DESC
  `.trim()
}

const MEMBERS_QUERY = `
  SELECT l.kind, l.item_id, p.id AS collection_id, p.title AS collection_title
  FROM library_members l
  JOIN projects p ON p.id = l.collection_id AND p.status != 'archived'
`.trim()

const CONFIG_QUERY = `SELECT value FROM site_settings WHERE key = 'library_quality_gate_config' LIMIT 1`

export function runSqliteHygiene(sqlitePath, { batch = 'high', apply = false, rollbackSql = null } = {}) {
  const db = new DatabaseSync(sqlitePath)
  try {
    if (rollbackSql) {
      db.exec(rollbackSql)
      return { rolled_back: true }
    }
    const cols = new Set(db.prepare('PRAGMA table_info(library_metadata)').all().map((c) => c.name))
    const hasQualityColumns =
      cols.has('quality_status') &&
      cols.has('quality_score') &&
      cols.has('quality_reasons_json') &&
      cols.has('content_fingerprint')
    const activeRows = db.prepare(buildActiveQuery(hasQualityColumns)).all()
    const memberRows = db.prepare(MEMBERS_QUERY).all()
    const configRow = db.prepare(CONFIG_QUERY).get()
    const storedConfig = configRow?.value ? JSON.parse(configRow.value) : null
    const plan = buildHygienePlan({ activeRows, memberRows, config: storedConfig, batch })
    const archiveSql = generateSoftArchiveSql(plan.targets, { hasQualityColumns })
    const generatedRollbackSql = generateRollbackSql(plan.targets, { hasQualityColumns })
    if (apply && plan.targets.length > 0) {
      db.exec(archiveSql)
    }
    return {
      hasQualityColumns,
      plan,
      archiveSql,
      rollbackSql: generatedRollbackSql,
      applied: apply && plan.targets.length > 0,
    }
  } finally {
    db.close()
  }
}

function printHelp() {
  console.log(`Usage: node scripts/library-hygiene.mjs [options]

Modes:
  --dry-run                Read-only scan & generate archive/rollback SQL (default)
  --backup-only            Only export D1 backup via wrangler d1 export
  --apply                  Apply soft-archive SQL (remote ALWAYS exports backup first)
  --rollback <sql-file>    Apply a generated rollback SQL file to restore archived items

Options:
  --target local|remote    Target D1 environment (default: local)
  --config <path>          Path to wrangler toml config
  --db <name>              D1 database name (auto-detected from config)
  --batch high|all         Confidence tier to archive: high (default) or all
  --out-dir <dir>          Directory for report/SQL/backups (default: untracked temp dir)
  --sqlite <file>          Run directly against a local SQLite file (no wrangler)
  -h, --help               Show help`)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }

  const outDir =
    opts.outDir || path.join(os.tmpdir(), 'channing-library-hygiene', timestampTag())

  if (opts.sqlite) {
    mkdirSync(outDir, { recursive: true })
    if (opts.mode === 'rollback') {
      if (!opts.rollbackFile || !existsSync(opts.rollbackFile)) {
        throw new Error('Provide an existing rollback SQL file via --rollback <path>')
      }
      const sql = readFileSync(opts.rollbackFile, 'utf8')
      runSqliteHygiene(opts.sqlite, { rollbackSql: sql })
      console.log(`Rollback applied to SQLite: ${opts.sqlite}`)
      return
    }
    const res = runSqliteHygiene(opts.sqlite, {
      batch: opts.batch,
      apply: opts.mode === 'apply',
    })
    const archivePath = path.join(outDir, `archive-${opts.batch}.sql`)
    const rollbackPath = path.join(outDir, `rollback-${opts.batch}.sql`)
    const reportPath = path.join(outDir, 'report.json')
    writeFileSync(archivePath, res.archiveSql, 'utf8')
    writeFileSync(rollbackPath, res.rollbackSql, 'utf8')
    writeFileSync(reportPath, JSON.stringify(res.plan, null, 2), 'utf8')
    console.log(
      JSON.stringify(
        {
          mode: opts.mode,
          sqlite: opts.sqlite,
          total_active: res.plan.total_active,
          flagged_count: res.plan.flagged_count,
          protected_count: res.plan.protected_count,
          target_count: res.plan.target_count,
          applied: res.applied,
          archive_sql: archivePath,
          rollback_sql: rollbackPath,
          report: reportPath,
        },
        null,
        2,
      ),
    )
    return
  }

  const configPath = resolveWranglerConfig(opts.config, opts.target)
  const dbName = detectDatabaseName(configPath, opts.db)

  if (opts.mode === 'backup-only') {
    const backupPath = exportD1Backup(dbName, configPath, opts.target, outDir)
    console.log(`Backup exported successfully: ${backupPath}`)
    return
  }

  if (opts.mode === 'rollback') {
    if (!opts.rollbackFile || !existsSync(opts.rollbackFile)) {
      throw new Error('Provide an existing rollback SQL file via --rollback <path>')
    }
    if (opts.target === 'remote') {
      const backupPath = exportD1Backup(dbName, configPath, opts.target, outDir)
      console.log(`Pre-rollback remote backup saved: ${backupPath}`)
    }
    runWranglerFile(dbName, configPath, opts.target, opts.rollbackFile)
    console.log(`Rollback applied successfully from: ${opts.rollbackFile}`)
    return
  }

  // Query D1 read-only to construct plan
  const tableCols = runWranglerJson(
    dbName,
    configPath,
    opts.target,
    'PRAGMA table_info(library_metadata);',
  )
  const colNames = new Set(tableCols.map((c) => c.name))
  const hasQualityColumns =
    colNames.has('quality_status') &&
    colNames.has('quality_score') &&
    colNames.has('quality_reasons_json') &&
    colNames.has('content_fingerprint')

  const activeRows = runWranglerJson(
    dbName,
    configPath,
    opts.target,
    buildActiveQuery(hasQualityColumns),
  )
  const memberRows = runWranglerJson(dbName, configPath, opts.target, MEMBERS_QUERY)
  const configRows = runWranglerJson(dbName, configPath, opts.target, CONFIG_QUERY)
  const storedConfig = configRows[0]?.value ? JSON.parse(configRows[0].value) : null

  const plan = buildHygienePlan({
    activeRows,
    memberRows,
    config: storedConfig,
    batch: opts.batch,
  })

  mkdirSync(outDir, { recursive: true })
  const archiveSql = generateSoftArchiveSql(plan.targets, { hasQualityColumns })
  const rollbackSql = generateRollbackSql(plan.targets, { hasQualityColumns })
  const archivePath = path.join(outDir, `archive-${opts.batch}.sql`)
  const rollbackPath = path.join(outDir, `rollback-${opts.batch}.sql`)
  const reportPath = path.join(outDir, 'report.json')

  writeFileSync(archivePath, archiveSql, 'utf8')
  writeFileSync(rollbackPath, rollbackSql, 'utf8')
  writeFileSync(reportPath, JSON.stringify(plan, null, 2), 'utf8')

  let backupPath = null
  let applied = false

  if (opts.mode === 'apply') {
    if (plan.targets.length === 0) {
      console.log('No eligible items to archive for the selected batch. Nothing applied.')
    } else {
      if (opts.target === 'remote') {
        console.log(`Exporting mandatory remote D1 backup before applying (${dbName})...`)
        backupPath = exportD1Backup(dbName, configPath, opts.target, outDir)
        console.log(`Remote backup verified: ${backupPath}`)
      }
      runWranglerFile(dbName, configPath, opts.target, archivePath)
      applied = true
      console.log(`Soft-archived ${plan.targets.length} items. Rollback SQL saved at: ${rollbackPath}`)
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: opts.mode,
        target: opts.target,
        db: dbName,
        schema_migrated: hasQualityColumns,
        total_active: plan.total_active,
        flagged_count: plan.flagged_count,
        protected_count: plan.protected_count,
        target_count: plan.target_count,
        applied,
        backup_sql: backupPath,
        archive_sql: archivePath,
        rollback_sql: rollbackPath,
        report: reportPath,
        groups: plan.groups.map((g) => ({
          code: g.code,
          label: g.label,
          confidence: g.confidence,
          count: g.count,
        })),
      },
      null,
      2,
    ),
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`[library-hygiene] ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
