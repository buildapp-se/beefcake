import { supersetGroup, type SupersetExercise } from './superset'

/** Den stora vilan: vilka set som nyss gjordes, om de går att rätta än, och vad som kommer härnäst. */

export interface SetRef { exIdx: number; setIdx: number }
interface RestExercise extends SupersetExercise { exerciseId: string }
export interface JustDone { sets: SetRef[]; shape: string }

/** Set som gick från öppna till klara, den tryckta övningens först. Fler än ett bara i ett superset. */
export function justCompleted(before: readonly RestExercise[], after: readonly RestExercise[], tapped: number): SetRef[] {
  const refs = after.flatMap((e, exIdx) => e.setEntries.flatMap((s, setIdx) => s.completed && !before[exIdx].setEntries[setIdx].completed ? [{ exIdx, setIdx }] : []))
  return [...refs.filter(r => r.exIdx === tapped), ...refs.filter(r => r.exIdx !== tapped)]
}

/** Övningarna i ordning och hur många set var har. Ändras den pekar platserna i `JustDone` kanske på andra set. */
export function shapeKey(exercises: readonly RestExercise[]): string {
  return exercises.map(e => `${e.exerciseId}:${e.setEntries.length}`).join('|')
}

/** Seten som −1 och +1 får ändra. Testsetet är inte med: dess resultat räknades när det bockades. */
export function correctable(done: JustDone | null, exercises: readonly RestExercise[]): SetRef[] {
  if (!done || done.shape !== shapeKey(exercises)) return []
  return done.sets.filter(({ exIdx, setIdx }) => {
    const set = exercises[exIdx].setEntries[setIdx]
    return set.completed && !set.calibration
  })
}

/**
 * Härnäst: panelens set, eller passets första öppna när det redan är klart. I ett superset en rad per övning som har set kvar.
 * Inget när panelens övning saknar set: där väntar + Set, inte ett set i en annan övning.
 */
export function nextUp(exercises: readonly RestExercise[], current: SetRef): SetRef[] {
  const firstOpen = (exIdx: number) => exercises[exIdx].setEntries.findIndex(s => !s.completed)
  const set = exercises[current.exIdx]?.setEntries[current.setIdx]
  if (exercises[current.exIdx]?.setEntries.length === 0) return []
  const exIdx = set && !set.completed ? current.exIdx : exercises.findIndex(e => e.setEntries.some(s => !s.completed))
  if (exIdx === -1) return []
  const setIdx = exIdx === current.exIdx && set && !set.completed ? current.setIdx : firstOpen(exIdx)
  return supersetGroup(exercises, exIdx)
    .map(i => i === exIdx ? { exIdx, setIdx } : { exIdx: i, setIdx: firstOpen(i) })
    .filter(r => r.setIdx !== -1)
}
