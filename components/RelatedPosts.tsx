'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { formatDate } from '@/lib/format-date'

interface RelatedPost {
  slug: string
  title: string
  description: string | null
  category: string | null
  published_at: number
}

interface RelatedPayload {
  source: 'vectorize' | 'fts' | 'rules'
  results: RelatedPost[]
}

export function RelatedPosts({ slug }: { slug: string }) {
  const [payload, setPayload] = useState<RelatedPayload | null>(null)

  useEffect(() => {
    let active = true

    fetch(`/api/posts/${encodeURIComponent(slug)}/related?limit=3`)
      .then(async (response) => {
        if (!response.ok) return null
        return (await response.json()) as { related?: RelatedPayload }
      })
      .then((data) => {
        if (active && data?.related?.results?.length) setPayload(data.related)
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [slug])

  if (!payload?.results.length) return null

  return (
    <section
      aria-labelledby="related-posts-heading"
      className="mt-12 border-t border-[var(--editor-line)] pt-8 sm:mt-14 sm:pt-10"
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="related-posts-heading"
          className="text-xl font-semibold tracking-tight text-[var(--editor-ink)]"
        >
          继续阅读
        </h2>
        <p className="text-[0.8125rem] text-[var(--stone-gray)]">
          {payload.source === 'vectorize' ? '基于语义相关性推荐' : '基于全文与主题相关性推荐'}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {payload.results.map((item) => (
          <Link
            key={item.slug}
            href={`/${item.slug}`}
            className="group flex h-full min-h-11 min-w-0 flex-col items-start justify-start border border-[var(--editor-line)] border-t-2 border-t-[var(--editor-ink)] bg-[var(--editor-panel)] p-4 no-underline transition-colors duration-150 hover:border-[var(--editor-line-strong)] hover:border-t-[var(--atelier-vermilion)] hover:bg-[var(--editor-soft)] sm:p-5"
          >
            <div className="mb-2.5 flex w-full flex-wrap items-center justify-between gap-2 text-[0.8125rem] tabular-nums text-[var(--stone-gray)]">
              {item.category ? (
                <span className="font-medium text-[var(--atelier-vermilion)]">
                  {item.category}
                </span>
              ) : (
                <span />
              )}
              <time dateTime={new Date(item.published_at * 1000).toISOString()}>
                {formatDate(item.published_at)}
              </time>
            </div>

            <h3 className="w-full text-base font-semibold leading-snug text-[var(--editor-ink)] transition-colors duration-150 group-hover:text-[var(--atelier-vermilion)]">
              {item.title}
            </h3>

            {item.description && (
              <p className="mt-2 w-full line-clamp-3 text-sm leading-relaxed text-[var(--editor-muted)]">
                {item.description}
              </p>
            )}

            <span className="mt-auto inline-flex items-center gap-1 pt-4 text-[0.8125rem] font-medium text-[var(--stone-gray)] transition-colors duration-150 group-hover:text-[var(--atelier-vermilion)]">
              阅读全文
              <ArrowUpRight size={13} aria-hidden="true" />
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}
