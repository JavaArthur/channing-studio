import Link from 'next/link'

interface PaginationProps {
  currentPage: number
  totalPages: number
  basePath: string
}

export function Pagination({ currentPage, totalPages, basePath }: PaginationProps) {
  if (totalPages <= 1) return null

  const pages: (number | '...')[] = []
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || Math.abs(i - currentPage) <= 1) {
      pages.push(i)
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...')
    }
  }

  const href = (page: number) =>
    page === 1 ? basePath : `${basePath}${basePath.includes('?') ? '&' : '?'}page=${page}`

  return (
    <nav
      className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 mt-12 tabular-nums"
      aria-label="分页导航"
    >
      {currentPage > 1 && (
        <Link
          href={href(currentPage - 1)}
          className="min-h-11 min-w-11 inline-flex items-center px-3 py-2 text-sm rounded-[var(--radius-xs)] text-[var(--editor-muted)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors duration-150"
        >
          ← <span className="hidden sm:inline ml-1">上一页</span>
        </Link>
      )}

      {pages.map((p, i) =>
        p === '...' ? (
          <span key={`dot-${i}`} className="px-2 text-[var(--stone-gray)]" aria-hidden="true">
            …
          </span>
        ) : (
          <Link
            key={p}
            href={href(p)}
            aria-current={p === currentPage ? 'page' : undefined}
            className={`min-h-11 min-w-11 inline-flex items-center justify-center px-3 py-2 text-sm rounded-[var(--radius-xs)] transition-colors duration-150 ${
              p === currentPage
                ? 'bg-[var(--editor-ink)] text-[var(--editor-panel)] font-semibold'
                : 'text-[var(--editor-muted)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)]'
            }`}
          >
            {p}
          </Link>
        ),
      )}

      {currentPage < totalPages && (
        <Link
          href={href(currentPage + 1)}
          className="min-h-11 min-w-11 inline-flex items-center px-3 py-2 text-sm rounded-[var(--radius-xs)] text-[var(--editor-muted)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors duration-150"
        >
          <span className="hidden sm:inline mr-1">下一页</span> →
        </Link>
      )}
    </nav>
  )
}
