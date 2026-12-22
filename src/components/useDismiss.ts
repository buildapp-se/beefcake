import { useLayoutEffect } from 'preact/hooks'

/** Stänger en öppen meny vid tryck utanför `inside` (selektor) och vid Escape. */
export function useDismiss(open: boolean, inside: string, close: () => void) {
  // Före målningen, så att ett Escape direkt efter öppningen räknas
  useLayoutEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => { if (!(event.target as Element).closest(inside)) close() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
}
