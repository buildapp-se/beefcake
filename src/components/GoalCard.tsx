import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'
import type { Exercise, ExerciseGoal } from '../models'
import { formatDateCompact, todayISO } from '../lib/date'
import { canHaveGoal, goalHintsHidden, goalProgress, goalSuggestions, goalText, hideGoalHints, nextGoal, type GoalProgress, type GoalRow, type Lift } from '../lib/goals'
import { Button } from './Button'
import { Card } from './Card'
import { GoalDialog } from './GoalDialog'

const SHOWN = 3

interface Editing { exercise: Exercise; rows: readonly GoalRow[]; initial: Lift | null }

/** Dialogen, och fokus till kortet när knappen som öppnade den försvann med det som sparades. */
function useGoalDialog(onSaved: (exercise: Exercise) => void) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    if (wasOpen.current && !editing && document.activeElement === document.body) cardRef.current?.focus()
    wasOpen.current = editing !== null
  }, [editing])
  return {
    cardRef,
    edit: setEditing,
    dialog: editing && <GoalDialog {...editing} onClose={() => setEditing(null)} onSaved={exercise => { setEditing(null); onSaved(exercise) }} />
  }
}

function GoalStatus({ exercise, goal, progress, linked }: { exercise: Exercise; goal: ExerciseGoal; progress: GoalProgress; linked?: boolean }) {
  const text = goalText(goal, exercise.perSide)
  const { reached, best, left } = progress
  const body = <>
    <span class="goal-head">
      {linked && <strong class="goal-name">{exercise.name}</strong>}
      {!reached && <strong class="goal-lift">{text}</strong>}
      {reached && <strong class="goal-reached"><span aria-hidden="true">✓ </span>Klart {formatDateCompact(reached)}: <span class="goal-lift">{text}</span></strong>}
    </span>
    {!reached && <>
      <span class="goal-bar" aria-hidden="true"><span style={{ width: `${progress.percent}%` }} /></span>
      <small>{best ? `Bäst nu: ${goalText(best, exercise.perSide)} · ${left}` : 'Inget set de senaste 12 veckorna'}</small>
    </>}
  </>
  return linked ? <Link href={`/exercises/${encodeURIComponent(exercise.id)}`} class="goal-status goal-link">{body}</Link> : <div class="goal-status">{body}</div>
}

/** "Dina mål" på Hem: målen närmast först, eller förslag ur det du kör mest. Inget av dem: inget kort. */
export function GoalCard({ exercises, history, onSaved }: {
  exercises: readonly Exercise[]
  history: ReadonlyMap<string, readonly GoalRow[]>
  onSaved: (exercise: Exercise) => void
}) {
  const today = todayISO()
  const [hidden, setHidden] = useState(goalHintsHidden)
  const [adding, setAdding] = useState(false)
  const [all, setAll] = useState(false)
  const { cardRef, edit, dialog } = useGoalDialog(exercise => { setAdding(false); onSaved(exercise) })

  const rowsOf = (exercise: Exercise) => history.get(exercise.id) ?? []
  const goals = exercises
    .flatMap(exercise => exercise.goal ? [{ exercise, goal: exercise.goal, progress: goalProgress(rowsOf(exercise), exercise.goal, today) }] : [])
    .sort((a, b) => b.progress.percent - a.progress.percent || a.exercise.name.localeCompare(b.exercise.name, 'sv'))
  const suggestions = goalSuggestions(exercises, history, today)
  const suggesting = suggestions.length > 0 && (goals.length > 0 ? adding : !hidden)
  if (goals.length === 0 && !suggesting) return null

  return (
    <Card class="goal-card">
      <div class="goal-title" ref={cardRef} tabIndex={-1}>
        <h2 class="m-0">Dina mål</h2>
        {goals.length === 0
          ? <Button variant="ghost" size="sm" ariaLabel="Dölj förslagen på mål" onClick={() => { hideGoalHints(); setHidden(true) }}>Dölj</Button>
          : suggestions.length > 0 && <Button variant="secondary" size="sm" onClick={() => setAdding(v => !v)}>{adding ? 'Dölj förslag' : 'Nytt mål'}</Button>}
      </div>
      {goals.length > 0 && <ul class="goal-list">
        {(all ? goals : goals.slice(0, SHOWN)).map(({ exercise, goal, progress }) => (
          <li key={exercise.id}>
            <GoalStatus linked exercise={exercise} goal={goal} progress={progress} />
            {progress.reached && <Button variant="secondary" size="sm" ariaLabel={`Nästa mål i ${exercise.name}`} onClick={() => edit({ exercise, rows: rowsOf(exercise), initial: nextGoal(exercise, rowsOf(exercise), today)?.goal ?? null })}>Nästa mål</Button>}
          </li>
        ))}
      </ul>}
      {goals.length > SHOWN && <Button variant="ghost" size="sm" onClick={() => setAll(v => !v)}>{all ? 'Visa färre' : `Visa alla (${goals.length})`}</Button>}
      {suggesting && <>
        <p class="goal-hint">Förslag: nästa jämna vikt i det du kör mest.</p>
        <ul class="goal-list">
          {suggestions.map(({ exercise, best, goal }) => (
            <li key={exercise.id}>
              <div class="goal-status goal-suggestion">
                <span class="goal-head"><strong class="goal-name">{exercise.name}</strong><strong class="goal-lift">{goalText(goal, exercise.perSide)}</strong></span>
                <small>Bäst nu: {goalText(best, exercise.perSide)}</small>
              </div>
              <Button variant="secondary" size="sm" ariaLabel={`Sätt mål i ${exercise.name}, ${goalText(goal, exercise.perSide)}`} onClick={() => edit({ exercise, rows: rowsOf(exercise), initial: goal })}>Sätt mål</Button>
            </li>
          ))}
        </ul>
      </>}
      {dialog}
    </Card>
  )
}

/** Målet på övningens egen sida: här sätts, ändras och tas det bort. */
export function ExerciseGoalCard({ exercise, rows, onSaved }: { exercise: Exercise; rows: readonly GoalRow[]; onSaved: (exercise: Exercise) => void }) {
  const today = todayISO()
  const { cardRef, edit, dialog } = useGoalDialog(onSaved)
  const { goal } = exercise
  if (!goal && !canHaveGoal(exercise, rows, today)) return null
  const progress = goal && goalProgress(rows, goal, today)
  const next = () => nextGoal(exercise, rows, today)?.goal ?? null

  return (
    <Card class="goal-card mb">
      <div class="goal-title" ref={cardRef} tabIndex={-1}>
        <h2 class="m-0">Mål</h2>
        {goal
          ? <Button variant="secondary" size="sm" onClick={() => edit({ exercise, rows, initial: progress?.reached ? next() : goal })}>{progress?.reached ? 'Nästa mål' : 'Ändra mål'}</Button>
          : <Button variant="secondary" size="sm" onClick={() => edit({ exercise, rows, initial: next() })}>Sätt ett mål</Button>}
      </div>
      {goal && progress && <GoalStatus exercise={exercise} goal={goal} progress={progress} />}
      {dialog}
    </Card>
  )
}
