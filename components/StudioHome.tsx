import Link from 'next/link'
import { ArrowDown, ArrowUpRight, Rss } from 'lucide-react'
import type { Theme } from '@/lib/appearance'
import type { SiteNavLink } from '@/lib/site'
import { DEFAULT_HOME_MODULES, type StudioContent } from '@/lib/studio-content'
import type { PostWithTags } from '@/lib/repositories/types'
import { PORTFOLIO_STATUS_LABELS, type PublicPortfolioProject } from '@/lib/portfolio'
import type { Tool } from '@/lib/repositories/tools'
import type { PromptSummary } from '@/lib/repositories/prompts'
import { selectStudioTools } from '@/lib/studio-home'
import { PUBLIC_PROFILE } from '@/lib/public-profile'
import { SiteHeader } from './SiteHeader'
import { SiteFooter } from './SiteFooter'
import { StudioLink } from './StudioSection'
import { KeepWords } from './KeepWords'
import { formatDate } from '@/lib/format-date'
import '@/styles/studio-atlas.css'

interface Props {
  content: StudioContent
  portfolio: PublicPortfolioProject[]
  posts: PostWithTags[]
  tools: Tool[]
  prompts: PromptSummary[]
  navLinks: SiteNavLink[]
  initialTheme: Theme
}

function ProjectLinks({ project }: { project: PublicPortfolioProject }) {
  if (!project.site_url && !project.repo_url) return null
  return (
    <div className="atlas-project-links">
      {project.site_url && (
        <StudioLink href={project.site_url}>
          访问站点 <ArrowUpRight size={14} aria-hidden="true" />
        </StudioLink>
      )}
      {project.repo_url && (
        <StudioLink href={project.repo_url}>
          开源仓库 <ArrowUpRight size={14} aria-hidden="true" />
        </StudioLink>
      )}
    </div>
  )
}

export function StudioHome({
  content,
  portfolio,
  posts,
  tools,
  prompts,
  navLinks,
  initialTheme,
}: Props) {
  const mods = content.homeModules ?? DEFAULT_HOME_MODULES

  // Lead Featured Essay (pluggable via mods.featuredEssay)
  const heroEssay = mods.featuredEssay ? posts[0] ?? null : null

  // Latest Writing Stream (pluggable via mods.writing, up to mods.writingLimit)
  const writingPool =
    mods.featuredEssay && posts.length > 1 ? posts.slice(1) : posts
  const writingPosts = mods.writing
    ? writingPool.slice(0, mods.writingLimit)
    : []

  // Focus Areas Side Rail (pluggable via mods.focusAreas)
  const focusCapabilities = mods.focusAreas ? content.profile.capabilities : []

  // Side Projects (pluggable via mods.projects, up to mods.projectsLimit; exclude self-referential studio entries)
  const visibleProjects = mods.projects
    ? portfolio
        .filter(
          (item) =>
            item.slug !== 'channing-studio' &&
            !/channing[\s-]*studio/i.test(item.title),
        )
        .slice(0, mods.projectsLimit)
    : []

  // Toolkit Shelf (tools & prompts independently pluggable)
  const toolSliceLimit = mods.prompts ? 2 : 4
  const promptSliceLimit = mods.tools ? 2 : 4
  const toolkitItems = [
    ...(mods.tools
      ? selectStudioTools(tools, toolSliceLimit).map((tool) => ({
          title: tool.name,
          description: tool.description,
          type: '常用工具',
          href: tool.url || '/tools',
        }))
      : []),
    ...(mods.prompts
      ? prompts.slice(0, promptSliceLimit).map((prompt) => ({
          title: prompt.title,
          description: prompt.description,
          type: '提示词',
          href: `/prompts#prompt-${prompt.id}`,
        }))
      : []),
  ].slice(0, 4)

  const showWritingRow =
    (mods.writing && writingPosts.length > 0) || focusCapabilities.length > 0
  const showProjectsRow = visibleProjects.length > 0
  const showToolkitRow = toolkitItems.length > 0

  const cleanSubtitle =
    content.profile.subtitle &&
    !/channing|studio|工作室|工作台/i.test(content.profile.subtitle)
      ? content.profile.subtitle
      : PUBLIC_PROFILE.role

  const heroReadingMinutes = heroEssay
    ? Math.max(
        1,
        Math.ceil(
          ((heroEssay.content?.length || heroEssay.description?.length || 600) as number) /
            400,
        ),
      )
    : 1

  return (
    <div className="atlas-home">
      <SiteHeader navLinks={navLinks} initialTheme={initialTheme} />

      <main id="main-content" tabIndex={-1}>
        {/* Editorial Blog Opening: Full-Width Architectural Masthead + Direct Lead Story */}
        <section className="atlas-cover" aria-labelledby="atlas-title">
          <div className="atlas-wrap">
            <div className="atlas-masthead">
              <h1 id="atlas-title" className="atlas-hero-headline">
                <KeepWords text={PUBLIC_PROFILE.headline.replace('，', '，\n')} />
              </h1>

              <div className="atlas-masthead-foot">
                <div className="atlas-masthead-copy">
                  <p className="atlas-statement">{PUBLIC_PROFILE.intro}</p>
                  <p className="atlas-provenance">
                    <span>{PUBLIC_PROFILE.experience}</span>
                    <span className="atlas-provenance-sep" aria-hidden="true">
                      ·
                    </span>
                    <span>{PUBLIC_PROFILE.publication}</span>
                  </p>
                </div>

                <div className="atlas-intro-links">
                  <Link
                    href={
                      mods.writing && writingPosts.length > 0
                        ? '#latest-writing'
                        : '/writing'
                    }
                    className="atlas-cta-primary"
                  >
                    阅读最新文章
                    {mods.writing && writingPosts.length > 0 ? (
                      <ArrowDown size={15} aria-hidden="true" />
                    ) : (
                      <ArrowUpRight size={15} aria-hidden="true" />
                    )}
                  </Link>
                  <div className="atlas-intro-sublinks">
                    <Link href="/about" className="atlas-cta-inline">
                      关于作者
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                    <a href="/feed.xml" className="atlas-cta-inline">
                      <Rss size={14} aria-hidden="true" />
                      RSS 订阅
                    </a>
                  </div>
                </div>
              </div>
            </div>

            {mods.featuredEssay &&
              (heroEssay ? (
                <article
                  className="atlas-featured"
                  aria-labelledby="atlas-featured-title"
                >
                  <div className="atlas-featured-rail">
                    <span className="atlas-featured-kicker">精选长文</span>
                    <div className="atlas-essay-meta">
                      <time
                        dateTime={new Date(
                          heroEssay.published_at * 1000,
                        ).toISOString()}
                      >
                        {formatDate(heroEssay.published_at)}
                      </time>
                      <span>{heroEssay.category || '技术手记'}</span>
                      <span>约 {heroReadingMinutes} 分钟阅读</span>
                    </div>
                  </div>

                  <div className="atlas-featured-body">
                    <h2 id="atlas-featured-title">
                      <Link
                        href={`/${heroEssay.slug}`}
                        className="atlas-featured-link"
                      >
                        {heroEssay.title}
                      </Link>
                    </h2>

                    {heroEssay.description && (
                      <p className="atlas-project-summary">
                        {heroEssay.description}
                      </p>
                    )}

                    <div className="atlas-featured-footer">
                      <Link
                        href={`/${heroEssay.slug}`}
                        className="min-h-11 atlas-essay-cta"
                      >
                        阅读全文 <ArrowUpRight size={15} aria-hidden="true" />
                      </Link>
                      {heroEssay.tags && heroEssay.tags.length > 0 && (
                        <ul className="atlas-tags" aria-label="文章标签">
                          {heroEssay.tags.slice(0, 4).map((tag) => (
                            <li key={tag}>#{tag}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </article>
              ) : (
                <div className="atlas-empty">
                  <div className="atlas-featured-rail">
                    <span className="atlas-featured-kicker">精选长文</span>
                    <span className="atlas-essay-meta">持续更新</span>
                  </div>
                  <div className="atlas-featured-body">
                    <p className="atlas-empty-copy">
                      围绕企业级 AI Agent 编排、知识工程与高可靠后端架构的实战长文正在整理发布中。
                    </p>
                    <div className="atlas-empty-actions">
                      <Link href="/writing">
                        进入文章归档 <ArrowUpRight size={15} aria-hidden="true" />
                      </Link>
                      <Link href="/about">
                        了解作者履历 <ArrowUpRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </section>

        {/* Latest Writing Stream + Optional Focus Areas Side Rail */}
        {showWritingRow && (
          <div className="atlas-reading atlas-wrap">
            {mods.writing && writingPosts.length > 0 && (
              <section className="atlas-writing" aria-labelledby="latest-writing">
                <div className="atlas-section-heading">
                  <h2 id="latest-writing">最新技术手记</h2>
                  <Link href="/writing">
                    查看全部文章 <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </div>

                <ol className="atlas-writing-list">
                  {writingPosts.map((post) => (
                    <li key={post.slug}>
                      <Link href={`/${post.slug}`}>
                        <div className="atlas-note-body">
                          <div className="atlas-writing-meta">
                            <time
                              dateTime={new Date(
                                post.published_at * 1000,
                              ).toISOString()}
                            >
                              {formatDate(post.published_at)}
                            </time>
                            <span aria-hidden="true">·</span>
                            <span className="atlas-note-category">
                              {post.category || '随笔'}
                            </span>
                          </div>
                          <h3>{post.title}</h3>
                          {post.description && <p>{post.description}</p>}
                        </div>
                        <ArrowUpRight
                          className="atlas-note-arrow"
                          size={18}
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {focusCapabilities.length > 0 && (
              <aside className="atlas-practice" aria-labelledby="atlas-practice-title">
                <div className="atlas-practice-head">
                  <h2 id="atlas-practice-title">长期深耕与记录的方向</h2>
                </div>

                <dl className="atlas-practice-list">
                  {focusCapabilities.map((capability, index) => (
                    <div key={`${capability.title}-${index}`}>
                      <dt>{capability.title}</dt>
                      <dd>{capability.description}</dd>
                    </div>
                  ))}
                </dl>

                <div className="atlas-practice-foot">
                  <Link className="atlas-underlined" href="/about">
                    作者背景与代表系统案例{' '}
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </div>
              </aside>
            )}
          </div>
        )}

        {/* Pluggable: Side Projects & Open Source */}
        {showProjectsRow && (
          <section
            className="atlas-projects-section atlas-wrap"
            aria-labelledby="selected-work"
          >
            <div className="atlas-section-heading">
              <h2 id="selected-work">开源工具与工程实践</h2>
              <Link href="/work">
                全部项目 <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </div>

            <ol
              className="atlas-project-index"
              data-count={visibleProjects.length}
              aria-labelledby="selected-work"
            >
              {visibleProjects.map((project) => (
                <li key={project.slug}>
                  <div className="atlas-project-card">
                    <div className="atlas-index-top">
                      <span className="atlas-index-slug">{project.slug}</span>
                      <span className="atlas-status" data-status={project.status}>
                        {PORTFOLIO_STATUS_LABELS[project.status]}
                      </span>
                    </div>
                    <h3>{project.title}</h3>
                    {project.summary && <p>{project.summary}</p>}
                    {project.tags.length > 0 && (
                      <ul className="atlas-mini-tags" aria-label="技术标签">
                        {project.tags.slice(0, 4).map((tag) => (
                          <li key={tag}>{tag}</li>
                        ))}
                      </ul>
                    )}
                    <ProjectLinks project={project} />
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Pluggable: Toolkit (Tools & Prompts) */}
        {showToolkitRow && (
          <section
            className="atlas-resources atlas-wrap"
            aria-labelledby="selected-resources"
          >
            <div className="atlas-section-heading">
              <h2 id="selected-resources">
                {mods.tools && mods.prompts
                  ? '常用利器与提示词'
                  : mods.tools
                    ? '常用效率利器'
                    : '实战提示词样本'}
              </h2>
              <div className="atlas-resource-links">
                {mods.tools && (
                  <Link href="/tools">
                    工具收藏 <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                )}
                {mods.prompts && (
                  <Link href="/prompts">
                    提示词库 <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>

            <ul className="atlas-resource-shelf" data-count={toolkitItems.length}>
              {toolkitItems.map((item, index) => (
                <li key={`${item.title}-${index}`}>
                  <StudioLink href={item.href} className="atlas-resource">
                    <div className="atlas-resource-top">
                      <span className="atlas-resource-kind">{item.type}</span>
                      <ArrowUpRight size={15} className="atlas-resource-arrow" aria-hidden="true" />
                    </div>
                    <h3>{item.title}</h3>
                    {item.description && <p>{item.description}</p>}
                  </StudioLink>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>

      <SiteFooter
        subtitle={cleanSubtitle}
        contactLinks={content.profile.contactLinks}
      />
    </div>
  )
}
