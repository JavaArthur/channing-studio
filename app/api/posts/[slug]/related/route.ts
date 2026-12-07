import { NextRequest, NextResponse } from 'next/server'
import { isPubliclyAccessiblePost } from '@/lib/db'
import { getPostPublicMetaBySlug } from '@/lib/repositories/posts'
import { getAppCloudflareEnv } from '@/lib/cloudflare'
import {
  cachedPublicData,
  DEFAULT_REVALIDATE_SECONDS,
  postCacheTag,
  PUBLIC_CACHE_TAGS,
} from '@/lib/public-cache'
import { getRelatedPosts, limitRelatedPosts } from '@/lib/related-content'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params
    const env = await getAppCloudflareEnv()
    if (!env?.DB) {
      return NextResponse.json({ success: true, related: { strategy: 'fts', source: 'rules', results: [] } })
    }

    const db = env.DB
    const rawLimit = Number(req.nextUrl.searchParams.get('limit') || 3)
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 6) : 3

    const post = await getPostPublicMetaBySlug(db, slug).catch(() => null)
    if (!post || !isPubliclyAccessiblePost(post) || post.password) {
      return NextResponse.json({ error: '文章不存在' }, { status: 404 })
    }

    const payload = await cachedPublicData(
      ['related-posts', slug, String(limit)],
      [PUBLIC_CACHE_TAGS.posts, postCacheTag(slug)],
      async () => {
        const related = await getRelatedPosts(db, env, post, limit)
        return {
          strategy: related.strategy,
          source: related.source,
          results: limitRelatedPosts(related.results, slug, limit).map((item) => ({
            slug: item.slug,
            title: item.title,
            description: item.description,
            category: item.category,
            published_at: item.published_at,
          })),
        }
      },
      DEFAULT_REVALIDATE_SECONDS,
    )

    return NextResponse.json(
      {
        success: true,
        related: payload,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    )
  } catch (error) {
    console.error('Related posts API error:', error)
    return NextResponse.json({ success: true, related: { strategy: 'fts', source: 'rules', results: [] } })
  }
}
