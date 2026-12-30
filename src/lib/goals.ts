import type { Exercise, ExerciseGoal } from '../models'
import { WINDOW_DAYS, isWarmup } from './beatTarget'
import { daysBackISO } from './date'
import { epley1RM } from './exerciseMetrics'
import { formatSet, formatWeight } from './format'
import { EPLEY_MAX_REPS, stepFor, topSet } from './progression'

/**
 * "Dina mål": en vikt och ett antal reps per övning. Målet sparas på övningen, men om det är nått
 * räknas alltid ur historiken, så ett ändrat eller raderat pass rättar det av sig självt.
 */

/** Förslag bara i det du kör nu: minst tre träningsdagar på åtta veckor. Eget val utan källa. */
const SUGGEST_DAYS = 56
const SUGGEST_MIN_SESSIONS = 3
const MAX_SUGGESTIONS = 3
/** Nästa jämna vikt får vara högst 15 % tyngre, annars provas ett mindre steg. Eget val utan källa. */
const MAX_JUMP = 1.15
const ROUND_STEPS = [10, 5, 2.5]

export const MAX_GOAL_WEIGHT = 1000
export const MAX_GOAL_REPS = 100

interface GoalSet { weight: number; reps: number; sets?: number; type?: string; warmup?: boolean; calibration?: boolean }
export interface GoalRow { date: string; setEntries: readonly GoalSet[] }
export interface Lift { weight: number; reps: number }
export interface GoalSuggestion { exercise: Exercise; best: Lift; goal: Lift }
export interface GoalProgress {
  /** Dagen målet nåddes, null när det är öppet */
  reached: string | null
  best: Lift | null
  /** 0 till 100, en uppskattning (Epley): ritas som stapel, skrivs aldrig ut */
  percent: number
  /** "10 kg kvar", tomt när målet är nått eller inget set finns */
  left: string
}

const between = <T extends GoalRow>(rows: readonly T[], from: string, to: string) => rows.filter(r => r.date >= from && r.date <= to)
const workSetsOf = (rows: readonly GoalRow[]) => rows.flatMap(r => r.setEntries.filter(s => !isWarmup(s) && s.weight > 0 && s.reps > 0))
const meets = (s: Lift, goal: Lift) => s.weight >= goal.weight && s.reps >= goal.reps
// Över tio reps räknas som tio: annars ger epley1RM null och ett mål på 12 reps saknar stapel
const strength = (s: Lift) => epley1RM(s.weight, Math.min(s.reps, EPLEY_MAX_REPS)) ?? 0
const count = (sets: readonly GoalSet[]) => sets.reduce((n, s) => n + Math.max(1, s.sets ?? 1), 0)

/**
 * Första dagen målet klarades. Fönstret börjar tolv veckor före `since`: dialogen vägrar ett mål som
 * redan är klarat där, så ett sådant set är loggat eller rättat efteråt och räknas.
 */
export function reachedOn(rows: readonly GoalRow[], goal: ExerciseGoal, today: string): string | null {
  return between(rows, daysBackISO(goal.since, WINDOW_DAYS), today)
    .filter(r => workSetsOf([r]).some(s => meets(s, goal)))
    .reduce<string | null>((first, r) => first === null || r.date < first ? r.date : first, null)
}

export function goalProgress(rows: readonly GoalRow[], goal: ExerciseGoal, today: string): GoalProgress {
  // Fast start vid `since`: stapeln krymper aldrig för att tiden går
  const sets = workSetsOf(between(rows, daysBackISO(goal.since, WINDOW_DAYS), today))
  const reached = reachedOn(rows, goal, today)
  if (reached) return { reached, best: topSet(sets.filter(s => meets(s, goal))), percent: 100, left: '' }

  const percent = Math.min(99, Math.max(0, ...sets.map(strength)) / strength(goal) * 100)
  const repsLeft = (best: Lift) => `${goal.reps - best.reps} ${goal.reps - best.reps === 1 ? 'rep' : 'reps'} kvar`
  const kgLeft = (best: Lift) => `${formatWeight(goal.weight - best.weight)} kg`

  const heavy = sets.filter(s => s.weight >= goal.weight).sort((a, b) => b.reps - a.reps || b.weight - a.weight)[0]
  if (heavy) return { reached, best: heavy, percent, left: `${repsLeft(heavy)} på ${formatWeight(goal.weight)} kg` }
  const enough = topSet(sets.filter(s => s.reps >= goal.reps))
  if (enough) return { reached, best: enough, percent, left: `${kgLeft(enough)} kvar` }
  const top = topSet(sets)
  return { reached, best: top, percent, left: top ? `${kgLeft(top)} och ${repsLeft(top)}` : '' }
}

/** Mål som passet är först med att nå. `earlier` är historiken från andra pass. */
export function goalsReachedIn(
  session: { date: string; exercises: readonly { exerciseId: string; setEntries: readonly GoalSet[] }[] },
  exercises: readonly Exercise[],
  earlier: readonly (GoalRow & { exerciseId: string })[],
  today: string
): { exercise: Exercise; goal: ExerciseGoal }[] {
  return exercises.flatMap(exercise => {
    const { goal } = exercise
    if (!goal) return []
    const own = session.exercises.filter(e => e.exerciseId === exercise.id).map(e => ({ date: session.date, setEntries: e.setEntries }))
    const before = reachedOn(earlier.filter(h => h.exerciseId === exercise.id), goal, today)
    return reachedOn(own, goal, today) && !(before && before <= session.date) ? [{ exercise, goal }] : []
  })
}

/** Det senaste kvartalets pass, eller alla när övningen legat still längre än så. */
function basis(rows: readonly GoalRow[], today: string): readonly GoalRow[] {
  const recent = between(rows, daysBackISO(today, WINDOW_DAYS), today)
  return recent.length > 0 ? recent : between(rows, '', today)
}

/** Kroppsvikt, tid och distans har inget mål i kilo, inte heller det som mest körs på 0 kg (Excel bär kroppsvikten 70 där). */
export function canHaveGoal(exercise: Exercise, rows: readonly GoalRow[], today: string): boolean {
  if (exercise.kind && exercise.kind !== 'weight') return false
  const sets = basis(rows, today).flatMap(r => r.setEntries)
  return count(sets.filter(s => s.weight === 0)) * 2 <= count(sets)
}

/** Nästa jämna vikt över det tyngsta du lyfter nu, med samma reps. null utan ett enda viktset. */
export function nextGoal(exercise: Exercise, rows: readonly GoalRow[], today: string): { best: Lift; goal: Lift } | null {
  const sets = workSetsOf(basis(rows, today))
  const best = topSet(sets)
  if (!best) return null
  const even = ROUND_STEPS.map(step => (Math.floor(best.weight / step) + 1) * step).find(w => w <= best.weight * MAX_JUMP)
  // Testsetet kördes till max och är inte dina vanliga reps
  const usual = topSet(sets.filter(s => s.weight === best.weight && !s.calibration))
  return {
    best,
    goal: { weight: even ?? Math.round((best.weight + stepFor(exercise.equipment, exercise.name)) * 100) / 100, reps: (usual ?? best).reps }
  }
}

export function goalSuggestions(exercises: readonly Exercise[], history: ReadonlyMap<string, readonly GoalRow[]>, today: string): GoalSuggestion[] {
  const from = daysBackISO(today, SUGGEST_DAYS)
  return exercises.flatMap(exercise => {
    const rows = history.get(exercise.id) ?? []
    const days = new Set(between(rows, from, today).map(r => r.date)).size
    if (exercise.goal || days < SUGGEST_MIN_SESSIONS || !canHaveGoal(exercise, rows, today)) return []
    const next = nextGoal(exercise, rows, today)
    return next ? [{ exercise, days, ...next }] : []
  })
    .sort((a, b) => b.days - a.days || b.best.weight - a.best.weight || a.exercise.name.localeCompare(b.exercise.name, 'sv'))
    .slice(0, MAX_SUGGESTIONS)
    .map(({ exercise, best, goal }) => ({ exercise, best, goal }))
}

/** Dagen målet redan klarats de senaste tolv veckorna. Ett äldre bästa får bli mål igen. */
export function alreadyMet(rows: readonly GoalRow[], goal: Lift, today: string): string | null {
  return reachedOn(rows, { ...goal, since: today }, today)
}

export function goalText(goal: Lift, perSide = false): string {
  return `${formatSet(goal)}${perSide ? ' per sida' : ''}`
}

export function groupByExercise<T extends { exerciseId: string }>(history: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const h of history) {
    const rows = map.get(h.exerciseId)
    if (rows) rows.push(h)
    else map.set(h.exerciseId, [h])
  }
  return map
}

const HIDDEN_KEY = 'beefcake-goal-hints-hidden'

/** Blockerat localStorage: förslagen visas igen, inget annat. */
export function goalHintsHidden(): boolean {
  try { return localStorage.getItem(HIDDEN_KEY) === '1' } catch { return false }
}

export function hideGoalHints(): void {
  try { localStorage.setItem(HIDDEN_KEY, '1') } catch { /* se goalHintsHidden */ }
}
