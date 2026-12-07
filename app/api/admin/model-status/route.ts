import { NextRequest } from 'next/server'
import { COOKIE_NAME, isAdminAuthenticated } from '@/lib/admin-auth'
import { getRouteEnvWithDb, jsonError, jsonOk } from '@/lib/server/route-helpers'
import {
  decryptApiKey,
  ensureAiConfigInfrastructure,
  resolveAiConfigSecret,
} from '@/lib/ai-provider-profiles'
import { ensureAiImageConfigInfrastructure } from '@/lib/ai-image-config'
import { getPostGeneratorAvailability } from '@/lib/ai-post-generators'

interface ProfileStatusRow {
  id: number
  base_url: string
  model: string
  api_key_encrypted: string
  is_default: number
}

export async function GET(req: NextRequest) {
  if (!(await isAdminAuthenticated(req.cookies.get(COOKIE_NAME)?.value)))
    return jsonError('Unauthorized', 401)
  const route = await getRouteEnvWithDb()
  if (!route.ok) return route.response
  const kind = req.nextUrl.searchParams.get('kind')
  if (kind === 'generators') return jsonOk(await getPostGeneratorAvailability(route.db, route.env))
  if (kind !== 'text' && kind !== 'image') return jsonError('Invalid kind', 400)

  const positiveIds = [
    ...new Set(
      (req.nextUrl.searchParams.get('ids') || '')
        .split(',')
        .map(Number)
        .filter((n) => Number.isSafeInteger(n) && n > 0),
    ),
  ].slice(0, 99)
  const ids = [0, ...positiveIds]

  let secret = ''
  try {
    secret = resolveAiConfigSecret(route.env as unknown as Record<string, unknown>)
  } catch {
    const values: Record<string, boolean> = {}
    for (const id of ids) values[id] = false
    return jsonOk(values)
  }

  const table = kind === 'image' ? 'ai_image_provider_profiles' : 'ai_provider_profiles'
  if (kind === 'image') {
    await ensureAiImageConfigInfrastructure(route.db)
  } else {
    await ensureAiConfigInfrastructure(route.db, secret)
  }

  const query = positiveIds.length > 0
    ? route.db
        .prepare(
          `SELECT id, base_url, model, api_key_encrypted, is_default
           FROM ${table}
           WHERE id IN (${positiveIds.map(() => '?').join(',')})
              OR id = (SELECT id FROM ${table} ORDER BY is_default DESC, id ASC LIMIT 1)
           ORDER BY is_default DESC, id ASC`,
        )
        .bind(...positiveIds)
    : route.db.prepare(
        `SELECT id, base_url, model, api_key_encrypted, is_default
         FROM ${table}
         ORDER BY is_default DESC, id ASC
         LIMIT 1`,
      )

  const { results } = await query.all<ProfileStatusRow>()
  const rows = results || []

  const availabilityByRowId = new Map<number, boolean>()
  await Promise.all(
    rows.map(async (row) => {
      if (!row.base_url || !row.model || !row.api_key_encrypted) {
        availabilityByRowId.set(row.id, false)
        return
      }
      try {
        const key = await decryptApiKey(row.api_key_encrypted, secret)
        availabilityByRowId.set(row.id, Boolean(key))
      } catch {
        availabilityByRowId.set(row.id, false)
      }
    }),
  )

  const defaultRow = rows[0] ?? null
  const values: Record<string, boolean> = {
    0: defaultRow ? Boolean(availabilityByRowId.get(defaultRow.id)) : false,
  }
  for (const id of positiveIds) {
    values[id] = Boolean(availabilityByRowId.get(id))
  }
  return jsonOk(values)
}
