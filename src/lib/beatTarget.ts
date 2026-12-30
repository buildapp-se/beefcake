import type { ExerciseKind } from '../models'
import type { DayLoad } from './dayPlan'
import { daysBackISO } from './date'
import { formatSet, formatWeight } from './format'

/**
 * "Slå dig själv": vad som krävs i dag för att slå övningens bästa set de senaste tolv veckorna.
 * Bästa betyder flest reps på vikten eller tyngre, och att slå är alltid fler reps, aldrig lika många.
 */

/** Tolv veckor. Eget val utan källa: kort nog att målet ligger inom räckhåll efter ett uppehåll. */
export const WINDOW_DAYS = 84
/** Ett mål längre bort än så är ingen hjälp i dag. Eget val. */
const MAX_REPS_AWAY = 3
/** Under 80 % av den lättaste vikten som räknas är setet en uppvärmning, inget att slå. Eget val. */
const NEAR = 0.8

interface BeatSet { weight: number; reps: number; completed?: boolean; type?: string; warmup?: boolean; calibration?: boolean }
interface HistoryRow { date: string; setEntries: readonly BeatSet[] }

export interface BeatContext {
  /** Övningens historik, utan passet som bedöms */
  rows: readonly HistoryRow[]
  /** Passets datum: senare pass räknas inte i fönstret, bara mot "någonsin" */
  date: string
  kind?: ExerciseKind
  /** Ett lättare pass ska inte pressas */
  dayLoad?: DayLoad | number
}

export interface Win { weight: number; reps: number; ever: boolean }
export type BeatTarget =
  | { state: 'none' }
  | { state: 'target'; reps: number }
  | { state: 'heaviest'; weight: number }
  | ({ state: 'beaten' } & Win)

export const isWarmup = (s: BeatSet) => s.warmup === true || s.type === 'warmup'

const mostReps = (sets: readonly BeatSet[], weight: number): number =>
  sets.reduce((max, s) => s.weight >= weight && !isWarmup(s) ? Math.max(max, s.reps) : max, 0)

/** Flest reps på vikten eller tyngre mellan datumen, 0 när det aldrig gjorts. */
export function bestReps(rows: readonly HistoryRow[], weight: number, fromISO: string, toISO: string): number {
  return rows.reduce((max, r) => r.date >= fromISO && r.date <= toISO ? Math.max(max, mostReps(r.setEntries, weight)) : max, 0)
}

/** Flest reps i fönstret, eller null när setet eller övningen inte har något att slå. */
function windowBest(set: BeatSet, { rows, date, kind, dayLoad }: BeatContext): number | null {
  if (isWarmup(set) || kind === 'time' || kind === 'distance' || (set.weight <= 0 && kind !== 'bodyweight')) return null
  if (typeof dayLoad === 'number' && dayLoad < 1) return null
  const from = daysBackISO(date, WINDOW_DAYS)
  if (bestReps(rows, 0, from, date) === 0) return null
  const best = bestReps(rows, set.weight, from, date)
  // 20 kg × 13 är inte ditt bästa för att du bara gjort 12 på 60. Kroppsvikt undantas: Excel har 70 där det i dag står 0
  const near = kind === 'bodyweight' || rows.some(r => r.date >= from && r.date <= date
    && r.setEntries.some(s => !isWarmup(s) && s.reps > 0 && s.weight >= set.weight && s.weight * NEAR <= set.weight))
  return best > 0 && !near ? null : best
}

// Excel-raderna för kroppsviktsövningar bär kroppsvikten som vikt, så "någonsin" går inte att lita på där
const win = ({ weight, reps }: BeatSet, { rows, kind }: BeatContext): Win =>
  ({ weight, reps, ever: kind !== 'bodyweight' && reps > bestReps(rows, weight, '', '9999-12-31') })

/** Slår setet både fönstret och dagens andra bockade set i `today`? Annars null. */
export function winOf(set: BeatSet, today: readonly BeatSet[], ctx: BeatContext): Win | null {
  const best = windowBest(set, ctx)
  if (best === null || set.reps <= Math.max(best, mostReps(today.filter(s => s.completed), set.weight))) return null
  return win(set, ctx)
}

/** Raden för setet på tur. `today` är övningens alla set i passet. */
export function beatTarget(set: BeatSet, today: readonly BeatSet[], ctx: BeatContext): BeatTarget {
  const best = set.calibration ? null : windowBest(set, ctx)
  if (best === null) return { state: 'none' }
  const top = today
    .filter(s => s.completed && !isWarmup(s) && s.weight >= set.weight)
    .sort((a, b) => b.reps - a.reps || b.weight - a.weight)[0]
  // Slaget i dag: målet höjs inte för nästa set
  if (top && top.reps > best) return { state: 'beaten', ...win(top, ctx) }
  if (set.completed) return { state: 'none' }
  if (best === 0) return { state: 'heaviest', weight: set.weight }
  return best + 1 - set.reps <= MAX_REPS_AWAY ? { state: 'target', reps: best + 1 } : { state: 'none' }
}

export function winText(w: Win): string {
  return `Ditt bästa ${w.ever ? 'någonsin' : 'på 12 veckor'}: ${formatSet(w)}`
}

export function beatTargetText(target: BeatTarget, perSide = false): string {
  switch (target.state) {
    case 'none': return ''
    case 'target': return `${target.reps} reps${perSide ? ' per sida' : ''} slår ditt bästa på 12 veckor`
    case 'heaviest': return `${formatWeight(target.weight)} kg är tyngst på 12 veckor`
    case 'beaten': return winText(target)
  }
}
