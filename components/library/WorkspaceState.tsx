'use client'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useUnsavedChanges } from '@/components/admin/UnsavedChanges'
import type { LibraryKind, LibraryQuery } from '@/lib/library/types'
import type { Collection } from './client'

export type Selection = Record<string, { kind: LibraryKind; id: string; title: string }>
type Usage = { collections: Collection[]; searches: LibraryQuery[] }

const FOCUS_COOLDOWN_MS = 60_000

const Context = createContext<{
  usage: Usage
  checked: Selection
  setChecked: React.Dispatch<React.SetStateAction<Selection>>
  instruction: string
  setInstruction: (value: string) => void
  sync: (data: unknown) => Promise<boolean>
  reload: () => Promise<void>
  loadSearches: () => Promise<void>
} | null>(null)

export function WorkspaceState({
  children,
  initialCollections,
}: {
  children: ReactNode
  initialCollections?: Collection[]
}) {
  const hasInitialCollections = initialCollections !== undefined
  const [usage, setUsage] = useState<Usage>(() => ({
    collections: initialCollections ?? [],
    searches: [],
  }))
  const [checked, setChecked] = useState<Selection>({})
  const [instruction, setInstruction] = useState('')
  const [error, setError] = useState('')
  const retry = useRef<unknown>(null)
  const lastReloadAtRef = useRef<number>(hasInitialCollections ? Date.now() : 0)
  const searchesLoadedRef = useRef(false)
  const router = useRouter()
  const path = usePathname()
  const guard = useUnsavedChanges(false, async () => true)

  const [prevInitial, setPrevInitial] = useState(initialCollections)
  if (initialCollections !== undefined && prevInitial !== initialCollections) {
    setPrevInitial(initialCollections)
    setUsage((prev) => ({ ...prev, collections: initialCollections }))
  }
  useEffect(() => {
    if (initialCollections !== undefined) {
      lastReloadAtRef.current = Date.now()
    }
  }, [initialCollections])

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/library/usage', { cache: 'no-store' })
      if (!res.ok) throw new Error('使用记录暂未同步')
      const data = (await res.json()) as Usage
      setUsage(data)
      searchesLoadedRef.current = true
      lastReloadAtRef.current = Date.now()
    } catch (e) {
      setError(e instanceof Error ? e.message : '同步失败')
    }
  }, [])

  const reloadSearches = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/library/usage?scope=searches', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { searches?: LibraryQuery[] }
      if (Array.isArray(data.searches)) {
        setUsage((prev) => ({ ...prev, searches: data.searches! }))
        searchesLoadedRef.current = true
      }
    } catch {
      // Non-critical lazy search history fetch; keep current state.
    }
  }, [])

  const loadSearches = useCallback(async () => {
    if (searchesLoadedRef.current) return
    await reloadSearches()
  }, [reloadSearches])

  const sync = useCallback(
    async (data: unknown) => {
      const payload =
        data && typeof data === 'object' ? (data as { action?: string; history?: string }) : null
      try {
        const res = await fetch('/api/admin/library/usage', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        })
        if (!res.ok) throw new Error((await res.json()).error || '使用记录暂未同步')
        retry.current = null
        setError('')
        // Avoid redundant full-usage reloads for actions that do not affect collections or searches.
        if (payload?.action === 'read' || payload?.action === 'pin') {
          return true
        }
        if (payload?.action === 'clear' && payload.history === 'reads') {
          return true
        }
        if (
          payload?.action === 'search' ||
          (payload?.action === 'clear' && payload.history === 'searches')
        ) {
          await reloadSearches()
          return true
        }
        await reload()
        return true
      } catch (e) {
        retry.current = data
        setError(e instanceof Error ? e.message : '使用记录暂未同步')
        return false
      }
    },
    [reload, reloadSearches],
  )

  useEffect(() => {
    if (!hasInitialCollections) {
      void reload()
    }
    const focus = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastReloadAtRef.current < FOCUS_COOLDOWN_MS) return
      void reload()
      window.dispatchEvent(new Event('studio:usage-focus'))
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [hasInitialCollections, reload])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const input = document.querySelector<HTMLInputElement>('.library-search input')
        if (input) {
          input.focus()
          input.select()
        } else guard(() => router.push('/admin/library?focus=search'))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [router, guard, path])

  return (
    <Context.Provider
      value={{ usage, checked, setChecked, instruction, setInstruction, sync, reload, loadSearches }}
    >
      {children}
      {error && (
        <div className="usage-sync-error" role="status">
          {error}
          <button onClick={() => void (retry.current ? sync(retry.current) : reload())}>
            重试同步
          </button>
        </div>
      )}
    </Context.Provider>
  )
}

export function useWorkspace() {
  const state = useContext(Context)
  if (!state) throw new Error('WorkspaceState is required')
  return state
}
