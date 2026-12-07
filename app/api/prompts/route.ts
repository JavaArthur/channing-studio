import { NextResponse, type NextRequest } from 'next/server'
import { getPrompts } from '@/lib/repositories/prompts'
import { cachedPublicData, LONG_REVALIDATE_SECONDS, PUBLIC_CACHE_TAGS } from '@/lib/public-cache'
import { getRouteEnvWithDb, jsonError } from '@/lib/server/route-helpers'

export async function GET(req: NextRequest) {
  const route = await getRouteEnvWithDb('数据库未配置')
  if (!route.ok) return route.response

  try {
    const rawLimit = Number(req.nextUrl.searchParams.get('limit') || 0)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.trunc(rawLimit), 100) : undefined
    const category = req.nextUrl.searchParams.get('category')?.trim() || undefined
    const tag = req.nextUrl.searchParams.get('tag')?.trim() || undefined
    const prompts = await cachedPublicData(
      ['api-prompts', category ?? '', tag ?? '', String(limit ?? '')],
      [PUBLIC_CACHE_TAGS.prompts],
      () => getPrompts(route.db, { category, tag, limit }),
      LONG_REVALIDATE_SECONDS,
    )
    return NextResponse.json(
      { success: true, prompts },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    )
  } catch (error) {
    console.error('Public prompts fetch error:', error)
    return jsonError('获取提示词失败', 500)
  }
}
