'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { LibrarySaveQueue, type LibraryChanges } from '@/lib/library/save-queue'
import type { LibraryItem } from '@/lib/library/types'
import { libraryRequest } from './client'
import { useDraftKey } from './DraftScope'

const ALLOWED_DRAFT_KEYS = new Set([
  'title',
  'content',
  'source_url',
  'summary',
  'saved_reason',
  'topics',
  'source_status',
  'decision_question',
  'favorite',
  'archived',
])

const SOURCE_STATUSES = new Set(['unknown', 'available', 'unavailable'])

function isValidHttpUrl(value: string): boolean {
  if (value.length > 2000) return false
  try {
    const parsed = new URL(value)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

/**
 * Lightweight zero-dependency validator for sessionStorage drafts.
 * Keeps zod out of the client initial bundle while matching libraryChangesSchema rules.
 */
function parseDraftChanges(raw: unknown): LibraryChanges | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const keys = Object.keys(input)
  if (keys.length === 0) return null

  const out: LibraryChanges & { source_status?: LibraryItem['source_status'] } = {}
  for (const key of keys) {
    if (!ALLOWED_DRAFT_KEYS.has(key)) return null
    const val = input[key]
    if (val === undefined) continue

    switch (key) {
      case 'title': {
        if (typeof val !== 'string') return null
        const trimmed = val.trim()
        if (trimmed.length < 1 || trimmed.length > 200) return null
        out.title = trimmed
        break
      }
      case 'content': {
        if (typeof val !== 'string' || val.length > 50000) return null
        out.content = val
        break
      }
      case 'source_url': {
        if (val === null) {
          out.source_url = null
        } else if (typeof val === 'string') {
          const trimmed = val.trim()
          if (!isValidHttpUrl(trimmed)) return null
          out.source_url = trimmed
        } else {
          return null
        }
        break
      }
      case 'summary': {
        if (typeof val !== 'string' || val.length > 1000) return null
        out.summary = val
        break
      }
      case 'saved_reason': {
        if (typeof val !== 'string' || val.length > 2000) return null
        out.saved_reason = val
        break
      }
      case 'topics': {
        if (!Array.isArray(val) || val.length > 12) return null
        const topics: string[] = []
        for (const item of val) {
          if (typeof item !== 'string') return null
          const trimmed = item.trim()
          if (trimmed.length < 1 || trimmed.length > 40) return null
          topics.push(trimmed)
        }
        out.topics = topics
        break
      }
      case 'source_status': {
        if (typeof val !== 'string' || !SOURCE_STATUSES.has(val)) return null
        out.source_status = val as LibraryItem['source_status']
        break
      }
      case 'decision_question': {
        if (typeof val !== 'string' || val.length > 1000) return null
        out.decision_question = val
        break
      }
      case 'favorite': {
        if (typeof val !== 'boolean') return null
        out.favorite = val
        break
      }
      case 'archived': {
        if (typeof val !== 'boolean') return null
        out.archived = val
        break
      }
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

const savedCallbacks = new WeakMap<
  LibrarySaveQueue,
  (item: LibraryItem, html?: string) => void
>()

export function useLibrarySave(
  item: LibraryItem,
  options?: { onSaved?: (item: LibraryItem, html?: string) => void },
) {
  const router = useRouter()
  const draftKey = useDraftKey(`edit:${item.kind}:${item.id}`)
  const [draftStorageError, setDraftStorageError] = useState(false)

  const [queue] = useState(() => {
    const q = new LibrarySaveQueue(item, async (revision, changes) => {
      const data = await libraryRequest({
        action: 'update',
        kind: item.kind,
        id: item.id,
        expected_revision: revision,
        changes,
      })
      savedCallbacks.get(q)?.(data.item, typeof data.html === 'string' ? data.html : undefined)
      return data.item
    })
    return q
  })

  useEffect(() => {
    if (options?.onSaved) savedCallbacks.set(queue, options.onSaved)
    else savedCallbacks.delete(queue)
    return () => {
      savedCallbacks.delete(queue)
    }
  }, [queue, options?.onSaved])
  const state = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot)

  useEffect(() => {
    if (!draftKey) return
    try {
      const stored = sessionStorage.getItem(draftKey)
      if (stored) {
        const draft = JSON.parse(stored)
        const changes = parseDraftChanges(draft?.changes)
        if (changes && Number.isSafeInteger(draft?.revision) && draft.revision > 0)
          queue.restoreDraft({ revision: draft.revision, changes })
      }
    } catch {
      // Browser storage is only available after hydration; surface its read failure.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraftStorageError(true)
    }
    const preserve = () => {
      try {
        if (queue.draft) sessionStorage.setItem(draftKey, JSON.stringify(queue.draft))
        else sessionStorage.removeItem(draftKey)
        setDraftStorageError(false)
      } catch {
        setDraftStorageError(true)
      }
    }
    preserve()
    return queue.subscribe(preserve)
  }, [draftKey, queue])

  useEffect(() => {
    queue.accept(item)
  }, [queue, item])

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (queue.dirty) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    // Capture links throughout the shell, including filters and settings. A failed save keeps this editor mounted.
    function navigate(event: MouseEvent) {
      const anchor = (event.target as HTMLElement).closest('a')
      const logout = (event.target as HTMLElement).closest<HTMLButtonElement>(
        'button[data-admin-logout]',
      )
      if (
        !queue.dirty ||
        (!anchor && !logout) ||
        anchor?.target === '_blank' ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0 ||
        (anchor && (anchor.origin !== location.origin || anchor.hash))
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      void queue.flush().then((ok) => {
        if (!ok) return
        if (logout) logout.click()
        else if (anchor) router.push(anchor.href, { scroll: false })
      })
    }
    let currentUrl = location.href
    function pop() {
      if (!queue.dirty) {
        currentUrl = location.href
        return
      }
      const target = location.href
      history.pushState(history.state, '', currentUrl)
      void queue.flush().then((ok) => {
        if (ok) {
          currentUrl = target
          router.replace(target)
        }
      })
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', navigate, true)
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('click', navigate, true)
      window.removeEventListener('popstate', pop)
      queue.dispose()
    }
  }, [queue, router])

  return { queue, draftStorageError, ...state }
}
