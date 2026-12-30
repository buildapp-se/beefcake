import type { PartnerExercise, SetEntry, TrainingPartner } from '../models'

/**
 * Träna två: vems tur det är vid stången. Ett partnerset finns först när någon tryckt på "Julia klar",
 * aldrig för att ägaren gick vidare. Räknas per övning, inte per kort: samma övning kan ligga på två.
 */

const map = (p: TrainingPartner, change: (e: PartnerExercise) => PartnerExercise): TrainingPartner => ({ ...p, exercises: p.exercises.map(change) })

/** Partnerns set på tur i övningen, undefined när alla är gjorda. */
export const currentSet = (e: PartnerExercise): SetEntry | undefined => e.planned[e.done.length]

/** Vikten som ägarens skivor paras med: setet på tur, annars det sista. */
export const barPartnerWeight = (e: PartnerExercise): number => (currentSet(e) ?? e.done[e.done.length - 1]).weight

/** Ägaren bockade ett set i övningarna: partnern är på tur i dem hen också kör och har set kvar i. Tom lista: ingens tur. */
export function startTurn(p: TrainingPartner, exerciseIds: readonly string[]): TrainingPartner {
  return map(p, ({ up: _up, undo: _undo, ...e }) => exerciseIds.includes(e.exerciseId) && currentSet(e) ? { ...e, up: true } : e)
}

/** Partnerns set är gjorda. Har ägaren inga egna set kvar i övningen fortsätter partnern med sitt nästa. */
export function finishTurn(p: TrainingPartner, ownerHasSetsLeft: (exerciseId: string) => boolean): TrainingPartner {
  return map(p, ({ up, undo: _undo, ...e }) => {
    const set = up && currentSet(e)
    if (!set) return e
    const next: PartnerExercise = { ...e, done: [...e.done, set], undo: true }
    return currentSet(next) && !ownerHasSetsLeft(e.exerciseId) ? { ...next, up: true } : next
  })
}

export function undoTurn(p: TrainingPartner): TrainingPartner {
  return map(p, ({ up: _up, undo, ...e }) => undo ? { ...e, done: e.done.slice(0, -1), up: true } : e)
}

/** Ett ändrat värde gäller setet på tur och resten av övningens, aldrig gjorda set. */
export function changePartnerSet(p: TrainingPartner, exerciseId: string, patch: { weight?: number; reps?: number }): TrainingPartner {
  return map(p, e => e.exerciseId === exerciseId ? { ...e, planned: e.planned.map((s, i) => i < e.done.length ? s : { ...s, ...patch }) } : e)
}

/**
 * Rutans rader blir partnerns övningar. Gjorda set ligger alltid kvar, också i en övning som bockas ur
 * eller inte längre finns i passet.
 */
export function planPartner(name: string, rows: readonly { exerciseId: string; exerciseName: string; set: SetEntry | null }[], before: TrainingPartner | null): TrainingPartner {
  const old = before?.exercises ?? []
  const gone = old.filter(e => e.done.length > 0 && !rows.some(r => r.exerciseId === e.exerciseId))
  return { name, exercises: [...rows.flatMap(({ exerciseId, exerciseName, set }) => {
    const { done = [], up, undo } = old.find(e => e.exerciseId === exerciseId) ?? {}
    if (!set && done.length === 0) return []
    const left = set ? Array.from({ length: Math.max(0, set.sets - done.length) }, () => ({ ...set, sets: 1 })) : []
    return [{ exerciseId, exerciseName, planned: [...done, ...left], done, ...(up && left.length > 0 ? { up } : {}), ...(undo ? { undo } : {}) }]
  }), ...gone] }
}

/** "Julias", men "Lars". */
export const possessive = (name: string): string => /[sxz]$/i.test(name) ? name : `${name}s`
