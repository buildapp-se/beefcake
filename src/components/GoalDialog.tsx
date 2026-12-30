import { useState } from 'preact/hooks'
import type { Exercise } from '../models'
import { applyExerciseSettings, saveExerciseSettings } from '../services/dataService'
import { formatDateCompact, todayISO } from '../lib/date'
import { formatWeight, parseDecimal } from '../lib/format'
import { alreadyMet, MAX_GOAL_REPS, MAX_GOAL_WEIGHT, type GoalRow, type Lift } from '../lib/goals'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { Field } from './Field'

/** Sätt, ändra eller ta bort målet i en övning. Ett förslag sparas aldrig utan att du sett det här. */
export function GoalDialog({ exercise, rows, initial, onClose, onSaved }: {
  exercise: Exercise
  /** Övningens hela historik */
  rows: readonly GoalRow[]
  initial: Lift | null
  onClose: () => void
  onSaved: (exercise: Exercise) => void
}) {
  const [weight, setWeight] = useState(initial ? formatWeight(initial.weight) : '')
  const [reps, setReps] = useState(initial ? String(initial.reps) : '')
  const [error, setError] = useState<{ field?: 'weight' | 'reps'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(goal: Exercise['goal']) {
    setSaving(true)
    try {
      await saveExerciseSettings(exercise.id, { goal })
      onSaved(applyExerciseSettings(exercise, { goal }))
    } catch (err) {
      console.error('Kunde inte spara målet:', err)
      setError({ text: 'Kunde inte spara målet. Försök igen.' })
      setSaving(false)
    }
  }

  function submit(e: Event) {
    e.preventDefault()
    if (saving) return
    const kg = Math.round((parseDecimal(weight) ?? 0) * 100) / 100
    const count = /^\d+$/.test(reps.trim()) ? Number(reps) : 0
    if (kg <= 0 || kg > MAX_GOAL_WEIGHT) return setError({ field: 'weight', text: `Skriv en vikt över 0 och högst ${formatWeight(MAX_GOAL_WEIGHT)} kg.` })
    if (count < 1 || count > MAX_GOAL_REPS) return setError({ field: 'reps', text: `Skriv ett helt antal reps, 1 till ${MAX_GOAL_REPS}.` })
    // Oförändrat: behåll startdatumet, annars flyttas stapelns startpunkt
    if (exercise.goal?.weight === kg && exercise.goal.reps === count) return onClose()
    const met = alreadyMet(rows, { weight: kg, reps: count }, todayISO())
    if (met) return setError({ field: 'weight', text: `Det har du redan klarat ${formatDateCompact(met)}. Välj något tyngre.` })
    void save({ weight: kg, reps: count, since: todayISO() })
  }

  const describedBy = (field: 'weight' | 'reps') => error?.field === field ? 'goal-error' : undefined

  return (
    <Dialog class="goal-dialog" labelledBy="goal-dialog-title" onClose={onClose}>
      <h2 id="goal-dialog-title" class="m-0 mb">Mål i {exercise.name}</h2>
      <form onSubmit={submit} noValidate>
        <div class="goal-fields">
          <Field label="Vikt (kg)" class="m-0">
            <input type="text" inputMode="decimal" autoComplete="off" value={weight} aria-invalid={error?.field === 'weight'} aria-describedby={describedBy('weight')}
              onInput={e => { setWeight(e.currentTarget.value); setError(null) }} />
          </Field>
          <Field label={exercise.perSide ? 'Reps per sida' : 'Reps'} class="m-0">
            <input type="text" inputMode="numeric" autoComplete="off" value={reps} aria-invalid={error?.field === 'reps'} aria-describedby={describedBy('reps')}
              onInput={e => { setReps(e.currentTarget.value); setError(null) }} />
          </Field>
        </div>
        <p id="goal-error" class="field-error goal-error" role="alert">{error?.text}</p>
        <div class="goal-actions">
          <Button type="submit" disabled={saving}>Spara</Button>
          <Button variant="secondary" onClick={onClose}>Avbryt</Button>
          {exercise.goal && <Button variant="ghost" class="text-danger" disabled={saving} onClick={() => void save(undefined)}>Ta bort målet</Button>}
        </div>
      </form>
    </Dialog>
  )
}
