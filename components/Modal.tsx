'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { attachDialogLightDismiss } from '@/lib/dialog-light-dismiss'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm?: () => void | boolean | Promise<void | boolean>
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'warning' | 'info'
  closeOnConfirm?: boolean
}

export function Modal({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  type = 'info',
  closeOnConfirm = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const titleId = useId()

  useEffect(() => {
    submittingRef.current = submitting
  }, [submitting])

  useEffect(() => {
    if (!isOpen) {
      setSubmitting(false)
      return
    }

    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
    }

    const handleCancel = (event: Event) => {
      if (submittingRef.current) {
        event.preventDefault()
      }
    }

    const handleClose = () => {
      onClose()
    }

    dialog.addEventListener('cancel', handleCancel)
    dialog.addEventListener('close', handleClose)
    const detachLightDismiss = attachDialogLightDismiss(dialog, () => !submittingRef.current)

    return () => {
      dialog.removeEventListener('cancel', handleCancel)
      dialog.removeEventListener('close', handleClose)
      detachLightDismiss()
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const buttonColor = {
    danger:
      'bg-[var(--danger-soft-bg)] text-[var(--danger)] ring-1 ring-[var(--danger-line)] hover:brightness-95',
    warning:
      'bg-[var(--warning-soft-bg)] text-[var(--warning)] ring-1 ring-[var(--warning-line)] hover:brightness-95',
    info: 'bg-[var(--cta-bg)] hover:bg-[var(--cta-bg-hover)] text-[var(--cta-ink)]',
  }[type]

  const requestClose = () => {
    if (submitting) return
    if (dialogRef.current?.open) {
      dialogRef.current.close()
    } else {
      onClose()
    }
  }

  const handleConfirm = async () => {
    if (!onConfirm || submitting) return

    setSubmitting(true)
    try {
      const result = await onConfirm()
      if (result !== false && closeOnConfirm) {
        if (dialogRef.current?.open) {
          dialogRef.current.close()
        } else {
          onClose()
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="studio-dialog studio-dialog-centered"
      {...({ closedby: submitting ? 'none' : 'any' } as Record<string, string>)}
    >
      <div className="bg-[var(--editor-panel)] border border-[var(--editor-line-strong)] rounded-[var(--radius-sm)] shadow-elevated w-full">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-6 pb-3">
          <h1 id={titleId} className="font-semibold text-lg leading-snug text-[var(--editor-ink)]">
            {title}
          </h1>
          <button
            type="button"
            onClick={requestClose}
            disabled={submitting}
            className="min-h-11 min-w-11 -mt-2 -mr-2 inline-flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--stone-gray)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors"
            aria-label="关闭"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        {description && (
          <div className="px-6 pb-5">
            <p className="text-sm leading-relaxed text-[var(--editor-muted)]">
              {description}
            </p>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--editor-line)] bg-[var(--atelier-rail)] rounded-b-[var(--radius-sm)]">
          <button
            type="button"
            onClick={requestClose}
            disabled={submitting}
            autoFocus={type === 'danger'}
            className="min-h-11 min-w-11 px-4 py-2 text-sm font-medium rounded-[var(--radius-xs)] text-[var(--editor-muted)] hover:text-[var(--editor-ink)] hover:bg-[var(--editor-soft)] transition-colors"
          >
            {cancelText}
          </button>
          {onConfirm && (
            <button
              type="button"
              onClick={handleConfirm}
              disabled={submitting}
              autoFocus={type !== 'danger'}
              className={`min-h-11 min-w-11 px-4 py-2 text-sm font-semibold rounded-[var(--radius-xs)] transition-colors ${buttonColor}`}
            >
              {submitting ? '处理中…' : confirmText}
            </button>
          )}
        </div>
      </div>
    </dialog>
  )
}
