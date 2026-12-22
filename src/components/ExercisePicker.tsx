import { useState } from 'preact/hooks'
import type { Exercise } from '../models'
import { Button } from './Button'
import { Dialog } from './Dialog'

/** Välj övning: de du kör oftast överst, sök, eller skapa en ny av det du skrivit. */
export function ExercisePicker({ title, exercises, onPick, onClose }: {
  title: string
  /** Redan sorterade, det troligaste först */
  exercises: readonly Exercise[]
  onPick: (name: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')

  const text = query.trim()
  const key = text.toLocaleLowerCase('sv-SE')
  const hits = exercises.filter(e => e.name.toLocaleLowerCase('sv-SE').includes(key))
  const exact = hits.some(e => e.name.trim().toLocaleLowerCase('sv-SE') === key)

  return (
    <Dialog class="exercise-picker" labelledBy="exercise-picker-title" onClose={onClose}>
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
    </Dialog>
  )
}
