'use client'

/**
 * Progressive-enhancement light-dismiss helper for native `<dialog closedby="any">`.
 * Browsers that support `closedBy` natively handle backdrop clicks without JS;
 * Safari and older engines fall back to a pointerdown + pointerup outside check
 * so text-selection drags ending on the backdrop do not accidentally close the dialog.
 */
export function attachDialogLightDismiss(
  dialog: HTMLDialogElement,
  canDismiss: () => boolean = () => true,
): () => void {
  if ('closedBy' in HTMLDialogElement.prototype) {
    return () => {}
  }

  let pressedOutside = false

  const isOutside = (event: PointerEvent) => {
    const rect = dialog.getBoundingClientRect()
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
  }

  const onPointerDown = (event: PointerEvent) => {
    pressedOutside = canDismiss() && isOutside(event)
  }

  const onPointerUp = (event: PointerEvent) => {
    if (pressedOutside && canDismiss() && isOutside(event)) {
      dialog.close()
    }
    pressedOutside = false
  }

  dialog.addEventListener('pointerdown', onPointerDown)
  dialog.addEventListener('pointerup', onPointerUp)

  return () => {
    dialog.removeEventListener('pointerdown', onPointerDown)
    dialog.removeEventListener('pointerup', onPointerUp)
  }
}
