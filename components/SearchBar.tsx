'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Search, X } from 'lucide-react'
import { Tooltip } from '@/components/Tooltip'
import { attachDialogLightDismiss } from '@/lib/dialog-light-dismiss'

interface SearchResult {
  slug: string
  title: string
  description: string | null
  category: string | null
  published_at: number
  password: boolean
}

export function SearchBar() {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const router = useRouter()

  useEffect(() => {
    const handleGlobalShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setIsOpen((prev) => !prev)
      }
    }
    document.addEventListener('keydown', handleGlobalShortcut)
    return () => document.removeEventListener('keydown', handleGlobalShortcut)
  }, [])

  useEffect(() => {
    if (!isOpen) {
      setQuery('')
      setResults([])
      setSelectedIndex(0)
      return
    }

    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
    }
    inputRef.current?.focus()

    const handleNativeClose = () => {
      setIsOpen(false)
      triggerRef.current?.focus()
    }

    dialog.addEventListener('close', handleNativeClose)
    const detachLightDismiss = attachDialogLightDismiss(dialog)

    return () => {
      dialog.removeEventListener('close', handleNativeClose)
      detachLightDismiss()
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [isOpen])

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResults([])
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        })
        const data = (await res.json()) as { results?: SearchResult[] }
        setResults(data.results || [])
        setSelectedIndex(0)
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setResults([])
        }
      } finally {
        setLoading(false)
      }
    }, 260)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  const closeSearch = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.close()
    } else {
      setIsOpen(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (results.length > 0 && results[selectedIndex]) {
      router.push(`/${results[selectedIndex].slug}`)
      closeSearch()
    } else if (query.trim()) {
      router.push(`/search?q=${encodeURIComponent(query.trim())}`)
      closeSearch()
    }
  }

  const handleKeyNav = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex((i) => Math.max(i - 1, 0))
    }
  }

  const formatDate = (ts: number) => {
    const date = new Date(ts * 1000)
    const now = new Date()
    const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays === 0) return '今天'
    if (diffDays === 1) return '昨天'
    if (diffDays < 7) return `${diffDays} 天前`
    return date.toLocaleDateString('zh-CN', {
      month: 'short',
      day: 'numeric',
      timeZone: 'Asia/Shanghai',
    })
  }

  return (
    <>
      <Tooltip label="搜索 (⌘K)">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setIsOpen(true)}
          className="min-h-11 min-w-11 p-2 text-[var(--editor-muted)] hover:text-[var(--editor-ink)] transition-colors"
          aria-label="搜索"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
        >
          <Search className="w-[18px] h-[18px]" aria-hidden="true" />
        </button>
      </Tooltip>

      {isOpen && (
        <dialog
          ref={dialogRef}
          aria-label="搜索文章"
          className="studio-dialog studio-dialog-search"
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          <div className="studio-search-panel bg-[var(--editor-panel)] rounded-[var(--radius-sm)] shadow-elevated border border-[var(--editor-line-strong)] overflow-hidden">
            {/* 输入区 */}
            <form onSubmit={handleSubmit} onKeyDown={handleKeyNav} role="search">
              <div className="flex items-center gap-3 px-4 py-3 sm:px-5 sm:py-3.5">
                <Search
                  className="w-[18px] h-[18px] text-[var(--atelier-vermilion)] flex-shrink-0"
                  aria-hidden="true"
                />
                <input
                  ref={inputRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索文章..."
                  aria-label="搜索文章关键词"
                  className="studio-search-input min-h-11 min-w-0 flex-1 text-base bg-transparent outline-none placeholder:text-[var(--stone-gray)] text-[var(--editor-ink)]"
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                />
                {loading ? (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-label="正在搜索"
                    role="status"
                    className="animate-spin text-[var(--atelier-vermilion)] flex-shrink-0"
                  >
                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                  </svg>
                ) : (
                  <button
                    type="button"
                    onClick={closeSearch}
                    aria-label="关闭搜索"
                    className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--stone-gray)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </form>

            {/* 分割线 */}
            {(results.length > 0 || (query.trim() && !loading)) && (
              <div className="border-t border-[var(--editor-line)]" />
            )}

            {/* 搜索结果 */}
            {results.length > 0 && (
              <div
                className="max-h-[54dvh] overflow-y-auto py-2"
                role="region"
                aria-label="搜索结果"
              >
                {results.map((result, index) => (
                  <Link
                    key={result.slug}
                    href={`/${result.slug}`}
                    onClick={closeSearch}
                    className={`min-h-11 block mx-2 px-3 py-2.5 rounded-[var(--radius-xs)] no-underline transition-colors ${
                      index === selectedIndex
                        ? 'bg-[var(--editor-soft)] text-[var(--editor-ink)]'
                        : 'hover:bg-[var(--editor-soft)]'
                    }`}
                    onMouseEnter={() => setSelectedIndex(index)}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-medium text-[0.9375rem] leading-snug text-[var(--editor-ink)] flex-1 line-clamp-1">
                        {result.title}
                      </h3>
                      <span className="text-[0.8125rem] text-[var(--stone-gray)] tabular-nums flex-shrink-0">
                        {formatDate(result.published_at)}
                      </span>
                    </div>
                    {result.description && (
                      <p className="mt-1 text-[0.8125rem] text-[var(--editor-muted)] line-clamp-1 leading-relaxed">
                        {result.description}
                      </p>
                    )}
                    {result.category && (
                      <span className="inline-block mt-1 text-[0.8125rem] text-[var(--atelier-vermilion)]">
                        {result.category}
                      </span>
                    )}
                  </Link>
                ))}
              </div>
            )}

            {/* 无结果 */}
            {query.trim() && results.length === 0 && !loading && (
              <div className="px-5 py-10 text-center" role="status" aria-live="polite">
                <p className="text-sm font-medium text-[var(--editor-ink)]">没有找到相关文章</p>
                <p className="text-[0.8125rem] text-[var(--editor-muted)] mt-1.5">
                  试试其他关键词，或按回车进入完整搜索页
                </p>
              </div>
            )}

            {/* 底部快捷键提示 */}
            {results.length > 0 && (
              <div className="flex items-center justify-between gap-4 px-5 py-2.5 border-t border-[var(--editor-line)] bg-[var(--atelier-rail)] text-[0.8125rem] text-[var(--stone-gray)]">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <kbd>↑↓</kbd>
                    <span>选择</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <kbd>↵</kbd>
                    <span>打开</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <kbd>Esc</kbd>
                    <span>关闭</span>
                  </span>
                </div>
                <span className="tabular-nums">{results.length} 篇结果</span>
              </div>
            )}
          </div>
        </dialog>
      )}
    </>
  )
}
