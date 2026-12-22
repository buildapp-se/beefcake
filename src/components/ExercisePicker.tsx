import { useEffect, useRef, useState } from 'preact/hooks'
import type { Exercise } from '../models'
import { Button } from './Button'

/** Välj övning: de du kör oftast överst, sök, eller skapa en ny av det du skrivit. */
export function ExercisePicker({ title, exercises, onPick, onClose }: {
  title: string
  /** Redan sorterade, det troligaste först */
  exercises: readonly Exercise[]
  onPick: (name: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    // Rutan, inte sökfältet: tangentbordet ska inte täcka listan innan någon vill söka
    dialogRef.current?.focus()
    return () => opener?.focus()
  }, [])

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button, input') ?? [])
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

  const text = query.trim()
  const key = text.toLocaleLowerCase('sv-SE')
  const hits = exercises.filter(e => e.name.toLocaleLowerCase('sv-SE').includes(key))
  const exact = hits.some(e => e.name.trim().toLocaleLowerCase('sv-SE') === key)

  return (
    <div class="dialog-overlay" onClick={onClose}>
      <div ref={dialogRef} tabIndex={-1} class="dialog exercise-picker" role="dialog" aria-modal="true" aria-labelledby="exercise-picker-title" onClick={e => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div class="flex justify-between items-center gap-sm">
          <h2 id="exercise-picker-title" class="m-0">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose}>Stäng</Button>
        </div>
        <input type="search" value={query} placeholder="Sök eller skriv en ny" aria-label="Sök övning" onInput={e => setQuery(e.currentTarget.value)} />
        <ul class="exercise-picker-list">
          {text && !exact && <li><button type="button" class="exercise-picker-new" onClick={() => onPick(text)}>+ Skapa ”{text}”</button></li>}
          {hits.map(e => (
            <li key={e.id}>
              <button type="button" onClick={() => onPick(e.name)}>
                <span>{e.name}</span>
                {e.muscleGroup && <small>{e.muscleGroup}</small>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
