import { mapPostWithTags } from '@/lib/db'
import { type Tool, type ToolRow } from '@/lib/repositories/tools'
import { type PromptSummary } from '@/lib/repositories/prompts'
import { publicResourceColumns } from '@/lib/repositories/publications'
import { getAppCloudflareEnv } from '@/lib/cloudflare'
import { parsePublicPortfolioPayload, type PublicPortfolioProject } from '@/lib/portfolio'
import { getFeaturedPosts } from '@/lib/repositories/posts'
import {
  DEFAULT_STUDIO_CONTENT,
  parseStudioSettings,
  STUDIO_SETTING_KEYS,
  type StudioSettingValues,
} from '@/lib/studio-content'
import { selectFeaturedPosts } from '@/lib/studio-home'
import { type Theme } from '@/lib/appearance'
import { parseSiteNavLinks, type SiteNavLink } from '@/lib/site'
import { cachedPublicData, PUBLIC_CACHE_TAGS } from '@/lib/public-cache'
import { StudioHome } from '@/components/StudioHome'
import { getSiteUrl } from '@/lib/site-config'
import { PUBLIC_PROFILE } from '@/lib/public-profile'
import type { Post, PostWithTags } from '@/lib/repositories/types'

const BASE_URL = getSiteUrl()

export const dynamic = 'force-dynamic'
export const dynamicParams = true

export const metadata = {
  title: { absolute: '晨启AI · AI 工程与技术博客' },
  description:
    '从 Java 后端到 AI Agent，记录企业级 AI 落地、架构取舍与实战复盘的个人技术博客。',
  alternates: { canonical: BASE_URL },
}

export default async function Home() {
  let content = DEFAULT_STUDIO_CONTENT
  let portfolio: PublicPortfolioProject[] = []
  let posts: PostWithTags[] = []
  let navLinks: SiteNavLink[] = []
  let tools: Tool[] = []
  let prompts: PromptSummary[] = []
  let defaultTheme: Theme = 'light'

  try {
    const env = await getAppCloudflareEnv()
    if (env?.DB) {
      const db = env.DB
      const homeData = await cachedPublicData(
        ['home'],
        [
          PUBLIC_CACHE_TAGS.studio,
          PUBLIC_CACHE_TAGS.nav,
          PUBLIC_CACHE_TAGS.posts,
          PUBLIC_CACHE_TAGS.portfolio,
          PUBLIC_CACHE_TAGS.tools,
          PUBLIC_CACHE_TAGS.prompts,
        ],
        async () => {
          const settingKeys = [...STUDIO_SETTING_KEYS, 'studio_revision', 'nav_links']
          const [settingsRes, portfolioRes, recentPostsRes, toolsRes, promptsRes] = (await db.batch([
            db
              .prepare(
                `SELECT key, value FROM site_settings WHERE key IN (${settingKeys.map(() => '?').join(',')})`,
              )
              .bind(...settingKeys),
            db.prepare(
              `SELECT id, published_payload FROM portfolio_projects
               WHERE published_payload IS NOT NULL AND status != 'archived'
               ORDER BY is_pinned DESC, sort_order, updated_at DESC, id`,
            ),
            db.prepare(
              `SELECT id, slug, title, description, category, tags, status, password, is_pinned, is_hidden, cover_image, kind, source_url, published_at, view_count, deleted_at
               FROM posts
               WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0 AND (kind = 'post' OR kind IS NULL)
               ORDER BY is_pinned DESC, published_at DESC
               LIMIT 25`,
            ),
            db.prepare(
              `SELECT ${publicResourceColumns('tools')} FROM tools
               WHERE is_hidden = 0 AND published_payload IS NOT NULL
               ORDER BY is_pinned DESC, sort_order ASC, created_at DESC
               LIMIT 4`,
            ),
            db.prepare(
              `SELECT id,
                 json_extract(published_payload, '$.title') AS title,
                 json_extract(published_payload, '$.description') AS description
               FROM prompts
               WHERE is_hidden = 0 AND published_payload IS NOT NULL
               ORDER BY json_extract(published_payload, '$.is_pinned') DESC,
                 json_extract(published_payload, '$.sort_order') ASC, updated_at DESC
               LIMIT 4`,
            ),
          ])) as Array<{ results?: unknown[] }>

          const settingValues = Object.fromEntries(
            ((settingsRes.results || []) as Array<{ key: string; value: string }>).map((row) => [
              row.key,
              row.value,
            ]),
          )
          const studioContent = parseStudioSettings(settingValues as StudioSettingValues)
          const parsedNavLinks = parseSiteNavLinks(settingValues.nav_links)
          const portfolioRows = (
            (portfolioRes.results || []) as Array<{ id: number; published_payload: string | null }>
          ).flatMap((row) => {
            const project = parsePublicPortfolioPayload(row.published_payload)
            return project ? [project] : []
          })
          const recentPosts = ((recentPostsRes.results || []) as unknown as Post[]).map(mapPostWithTags)
          const toolRows: Tool[] = ((toolsRes.results || []) as unknown as ToolRow[]).map((row) => {
            let parsedTags: string[] = []
            try {
              const raw = row.tags ? JSON.parse(row.tags) : []
              if (Array.isArray(raw)) {
                parsedTags = raw.filter((tag): tag is string => typeof tag === 'string')
              }
            } catch {}
            return { ...row, tags: parsedTags }
          })
          const promptRows = (promptsRes.results || []) as unknown as PromptSummary[]

          const mods = studioContent.homeModules
          const needPosts = mods.featuredEssay || mods.writing
          const recentSlugSet = new Set(recentPosts.map((post) => post.slug))
          const missingFeaturedSlugs = needPosts
            ? [...new Set(studioContent.featuredPostSlugs)]
                .slice(0, 10)
                .filter((slug) => !recentSlugSet.has(slug))
            : []
          const featured = missingFeaturedSlugs.length
            ? await getFeaturedPosts(db, missingFeaturedSlugs)
            : []
          const postSelectionLimit = Math.max(mods.writingLimit + 1, 6)

          return {
            content: studioContent,
            navLinks: parsedNavLinks,
            defaultTheme: 'light' as Theme,
            portfolio: mods.projects
              ? portfolioRows
                  .filter(
                    (item) =>
                      item.slug !== 'channing-studio' &&
                      !/channing[\s-]*studio/i.test(item.title),
                  )
                  .slice(0, mods.projectsLimit)
              : [],
            posts: needPosts
              ? selectFeaturedPosts(
                  [...featured, ...recentPosts],
                  studioContent.featuredPostSlugs,
                  postSelectionLimit,
                )
              : [],
            tools: mods.tools ? toolRows : [],
            prompts: mods.prompts ? promptRows : [],
          }
        },
      )

      content = homeData.content
      portfolio = homeData.portfolio
      posts = homeData.posts
      tools = homeData.tools
      prompts = homeData.prompts
      navLinks = homeData.navLinks
      defaultTheme = homeData.defaultTheme
    }
  } catch (error) {
    console.error('Blog homepage: failed to fetch content', error)
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: PUBLIC_PROFILE.brand,
            url: BASE_URL,
            description: metadata.description,
            potentialAction: {
              '@type': 'SearchAction',
              target: {
                '@type': 'EntryPoint',
                urlTemplate: `${BASE_URL}/search?q={search_term_string}`,
              },
              'query-input': 'required name=search_term_string',
            },
          }),
        }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Blog',
            name: PUBLIC_PROFILE.brand,
            url: BASE_URL,
            author: {
              '@type': 'Person',
              name: PUBLIC_PROFILE.alias,
              sameAs: content.profile.contactLinks
                .filter((link) => link.url.startsWith('http'))
                .map((link) => link.url),
            },
          }),
        }}
      />
      <StudioHome
        content={content}
        portfolio={portfolio}
        posts={posts}
        tools={tools}
        prompts={prompts}
        navLinks={navLinks}
        initialTheme={defaultTheme}
      />
    </>
  )
}
