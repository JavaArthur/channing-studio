'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Button, Modal } from '@/components/admin/ui'
import { libraryLabels } from '@/lib/library/types'
import type { QualityReason } from '@/lib/library/quality'

interface HygieneItem {
  kind: 'note' | 'inbox' | 'tool' | 'prompt' | 'artifact'
  id: string
  title: string
  content_type: string
  submitted_by: 'agent' | 'manual' | 'unknown'
  source_url: string | null
  summary: string
  preview: string
  topics: string[]
  created_at: number
  revision: number
  href: string
  favorite: boolean
  archived: boolean
  collections: { id: string; title: string }[]
  protected: boolean
  protected_reasons: Array<'favorite' | 'in_collection' | 'whitelisted'>
  decision: 'allow' | 'quarantine' | 'reject'
  score: number
  primary_reason: string | null
  reasons: QualityReason[]
  duplicate_of?: {
    kind: string
    id: string
    title: string
    href: string
    match_type: 'source_url' | 'fingerprint' | 'title'
  }
}

interface HygieneGroup {
  code: string
  label: string
  description: string
  confidence: 'high' | 'medium' | 'low'
  count: number
  items: HygieneItem[]
}

interface HygieneScanResponse {
  dry_run: boolean
  schema_migrated: boolean
  summary: {
    total_active: number
    flagged_count: number
    high_confidence_count: number
    protected_count: number
    archived_count: number
  }
  groups: HygieneGroup[]
  protected_items: HygieneItem[]
  archived_items: HygieneItem[]
}

export interface QualityHygieneModalProps {
  open: boolean
  onClose: () => void
  onApplied?: () => void
}

const CONFIDENCE_LABELS: Record<HygieneGroup['confidence'], string> = {
  high: '高置信建议清理',
  medium: '中置信需确认',
  low: '轻度提示',
}

const PROTECTED_LABELS: Record<'favorite' | 'in_collection' | 'whitelisted', string> = {
  favorite: '已收藏',
  in_collection: '已入集',
  whitelisted: '白名单',
}

function itemKey(item: Pick<HygieneItem, 'kind' | 'id'>) {
  return `${item.kind}:${item.id}`
}

async function fetchHygieneJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`)
  }
  return data
}

export function QualityHygieneModal({ open, onClose, onApplied }: QualityHygieneModalProps) {
  const [tab, setTab] = useState<'flagged' | 'archived' | 'protected'>('flagged')
  const [data, setData] = useState<HygieneScanResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<Record<string, { kind: HygieneItem['kind']; id: string }>>(
    {},
  )
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})

  const loadScan = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const scan = await fetchHygieneJson<HygieneScanResponse>('/api/admin/library/hygiene')
      setData(scan)
      setSelected({})
      const nextExpanded: Record<string, boolean> = {}
      scan.groups.forEach((group, idx) => {
        nextExpanded[group.code] = idx < 3 || group.confidence === 'high'
      })
      setExpandedGroups(nextExpanded)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载内容体检结果失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setNotice('')
    setTab('flagged')
    void loadScan()
  }, [open, loadScan])

  const selectedList = useMemo(() => Object.values(selected), [selected])

  const toggleItem = (item: Pick<HygieneItem, 'kind' | 'id'>) => {
    const key = itemKey(item)
    setSelected((prev) => {
      const next = { ...prev }
      if (next[key]) delete next[key]
      else next[key] = { kind: item.kind, id: item.id }
      return next
    })
  }

  const toggleGroup = (group: HygieneGroup) => {
    const keys = group.items.map(itemKey)
    const allChecked = keys.length > 0 && keys.every((k) => Boolean(selected[k]))
    setSelected((prev) => {
      const next = { ...prev }
      if (allChecked) {
        keys.forEach((k) => delete next[k])
      } else {
        group.items.forEach((item) => {
          next[itemKey(item)] = { kind: item.kind, id: item.id }
        })
      }
      return next
    })
  }

  const selectByConfidence = (onlyHigh: boolean) => {
    if (!data) return
    const next: Record<string, { kind: HygieneItem['kind']; id: string }> = {}
    for (const group of data.groups) {
      if (onlyHigh && group.confidence !== 'high') continue
      for (const item of group.items) {
        next[itemKey(item)] = { kind: item.kind, id: item.id }
      }
    }
    setSelected(next)
  }

  const selectAllArchived = () => {
    if (!data) return
    const next: Record<string, { kind: HygieneItem['kind']; id: string }> = {}
    for (const item of data.archived_items) {
      next[itemKey(item)] = { kind: item.kind, id: item.id }
    }
    setSelected(next)
  }

  const runBatchAction = async (action: 'archive' | 'whitelist' | 'restore') => {
    if (!selectedList.length) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const batches: Array<typeof selectedList> = []
      for (let i = 0; i < selectedList.length; i += 100) {
        batches.push(selectedList.slice(i, i + 100))
      }
      let totalCount = 0
      let skippedCount = 0
      for (const batch of batches) {
        const res = await fetchHygieneJson<{
          archived_count?: number
          whitelisted_count?: number
          restored_count?: number
          skipped_protected?: unknown[]
        }>('/api/admin/library/hygiene', {
          method: 'POST',
          body: JSON.stringify({ action, items: batch }),
        })
        if (action === 'archive') {
          totalCount += res.archived_count || 0
          skippedCount += res.skipped_protected?.length || 0
        } else if (action === 'whitelist') {
          totalCount += res.whitelisted_count || 0
        } else {
          totalCount += res.restored_count || 0
        }
      }

      if (action === 'archive') {
        setNotice(
          `已安全软归档 ${totalCount} 条内容（100% 可恢复，未执行物理删除）${skippedCount ? `，自动跳过 ${skippedCount} 条受保护内容` : ''}。`,
        )
      } else if (action === 'whitelist') {
        setNotice(`已将 ${totalCount} 条内容加入白名单，后续体检不再提示。`)
      } else {
        setNotice(`已恢复 ${totalCount} 条内容到活跃资料库。`)
      }
      await loadScan()
      onApplied?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose()
      }}
      title="资料库内容体检与安全清理"
      description="仅执行可逆软归档（archived=1），绝不物理删除；已收藏、已入集和白名单条目自动受保护。"
      busy={busy}
    >
      <div className="admin-form" style={{ gap: '0.85rem' }}>
        {data && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
              gap: '0.5rem',
            }}
          >
            <div style={{ padding: '0.6rem 0.75rem', borderRadius: 8, border: '1px solid var(--border, #e5e7eb)' }}>
              <div style={{ fontSize: 12, opacity: 0.7 }}>活跃条目</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{data.summary.total_active}</div>
            </div>
            <div style={{ padding: '0.6rem 0.75rem', borderRadius: 8, border: '1px solid var(--border, #e5e7eb)' }}>
              <div style={{ fontSize: 12, opacity: 0.7 }}>待治理建议</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{data.summary.flagged_count}</div>
            </div>
            <div style={{ padding: '0.6rem 0.75rem', borderRadius: 8, border: '1px solid var(--border, #e5e7eb)' }}>
              <div style={{ fontSize: 12, opacity: 0.7 }}>高置信噪音</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{data.summary.high_confidence_count}</div>
            </div>
            <div style={{ padding: '0.6rem 0.75rem', borderRadius: 8, border: '1px solid var(--border, #e5e7eb)' }}>
              <div style={{ fontSize: 12, opacity: 0.7 }}>自动保护</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{data.summary.protected_count}</div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <Button
              variant={tab === 'flagged' ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => {
                setTab('flagged')
                setSelected({})
              }}
            >
              <Sparkles size={14} aria-hidden="true" />
              待治理（{data?.summary.flagged_count ?? 0}）
            </Button>
            <Button
              variant={tab === 'archived' ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => {
                setTab('archived')
                setSelected({})
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              已归档/隔离（{data?.summary.archived_count ?? 0}）
            </Button>
            {(data?.summary.protected_count ?? 0) > 0 && (
              <Button
                variant={tab === 'protected' ? 'primary' : 'secondary'}
                disabled={busy}
                onClick={() => {
                  setTab('protected')
                  setSelected({})
                }}
              >
                <ShieldCheck size={14} aria-hidden="true" />
                受保护（{data?.summary.protected_count ?? 0}）
              </Button>
            )}
          </div>
          <Button variant="ghost" disabled={loading || busy} onClick={() => void loadScan()}>
            <RefreshCw size={14} aria-hidden="true" />
            重新扫描
          </Button>
        </div>

        {error && (
          <p role="alert" style={{ color: 'var(--danger, #b91c1c)', margin: 0, fontSize: 13 }}>
            {error}
          </p>
        )}
        {notice && (
          <p role="status" style={{ color: 'var(--success, #15803d)', margin: 0, fontSize: 13 }}>
            {notice}
          </p>
        )}

        {loading ? (
          <p style={{ opacity: 0.7, padding: '1rem 0', textAlign: 'center' }}>
            正在扫描活跃资料库并检测重复与低质条目…
          </p>
        ) : tab === 'flagged' ? (
          <>
            {data && data.groups.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                <Button variant="secondary" disabled={busy} onClick={() => selectByConfidence(true)}>
                  全选高置信噪音（{data.summary.high_confidence_count}）
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => selectByConfidence(false)}>
                  全选全部（{data.summary.flagged_count}）
                </Button>
                {selectedList.length > 0 && (
                  <Button variant="ghost" disabled={busy} onClick={() => setSelected({})}>
                    清空已选（{selectedList.length}）
                  </Button>
                )}
              </div>
            )}

            {data && data.groups.length === 0 ? (
              <div style={{ padding: '1.5rem 1rem', textAlign: 'center', opacity: 0.8 }}>
                <CheckCircle2 size={24} aria-hidden="true" style={{ margin: '0 auto 0.5rem' }} />
                <div>当前活跃资料库很干净，没有发现待清理的低质或重复内容。</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', maxHeight: '46vh', overflowY: 'auto', paddingRight: 4 }}>
                {data?.groups.map((group) => {
                  const isExpanded = Boolean(expandedGroups[group.code])
                  const groupSelectedCount = group.items.filter((i) => Boolean(selected[itemKey(i)])).length
                  const allGroupSelected = groupSelectedCount === group.items.length && group.items.length > 0
                  return (
                    <section
                      key={group.code}
                      style={{
                        border: '1px solid var(--border, #e5e7eb)',
                        borderRadius: 8,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.5rem',
                          padding: '0.55rem 0.75rem',
                          background: 'var(--surface-subtle, rgba(0,0,0,0.03))',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((prev) => ({
                              ...prev,
                              [group.code]: !prev[group.code],
                            }))
                          }
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            textAlign: 'left',
                            padding: 0,
                            color: 'inherit',
                            flex: 1,
                          }}
                        >
                          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          <strong style={{ fontSize: 14 }}>
                            {group.label}（{group.count}）
                          </strong>
                          <span style={{ fontSize: 11, opacity: 0.7 }}>
                            · {CONFIDENCE_LABELS[group.confidence]}
                          </span>
                        </button>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={allGroupSelected}
                            disabled={busy}
                            onChange={() => toggleGroup(group)}
                          />
                          本组全选{groupSelectedCount > 0 ? ` (${groupSelectedCount})` : ''}
                        </label>
                      </div>

                      {isExpanded && (
                        <div style={{ padding: '0.4rem 0.75rem 0.6rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                          <div style={{ fontSize: 12, opacity: 0.7 }}>{group.description}</div>
                          {group.items.map((item) => {
                            const checked = Boolean(selected[itemKey(item)])
                            return (
                              <div
                                key={itemKey(item)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: '0.5rem',
                                  paddingTop: '0.45rem',
                                  borderTop: '1px solid var(--border, #e5e7eb)',
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={busy}
                                  aria-label={`选择 ${item.title}`}
                                  onChange={() => toggleItem(item)}
                                  style={{ marginTop: 3 }}
                                />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                    <a
                                      href={item.href}
                                      target="_blank"
                                      rel="noreferrer"
                                      style={{ fontWeight: 500, fontSize: 13, textDecoration: 'none', color: 'inherit' }}
                                    >
                                      {item.title}
                                      <ExternalLink size={11} style={{ display: 'inline', marginLeft: 4, opacity: 0.6 }} />
                                    </a>
                                    <span style={{ fontSize: 11, opacity: 0.65 }}>
                                      [{libraryLabels[item.content_type] || item.content_type} · {item.submitted_by} · 分数 {item.score}]
                                    </span>
                                  </div>
                                  {item.preview && (
                                    <div style={{ fontSize: 12, opacity: 0.72, marginTop: 2, wordBreak: 'break-word' }}>
                                      {item.preview}
                                    </div>
                                  )}
                                  <div style={{ fontSize: 11, opacity: 0.8, marginTop: 3 }}>
                                    {item.reasons.map((r) => r.message).join('；')}
                                  </div>
                                  {item.duplicate_of && (
                                    <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>
                                      重复原条目：
                                      <a href={item.duplicate_of.href} target="_blank" rel="noreferrer">
                                        {item.duplicate_of.title} ({item.duplicate_of.kind}/{item.duplicate_of.id})
                                      </a>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </section>
                  )
                })}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end', paddingTop: '0.25rem' }}>
              <Button
                variant="secondary"
                disabled={busy || selectedList.length === 0}
                onClick={() => void runBatchAction('whitelist')}
              >
                <ShieldCheck size={14} aria-hidden="true" />
                标为白名单保留（{selectedList.length}）
              </Button>
              <Button
                variant="primary"
                disabled={busy || selectedList.length === 0}
                onClick={() => void runBatchAction('archive')}
              >
                <Archive size={14} aria-hidden="true" />
                一键软归档已选（{selectedList.length}）
              </Button>
            </div>
          </>
        ) : tab === 'archived' ? (
          <>
            {data && data.archived_items.length > 0 && (
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <Button variant="secondary" disabled={busy} onClick={selectAllArchived}>
                  全选已归档（{data.archived_items.length}）
                </Button>
                {selectedList.length > 0 && (
                  <Button variant="ghost" disabled={busy} onClick={() => setSelected({})}>
                    清空已选（{selectedList.length}）
                  </Button>
                )}
              </div>
            )}
            {data && data.archived_items.length === 0 ? (
              <p style={{ textAlign: 'center', opacity: 0.7, padding: '1rem 0' }}>
                当前没有已归档或隔离条目。
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '46vh', overflowY: 'auto' }}>
                {data?.archived_items.map((item) => (
                  <div
                    key={itemKey(item)}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.5rem',
                      padding: '0.5rem 0.65rem',
                      border: '1px solid var(--border, #e5e7eb)',
                      borderRadius: 8,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(selected[itemKey(item)])}
                      disabled={busy}
                      aria-label={`选择恢复 ${item.title}`}
                      onChange={() => toggleItem(item)}
                      style={{ marginTop: 3 }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>
                        <a href={item.href} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>
                          {item.title}
                        </a>
                        <span style={{ fontSize: 11, opacity: 0.65, marginLeft: 6 }}>
                          [{libraryLabels[item.content_type] || item.content_type}]
                        </span>
                      </div>
                      {item.preview && (
                        <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>{item.preview}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <Button
                variant="primary"
                disabled={busy || selectedList.length === 0}
                onClick={() => void runBatchAction('restore')}
              >
                <RotateCcw size={14} aria-hidden="true" />
                恢复已选到活跃库（{selectedList.length}）
              </Button>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '46vh', overflowY: 'auto' }}>
            <div style={{ fontSize: 12, opacity: 0.75 }}>
              以下条目虽命中部分规则，但因已收藏、已加入资料集或已标白名单而被自动跳过保护：
            </div>
            {data?.protected_items.map((item) => (
              <div
                key={itemKey(item)}
                style={{
                  padding: '0.5rem 0.65rem',
                  border: '1px solid var(--border, #e5e7eb)',
                  borderRadius: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 500 }}>
                  <a href={item.href} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>
                    {item.title}
                  </a>
                  <span style={{ fontSize: 11, opacity: 0.75, marginLeft: 6 }}>
                    [{item.protected_reasons.map((r) => PROTECTED_LABELS[r]).join(' / ')}]
                  </span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
                  命中规则：{item.reasons.map((r) => r.message).join('；')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
