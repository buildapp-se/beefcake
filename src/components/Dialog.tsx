import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

/**
 * Appens enda dialogruta: roll och namn för skärmläsare, fokus in vid öppning och tillbaka vid
 * stängning, Tab stannar i rutan, Escape och klick utanför stänger.
 */
export function Dialog({ labelledBy, onClose, class: className = '', initialFocus, children }: {
  /** id på rutans rubrik */
  labelledBy: string
  onClose: () => void
  class?: string
  /** Selektor för det som får fokus. Utan den får rutan själv fokus, så inget tangentbord fälls upp på telefon */
  initialFocus?: string
  children: ComponentChildren
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  // Ett drag som börjar i rutan och släpps utanför räknas av webbläsaren som ett klick på bakgrunden
  const pressedOutside = useRef(false)

  // Före målningen, så att första tangenttrycket redan hamnar i rutan
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const target = initialFocus ? dialogRef.current?.querySelector<HTMLElement>(initialFocus) : null
    ;(target ?? dialogRef.current)?.focus()
    return () => opener?.focus()
  }, [])

  // En knapp som stängs av eller försvinner släpper fokus till sidan bakom, och då når varken Tab eller Escape rutan
  useEffect(() => {
    if (document.activeElement === document.body) dialogRef.current?.focus()
  })

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      class="dialog-overlay"
      onPointerDown={e => { pressedOutside.current = e.target === e.currentTarget }}
      onClick={() => { if (pressedOutside.current) onClose() }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        class={`dialog ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        onClick={e => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  )
}
