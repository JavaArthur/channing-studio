'use client'

import { useEffect, useRef } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { Tooltip } from '@/components/Tooltip'
import { attachDialogLightDismiss } from '@/lib/dialog-light-dismiss'

interface ImageLightboxProps {
  src: string
  alt?: string
  onClose: () => void
}

/**
 * 全屏图片预览 lightbox：基于原生 `<dialog>` 顶层渲染，
 * 无需手动锁 body 滚动，原生支持 Esc 关闭、焦点管理与回退。
 */
export function ImageLightbox({ src, alt = '图片预览', onClose }: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
    }

    const handleClose = () => {
      onClose()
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
  }, [onClose])

  const requestClose = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.close()
    } else {
      onClose()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label={alt}
      className="studio-dialog studio-dialog-lightbox"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose()
      }}
    >
      <div
        className="relative flex h-full w-full flex-col items-center justify-center p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose()
        }}
      >
        <Tooltip label="关闭（Esc）">
          <button
            type="button"
            onClick={requestClose}
            autoFocus
            className="min-h-11 min-w-11 absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-[var(--radius-xs)] border border-[var(--editor-line-strong)] bg-[var(--editor-panel)] text-[var(--editor-ink)] transition-colors hover:bg-[var(--editor-soft)]"
            aria-label="关闭预览"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </Tooltip>

        <img
          src={src}
          alt={alt}
          className="max-h-[84dvh] max-w-[92dvw] rounded-[var(--radius-xs)] border border-[var(--editor-line)] object-contain shadow-elevated"
        />

        <div className="mt-4 flex max-w-[92dvw] items-center gap-3 rounded-[var(--radius-xs)] border border-[var(--editor-line-strong)] bg-[var(--editor-panel)] px-4 py-2 text-[0.8125rem] text-[var(--editor-ink)]">
          <span className="truncate">{src}</span>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-11 min-w-11 inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-xs)] bg-[var(--editor-soft)] px-3 py-1 text-[var(--editor-ink)] transition-colors hover:text-[var(--atelier-vermilion)]"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            新标签页打开
          </a>
        </div>
      </div>
    </dialog>
  )
}
