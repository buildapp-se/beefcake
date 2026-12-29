import type { ActiveSetEntry, SetEntry } from '../models'
import { daysBetween } from './date'
import { nextStep, workSets } from './progression'
import { barWeightFor } from './plates'

/**
 * Dagens pass: vilka set som är ifyllda från start, "Vikter i dag" och regeln att en ändring
 * gäller alla set som är kvar. Rena funktioner, loggvyn äger tillståndet.
 */

/** Del av de vanliga vikterna, eller 'step': minsta steget upp på varje övning. */
export type DayLoad = number | 'step'
/** Det som `?load=` tar emot, från förslaget på Hem. I loggvyn går vikterna i steg, se stepLoad */
export const DAY_LOADS: readonly DayLoad[] = [0.7, 0.8, 0.9, 1, 'step']

export interface LastPerformance {
  date: string
  setEntries: SetEntry[]
  notes?: string
  /** Kördes i samma program som passet som öppnas */
  sameProgram?: boolean
  /** Senaste passet med vanliga vikter, när `setEntries` kommer från ett lättare pass */
  usual?: SetEntry[]
}

export const isWorkSet = (s: ActiveSetEntry): boolean => s.type !== 'warmup'
export const isOpenWorkSet = (s: ActiveSetEntry): boolean => !s.completed && isWorkSet(s) && !s.calibration

/** Setet som det sparas i passet: utkastets fält (bockat, grundvärde) faller bort, uppvärmningen märks. */
export function savedSet(s: ActiveSetEntry): SetEntry {
  return {
    sets: s.sets || 1,
    reps: s.reps || 10,
    weight: s.weight || 0,
    ...(s.rpe ? { rpe: s.rpe } : {}),
    ...(s.calibration ? { calibration: true } : {}),
    ...(s.type === 'warmup' ? { warmup: true } : {})
  }
}

/** Arbetsseten som en rad per set, utan uppvärmning: raderna ur Excel-arket har sets: 3. */
export function expandedWorkSets(sets: readonly SetEntry[], bodyweight = false): SetEntry[] {
  return workSets(sets.filter(s => !s.warmup), bodyweight).flatMap(s => Array.from({ length: s.sets || 1 }, () => ({ ...s, sets: 1 })))
}

/** Programmets förval ur ett pass: antalet set, och första arbetssetets reps och vikt. Raderna ur loggvyn är ett set var. */
export function programSet(sets: readonly SetEntry[], bodyweight = false): SetEntry | undefined {
  const work = expandedWorkSets(sets, bodyweight)
  return work.length > 0 ? { sets: work.length, reps: work[0].reps, weight: work[0].weight } : undefined
}

const planned = (weight: number, reps: number, base = weight): ActiveSetEntry =>
  ({ sets: 1, reps, weight, completed: false, type: 'normal', base: { weight: base, reps } })

/**
 * Seten ett pass börjar med: förra gången i samma program, annars programmets egna vikter (ett nytt
 * lättare program ska inte få ett annat programs tunga vikter), annars förra gången i vilket som helst.
 */
export function plannedSets(last: LastPerformance | null | undefined, programDefault?: SetEntry, bodyweight = false): ActiveSetEntry[] {
  const fromProgram = () => programDefault
    ? Array.from({ length: Math.max(1, programDefault.sets) }, () => planned(programDefault.weight, programDefault.reps || 10))
    : []
  const work = expandedWorkSets(last?.setEntries ?? [], bodyweight)
  if (!last || work.length === 0) return fromProgram()
  if (!last.sameProgram && programDefault && programDefault.weight > 0) return fromProgram()
  const usual = last.usual ? expandedWorkSets(last.usual, bodyweight) : []
  return work.map((s, i) => planned(s.weight, s.reps, (usual[i] ?? usual[usual.length - 1] ?? s).weight))
}

/**
 * Förra gången som en enda rad, till snabbloggningen: "3 × 8 × 60 kg". Första setets vikt, och lägsta
 * antalet reps när seten skilde sig, så att en orörd rad inte lovar mer än du gjorde.
 */
export function quickSet(last: LastPerformance | null | undefined, programDefault?: SetEntry, bodyweight = false): SetEntry {
  return quickSummary(plannedSets(last, programDefault, bodyweight))
}

export function quickSummary(sets: readonly SetEntry[]): SetEntry {
  return sets.length > 0
    ? { sets: sets.length, reps: Math.min(...sets.map(s => s.reps)), weight: sets[0].weight }
    : { sets: 3, reps: 10, weight: 0 }
}

/**
 * Snabbloggningens rad tillbaka till övningens set. Bara det som ändrats på raden skrivs, så set som
 * redan är ifyllda behåller sina egna tal, sin RPE och sin uppvärmning.
 */
export function quickSets(sets: readonly ActiveSetEntry[], row: SetEntry): ActiveSetEntry[] {
  const work = sets.filter(isWorkSet)
  const shown = quickSummary(work)
  return [
    ...sets.filter(s => !isWorkSet(s)),
    ...Array.from({ length: row.sets }, (_, i) => {
      const set = work[i] ?? { sets: 1, reps: work[work.length - 1]?.reps ?? row.reps, weight: work[work.length - 1]?.weight ?? row.weight }
      return { ...set, ...(row.reps !== shown.reps ? { reps: row.reps } : {}), ...(row.weight !== shown.weight ? { weight: row.weight } : {}) }
    })
  ]
}

export interface LoadRules { step: number; barWeight: number | null; bodyweight: boolean }

export function loadRules(step: number, exercise?: { equipment?: string; barWeight?: number; kind?: string }): LoadRules {
  return { step, barWeight: barWeightFor(exercise?.equipment, exercise?.barWeight), bodyweight: exercise?.kind === 'bodyweight' }
}

/** Närmaste vikt som går att lasta, aldrig under tom stång. */
function loadable(weight: number, { step, barWeight }: LoadRules): number {
  const floor = barWeight ?? 0
  return Math.round((floor + Math.max(0, Math.round((weight - floor) / step)) * step) * 100) / 100
}

/**
 * "Vikter i dag", alltid räknat från grundvikten så att valen inte staplas. Klara set, uppvärmning,
 * testset och vikter du satt för hand (utan `base`) rörs inte.
 */
export function applyDayLoad(set: ActiveSetEntry, load: DayLoad, rules: LoadRules): ActiveSetEntry {
  const { base } = set
  if (!base || !isOpenWorkSet(set)) return set
  if (base.weight === 0) {
    return rules.bodyweight ? { ...set, weight: 0, reps: load === 'step' ? nextStep(base, rules.step).reps : base.reps } : set
  }
  if (load === 'step') return { ...set, weight: nextStep(base, rules.step).weight }
  return { ...set, weight: load === 1 ? base.weight : (load < 1 ? Math.min : Math.max)(base.weight, loadable(base.weight * load, rules)) }
}

/** Ett steg lättare eller tyngre, från halva vikten till 20 % över. Räknat i hela procent, annars driver decimalerna. */
export function stepLoad(load: DayLoad, percent: number): number {
  const now = load === 'step' ? 100 : Math.round(load * 100)
  return Math.min(120, Math.max(50, now + percent)) / 100
}

/** Ändrar ett set. `all`: övningens alla kvarvarande arbetsset får samma värde, klara set aldrig. */
export function changeSets(sets: readonly ActiveSetEntry[], setIdx: number, patch: { weight?: number; reps?: number }, all: boolean): ActiveSetEntry[] {
  const edited = sets[setIdx]
  const spread = all && !!edited && isOpenWorkSet(edited)
  return sets.map((s, i) => {
    if (i !== setIdx && !(spread && isOpenWorkSet(s))) return s
    const { base, ...rest } = s
    if (patch.weight !== undefined) return { ...rest, ...patch }
    return { ...rest, ...patch, ...(base ? { base: { ...base, reps: patch.reps ?? base.reps } } : {}) }
  })
}

/** Blev set som hade olika värden lika? Då ska ändringen gå att ångra. */
export function flattened(before: readonly ActiveSetEntry[], after: readonly ActiveSetEntry[], field: 'weight' | 'reps'): boolean {
  const open = before.flatMap((s, i) => isOpenWorkSet(s) ? [i] : [])
  return new Set(open.map(i => before[i][field])).size > 1 && new Set(open.map(i => after[i]?.[field])).size === 1
}

/** Dagar sedan programmet kördes, null om det aldrig körts. */
export function programGap(sessions: readonly { templateName: string; date: string; cardio?: unknown }[], name: string, today: string): number | null {
  const key = name.trim().toLowerCase()
  const last = sessions.reduce((max, s) => !s.cardio && s.date <= today && s.date > max && s.templateName.trim().toLowerCase() === key ? s.date : max, '')
  return last ? daysBetween(last, today) : null
}

/** Förslaget efter ett uppehåll. Gränserna är egna val utan källa. */
export function comebackLoad(gap: number | null): 0.7 | 0.8 | 0.9 | null {
  if (gap === null || gap < 14) return null
  return gap < 28 ? 0.9 : gap < 56 ? 0.8 : 0.7
}

export const loadPercent = (load: number): number => Math.round((1 - load) * 100)
