import {
  cachedPublicData,
  LONG_REVALIDATE_SECONDS,
  postCacheTag,
  PUBLIC_CACHE_TAGS,
} from '@/lib/public-cache'
import { getPostBySlug } from '@/lib/repositories/posts'
import type { Database } from '@/lib/repositories/schema'
import type { PostWithTags } from '@/lib/repositories/types'

type CachedPublicPostLookup =
  | { status: 'missing' }
  | { status: 'protected' }
  | { status: 'public'; post: PostWithTags }

/**
 * Cached public post lookup for non-password posts.
 * Kept separate from lib/repositories/posts.ts so worker.ts (Cloudflare Queue entrypoint)
 * never bundles next/cache outside the Next.js server runtime.
 * Password-protected posts NEVER enter shared cache: only a content-free sentinel is stored,
 * and protected reads always bypass cache and query D1 directly.
 */
export async function getCachedPublicPostBySlug(
  db: Database,
  slug: string,
): Promise<PostWithTags | null> {
  const cached = await cachedPublicData<CachedPublicPostLookup>(
    ['post', slug],
    [PUBLIC_CACHE_TAGS.posts, postCacheTag(slug)],
    async () => {
      const post = await getPostBySlug(db, slug)
      if (!post) return { status: 'missing' }
      if (post.password) return { status: 'protected' }
      return { status: 'public', post }
    },
    LONG_REVALIDATE_SECONDS,
  )

  if (cached.status === 'missing') return null
  if (cached.status === 'protected') {
    return getPostBySlug(db, slug)
  }
  return cached.post
}
