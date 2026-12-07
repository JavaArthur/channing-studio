import {
  DEFAULT_GENERATORS,
  LEGACY_PROMPT_VARIANTS,
} from '@/lib/ai-post-generator/constants'
import type { AiPostGeneratorRow, AiPostGeneratorTarget } from '@/lib/ai-post-generator/types'
import {
  clampMaxTokens,
  clampTemperature,
  ensureAiConfigInfrastructure,
  ensureDefaultProfileId,
  resolveAiConfigSecret,
} from '@/lib/ai-provider-profiles'
import {
  ensureAiImageConfigInfrastructure,
  ensureDefaultImageProfileId,
} from '@/lib/ai-image-config'
import {
  normalizeAiImageAspectRatio,
  normalizeAiImageResolution,
} from '@/lib/ai-image-options'

function normalizeGeneratorRow(row: AiPostGeneratorRow): AiPostGeneratorRow {
  return {
    ...row,
    provider_mode: row.provider_mode === 'profile' ? 'profile' : 'workers_ai',
    workers_model: (row.workers_model || '').trim(),
    temperature: clampTemperature(Number(row.temperature)),
    max_tokens: clampMaxTokens(Number(row.max_tokens)),
    aspect_ratio: normalizeAiImageAspectRatio(row.aspect_ratio),
    resolution: normalizeAiImageResolution(row.resolution),
  }
}

async function ensureAiPostGeneratorsTable(db: D1Database) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS ai_post_generators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_key TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      prompt TEXT NOT NULL,
      provider_mode TEXT NOT NULL DEFAULT 'workers_ai',
      text_profile_id INTEGER,
      image_profile_id INTEGER,
      workers_model TEXT NOT NULL DEFAULT '',
      temperature REAL NOT NULL DEFAULT 0.7,
      max_tokens INTEGER NOT NULL DEFAULT 2000,
      aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      resolution TEXT NOT NULL DEFAULT '2k',
      is_enabled INTEGER NOT NULL DEFAULT 1,
      is_builtin INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    )
  `).run()

  const tableInfo = await db.prepare('PRAGMA table_info(ai_post_generators)').all<{ name: string }>()
  const columns = new Set((tableInfo.results || []).map((item) => item.name))

  if (!columns.has('provider_mode')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN provider_mode TEXT NOT NULL DEFAULT 'workers_ai'").run()
  }
  if (!columns.has('text_profile_id')) {
    await db.prepare('ALTER TABLE ai_post_generators ADD COLUMN text_profile_id INTEGER').run()
  }
  if (!columns.has('image_profile_id')) {
    await db.prepare('ALTER TABLE ai_post_generators ADD COLUMN image_profile_id INTEGER').run()
  }
  if (!columns.has('workers_model')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN workers_model TEXT NOT NULL DEFAULT ''").run()
  }
  if (!columns.has('temperature')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN temperature REAL NOT NULL DEFAULT 0.7").run()
  }
  if (!columns.has('max_tokens')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN max_tokens INTEGER NOT NULL DEFAULT 2000").run()
  }
  if (!columns.has('aspect_ratio')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN aspect_ratio TEXT NOT NULL DEFAULT '16:9'").run()
  }
  if (!columns.has('resolution')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN resolution TEXT NOT NULL DEFAULT '2k'").run()
  }
  if (!columns.has('is_enabled')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1").run()
  }
  if (!columns.has('is_builtin')) {
    await db.prepare("ALTER TABLE ai_post_generators ADD COLUMN is_builtin INTEGER NOT NULL DEFAULT 1").run()
  }

  for (const seed of DEFAULT_GENERATORS) {
    const existing = await db.prepare(`
      SELECT id, prompt, is_builtin
      FROM ai_post_generators
      WHERE target_key = ?
      LIMIT 1
    `).bind(seed.target_key).first<{ id: number; prompt: string; is_builtin: number }>()

    if (existing?.id) {
      const shouldSyncBuiltinPrompt = existing.is_builtin === 1 && (
        !existing.prompt?.trim()
        || (LEGACY_PROMPT_VARIANTS[seed.target_key] || []).includes(existing.prompt)
      )

      await db.prepare(`
        UPDATE ai_post_generators
        SET label = COALESCE(NULLIF(label, ''), ?),
            description = COALESCE(NULLIF(description, ''), ?),
            prompt = ?,
            workers_model = COALESCE(NULLIF(workers_model, ''), ?),
            provider_mode = COALESCE(NULLIF(provider_mode, ''), ?),
            aspect_ratio = COALESCE(NULLIF(aspect_ratio, ''), ?),
            resolution = COALESCE(NULLIF(resolution, ''), ?),
            temperature = CASE WHEN temperature IS NULL OR temperature <= 0 THEN ? ELSE temperature END,
            max_tokens = CASE WHEN max_tokens IS NULL OR max_tokens <= 0 THEN ? ELSE max_tokens END,
            is_enabled = COALESCE(is_enabled, 1),
            is_builtin = COALESCE(is_builtin, 1),
            updated_at = strftime('%s', 'now')
        WHERE id = ?
      `).bind(
        seed.label,
        seed.description,
        shouldSyncBuiltinPrompt ? seed.prompt : existing.prompt,
        seed.workers_model,
        seed.provider_mode,
        seed.aspect_ratio,
        seed.resolution,
        seed.temperature,
        seed.max_tokens,
        existing.id,
      ).run()
      continue
    }

    await db.prepare(`
      INSERT INTO ai_post_generators (
        target_key, label, description, prompt, provider_mode,
        text_profile_id, image_profile_id, workers_model, temperature, max_tokens,
        aspect_ratio, resolution, is_enabled, is_builtin, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'), strftime('%s', 'now'))
    `).bind(
      seed.target_key,
      seed.label,
      seed.description,
      seed.prompt,
      seed.provider_mode,
      seed.text_profile_id,
      seed.image_profile_id,
      seed.workers_model,
      seed.temperature,
      seed.max_tokens,
      seed.aspect_ratio,
      seed.resolution,
      seed.is_enabled,
      seed.is_builtin,
    ).run()
  }
}

const ensuredAiGeneratorDbs = new WeakSet<D1Database>()
const ensuringAiGeneratorDbs = new WeakMap<D1Database, Promise<void>>()

function rowNeedsSync(
  existing: Pick<
    AiPostGeneratorRow,
    'target_key' | 'label' | 'description' | 'prompt' | 'provider_mode' | 'workers_model' | 'temperature' | 'max_tokens' | 'aspect_ratio' | 'resolution' | 'is_enabled' | 'is_builtin'
  >,
  seed: (typeof DEFAULT_GENERATORS)[number],
): { needsUpdate: boolean; nextPrompt: string } {
  const shouldSyncBuiltinPrompt = existing.is_builtin === 1 && (
    !existing.prompt?.trim()
    || (LEGACY_PROMPT_VARIANTS[seed.target_key] || []).includes(existing.prompt)
  )
  const needsUpdate = Boolean(
    shouldSyncBuiltinPrompt
    || !existing.label?.trim()
    || !existing.description?.trim()
    || !existing.workers_model?.trim()
    || !existing.provider_mode?.trim()
    || !existing.aspect_ratio?.trim()
    || !existing.resolution?.trim()
    || existing.temperature == null
    || existing.temperature <= 0
    || existing.max_tokens == null
    || existing.max_tokens <= 0
    || existing.is_enabled == null
    || existing.is_builtin == null,
  )
  return {
    needsUpdate,
    nextPrompt: shouldSyncBuiltinPrompt ? seed.prompt : existing.prompt,
  }
}

async function syncBuiltinGenerators(
  db: D1Database,
  existingRows: AiPostGeneratorRow[],
): Promise<void> {
  const byKey = new Map(existingRows.map((row) => [row.target_key, row]))
  const statements: D1PreparedStatement[] = []

  for (const seed of DEFAULT_GENERATORS) {
    const existing = byKey.get(seed.target_key)
    if (existing?.id) {
      const { needsUpdate, nextPrompt } = rowNeedsSync(existing, seed)
      if (!needsUpdate) continue

      statements.push(
        db.prepare(`
          UPDATE ai_post_generators
          SET label = COALESCE(NULLIF(label, ''), ?),
              description = COALESCE(NULLIF(description, ''), ?),
              prompt = ?,
              workers_model = COALESCE(NULLIF(workers_model, ''), ?),
              provider_mode = COALESCE(NULLIF(provider_mode, ''), ?),
              aspect_ratio = COALESCE(NULLIF(aspect_ratio, ''), ?),
              resolution = COALESCE(NULLIF(resolution, ''), ?),
              temperature = CASE WHEN temperature IS NULL OR temperature <= 0 THEN ? ELSE temperature END,
              max_tokens = CASE WHEN max_tokens IS NULL OR max_tokens <= 0 THEN ? ELSE max_tokens END,
              is_enabled = COALESCE(is_enabled, 1),
              is_builtin = COALESCE(is_builtin, 1),
              updated_at = strftime('%s', 'now')
          WHERE id = ?
        `).bind(
          seed.label,
          seed.description,
          nextPrompt,
          seed.workers_model,
          seed.provider_mode,
          seed.aspect_ratio,
          seed.resolution,
          seed.temperature,
          seed.max_tokens,
          existing.id,
        ),
      )
      continue
    }

    statements.push(
      db.prepare(`
        INSERT OR IGNORE INTO ai_post_generators (
          target_key, label, description, prompt, provider_mode,
          text_profile_id, image_profile_id, workers_model, temperature, max_tokens,
          aspect_ratio, resolution, is_enabled, is_builtin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'), strftime('%s', 'now'))
      `).bind(
        seed.target_key,
        seed.label,
        seed.description,
        seed.prompt,
        seed.provider_mode,
        seed.text_profile_id,
        seed.image_profile_id,
        seed.workers_model,
        seed.temperature,
        seed.max_tokens,
        seed.aspect_ratio,
        seed.resolution,
        seed.is_enabled,
        seed.is_builtin,
      ),
    )
  }

  if (statements.length > 0) {
    await db.batch(statements)
  }
}

export async function ensureAiPostGeneratorInfrastructure(
  db: D1Database,
  env?: Partial<CloudflareEnv> | null,
) {
  if (ensuredAiGeneratorDbs.has(db)) return

  const inFlight = ensuringAiGeneratorDbs.get(db)
  if (inFlight) return inFlight

  const task = (async () => {
    const secret = resolveAiConfigSecret(env as unknown as Record<string, unknown> | undefined)
    await Promise.all([
      ensureAiConfigInfrastructure(db, secret),
      ensureAiImageConfigInfrastructure(db),
    ])

    try {
      const [genResult, textDefaultResult, imageDefaultResult] = (await db.batch([
        db.prepare(`
          SELECT id, target_key, label, description, prompt, provider_mode,
                 text_profile_id, image_profile_id, workers_model, temperature,
                 max_tokens, aspect_ratio, resolution, is_enabled, is_builtin
          FROM ai_post_generators
        `),
        db.prepare('SELECT id FROM ai_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1'),
        db.prepare('SELECT id FROM ai_image_provider_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1'),
      ])) as Array<{ results?: unknown[] }>

      const rows = (genResult.results || []) as unknown as AiPostGeneratorRow[]
      const defaultTextProfileId = ((textDefaultResult.results || [])[0] as { id?: number } | undefined)?.id ?? null
      const defaultImageProfileId = ((imageDefaultResult.results || [])[0] as { id?: number } | undefined)?.id ?? null

      await syncBuiltinGenerators(db, rows)

      const needsTextBind = Boolean(defaultTextProfileId) && (
        rows.length < DEFAULT_GENERATORS.length
        || rows.some((row) => ['summary', 'tags', 'slug'].includes(row.target_key) && row.text_profile_id == null)
      )
      const needsImageBind = Boolean(defaultImageProfileId) && (
        rows.length < DEFAULT_GENERATORS.length
        || rows.some((row) => row.target_key === 'cover' && row.image_profile_id == null)
      )

      const bindStatements: D1PreparedStatement[] = []
      if (needsTextBind && defaultTextProfileId) {
        bindStatements.push(
          db.prepare(`
            UPDATE ai_post_generators
            SET text_profile_id = ?
            WHERE target_key IN ('summary', 'tags', 'slug') AND text_profile_id IS NULL
          `).bind(defaultTextProfileId),
        )
      }
      if (needsImageBind && defaultImageProfileId) {
        bindStatements.push(
          db.prepare(`
            UPDATE ai_post_generators
            SET image_profile_id = ?
            WHERE target_key = 'cover' AND image_profile_id IS NULL
          `).bind(defaultImageProfileId),
        )
      }
      if (bindStatements.length > 0) {
        await db.batch(bindStatements)
      }

      ensuredAiGeneratorDbs.add(db)
      return
    } catch {
      // Missing table or column on an unmigrated database: fall back to one-time full setup.
    }

    await ensureAiPostGeneratorsTable(db)

    const [defaultTextProfileId, defaultImageProfileId] = await Promise.all([
      ensureDefaultProfileId(db),
      ensureDefaultImageProfileId(db),
    ])

    const bindStatements: D1PreparedStatement[] = []
    if (defaultTextProfileId) {
      bindStatements.push(
        db.prepare(`
          UPDATE ai_post_generators
          SET text_profile_id = ?
          WHERE target_key IN ('summary', 'tags', 'slug') AND text_profile_id IS NULL
        `).bind(defaultTextProfileId),
      )
    }

    if (defaultImageProfileId) {
      bindStatements.push(
        db.prepare(`
          UPDATE ai_post_generators
          SET image_profile_id = ?
          WHERE target_key = 'cover' AND image_profile_id IS NULL
        `).bind(defaultImageProfileId),
      )
    }

    if (bindStatements.length > 0) {
      await db.batch(bindStatements)
    }

    ensuredAiGeneratorDbs.add(db)
  })().finally(() => {
    ensuringAiGeneratorDbs.delete(db)
  })

  ensuringAiGeneratorDbs.set(db, task)
  return task
}

export async function listAiPostGenerators(
  db: D1Database,
  env?: Partial<CloudflareEnv> | null,
) {
  await ensureAiPostGeneratorInfrastructure(db, env)

  const { results } = await db.prepare(`
    SELECT *
    FROM ai_post_generators
    ORDER BY CASE target_key
      WHEN 'summary' THEN 1
      WHEN 'tags' THEN 2
      WHEN 'slug' THEN 3
      WHEN 'cover' THEN 4
      ELSE 99
    END ASC
  `).all<AiPostGeneratorRow>()

  return (results || []).map(normalizeGeneratorRow)
}

export async function getAiPostGeneratorByTarget(
  db: D1Database,
  target: AiPostGeneratorTarget,
  env?: Partial<CloudflareEnv> | null,
) {
  await ensureAiPostGeneratorInfrastructure(db, env)
  const row = await db.prepare(`
    SELECT *
    FROM ai_post_generators
    WHERE target_key = ?
    LIMIT 1
  `).bind(target).first<AiPostGeneratorRow>()

  return row ? normalizeGeneratorRow(row) : null
}
