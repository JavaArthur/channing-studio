import { renderPostMarkdownToHtml } from '@/lib/post-render'
import { mapPostWithTags, type Post } from '@/lib/db'
import { getAppCloudflareEnv } from '@/lib/cloudflare'
import { isAdminAuthenticated, COOKIE_NAME } from '@/lib/admin-auth'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { NovelEditorClient } from '@/components/NovelEditorClient'

export default async function EditorPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; slug?: string; new?: string }>
}) {
  // 鉴权：只有登录的管理员才能访问编辑器
  const cookieStore = await cookies()
  const cookieValue = cookieStore.get(COOKIE_NAME)?.value
  const isAuthenticated = await isAdminAuthenticated(cookieValue)

  if (!isAuthenticated) {
    const params = await searchParams
    const editSlug = params.edit ?? params.slug
    const editParam = editSlug ? `?edit=${editSlug}` : params.new === '1' ? '?new=1' : ''
    redirect(`/admin/login?redirect_to=${encodeURIComponent(`/editor${editParam}`)}`)
  }

  const params = await searchParams
  const edit = params.edit ?? params.slug
  const isNew = params.new === '1'

  let initialData:
    | {
        revision?: number
        draft_revision?: number
        next_slug?: string
        slug: string
        title: string
        html: string
        category?: string
        status?: 'draft' | 'published' | 'deleted'
        password?: string | null
        is_hidden?: number
        tags?: string[]
        description?: string | null
        cover_image?: string | null
      }
    | undefined

  if (edit) {
    const env = await getAppCloudflareEnv().catch(() => ({ DB: undefined }))
    if (env?.DB) {
      const [postRes, workingRes] = (await env.DB
        .batch([
          env.DB.prepare('SELECT * FROM posts WHERE slug = ?').bind(edit),
          env.DB
            .prepare(
              'SELECT post_id, payload, revision, base_revision, updated_at FROM post_working_copies WHERE post_id = (SELECT id FROM posts WHERE slug = ? LIMIT 1)',
            )
            .bind(edit),
        ])
        .catch(() => [null, null])) as Array<{ results?: unknown[] } | null>

      const rawPost = (postRes?.results?.[0] ?? null) as Post | null
      const post = rawPost ? mapPostWithTags(rawPost) : null
      if (post) {
        const working = (workingRes?.results?.[0] ?? null) as {
          payload?: string
          revision?: number
          base_revision?: number
        } | null
        let draft: Record<string, unknown> = {}
        if (working?.payload) {
          try {
            draft = JSON.parse(working.payload) as Record<string, unknown>
          } catch {}
        }
        initialData = {
          revision: working?.base_revision ?? post.revision ?? 0,
          draft_revision: working?.revision ?? 0,
          title: post.title,
          html: post.html || (await renderPostMarkdownToHtml(post.content)),
          category: post.category || undefined,
          status: post.status,
          password: post.password,
          is_hidden: post.is_hidden,
          tags: post.tags,
          description: post.description,
          cover_image: post.cover_image,
          ...draft,
          slug: post.slug,
          next_slug: typeof draft.new_slug === 'string' ? draft.new_slug : undefined,
        }
      }
    }
  }

  return <NovelEditorClient initialData={initialData} skipDraftRestore={isNew} />
}
