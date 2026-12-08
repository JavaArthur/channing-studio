'use client'

import { useState, useEffect, useId, useRef, useCallback } from 'react'
import { attachDialogLightDismiss } from '@/lib/dialog-light-dismiss'

interface InputModalProps {
  open: boolean
  title: string
  placeholder?: string
  onConfirm: (value: string) => void
  onCancel: () => void
}

export function InputModal({ open, title, placeholder, onConfirm, onCancel }: InputModalProps) {
  const [value, setValue] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (!open) return

    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
    }
    inputRef.current?.focus()

    const handleClose = () => {
      setValue('')
      onCancel()
    }

    dialog.addEventListener('close', handleClose)
    const detachLightDismiss = attachDialogLightDismiss(dialog)

    return () => {
      dialog.removeEventListener('close', handleClose)
      detachLightDismiss()
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [open, onCancel])

  const handleSubmit = useCallback(() => {
    const trimmed = value.trim()
    if (trimmed) {
      setValue('')
      onConfirm(trimmed)
    }
  }, [value, onConfirm])

  if (!open) return null

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="studio-dialog studio-dialog-centered"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="w-full rounded-[var(--radius-sm)] border border-[var(--editor-line-strong)] bg-[var(--editor-panel)] p-5 shadow-elevated">
        <h1 id={titleId} className="font-semibold text-base text-[var(--editor-ink)] mb-3">
          {title}
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            handleSubmit()
          }}
          className="flex flex-col gap-3.5"
        >
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder ?? '请输入链接'}
            aria-label={title}
            autoFocus
            className="min-h-11 min-w-11 w-full rounded-[var(--radius-xs)] border border-[var(--editor-line-strong)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--editor-ink)] outline-none focus:border-[var(--focus-ring)] transition-colors"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setValue('')
                if (dialogRef.current?.open) {
                  dialogRef.current.close()
                } else {
                  onCancel()
                }
              }}
              className="min-h-11 min-w-11 px-3.5 py-1.5 text-sm rounded-[var(--radius-xs)] border border-[var(--editor-line-strong)] text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!value.trim()}
              className="min-h-11 min-w-11 px-4 py-1.5 text-sm font-semibold rounded-[var(--radius-xs)] bg-[var(--cta-bg)] text-[var(--cta-ink)] hover:bg-[var(--cta-bg-hover)] transition-colors disabled:opacity-50"
            >
              确认
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}
