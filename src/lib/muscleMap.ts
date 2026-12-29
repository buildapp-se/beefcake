import type { Exercise, Session } from '../models'
import { daysBackISO, daysBetween } from './date'

/** Appens muskelgrupp för varje muskel på figuren (src/data/bodyFigure.ts). Resten av kroppen är alltid neutral. */
export const FIGURE_GROUPS: Record<string, string> = {
  chest: 'Bröst',
  deltoids: 'Axlar',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearm: 'Underarmar',
  abs: 'Mage', obliques: 'Mage',
  'upper-back': 'Rygg', trapezius: 'Rygg',
  quadriceps: 'Ben', adductors: 'Ben', tibialis: 'Ben', calves: 'Ben',
  hamstring: 'Bakre kedjan', gluteal: 'Bakre kedjan', 'lower-back': 'Bakre kedjan'
}

const ON_FIGURE = new Set(Object.values(FIGURE_GROUPS))

export interface MuscleStatus {
  muscleGroup: string
  /** Set de senaste sju dagarna, i dag inräknad */
  sets: number
  /** Dagar sedan gruppen senast tränades, över alla pass */
  daysSince: number
  /** Veckans övningar, flest set först. `linked` är falskt när övningen inte finns i katalogen. */
  exercises: { id: string; name: string; sets: number; linked: boolean }[]
}

/**
 * Varje muskelgrupp som tränats någon gång: flest set först, sedan de utan set med längst väntan först.
 * Set räknas som i getWeeklyHardSetsPerMuscleGroup. Kondition och Övrigt finns inte på figuren och är bara med när de har set.
 */
export function muscleMap(sessions: Session[], exercises: Exercise[], today: string): MuscleStatus[] {
  const from = daysBackISO(today, 6)
  const catalogue = new Map(exercises.map(e => [e.id, e]))
  const groups = new Map<string, { sets: number; last: string; exercises: Map<string, MuscleStatus['exercises'][number]> }>()

  for (const session of sessions) {
    if (session.date > today) continue
    for (const done of session.exercises) {
      const sets = done.setEntries.reduce((sum, set) => sum + (set.sets || 1), 0)
      if (sets === 0) continue
      const known = catalogue.get(done.exerciseId)
      const name = known?.muscleGroup || 'Övrigt'
      let group = groups.get(name)
      if (!group) groups.set(name, group = { sets: 0, last: session.date, exercises: new Map() })
      if (session.date > group.last) group.last = session.date
      if (session.date < from) continue
      group.sets += sets
      const row = group.exercises.get(done.exerciseId)
      if (row) row.sets += sets
      else group.exercises.set(done.exerciseId, { id: done.exerciseId, name: known?.name ?? done.exerciseName, sets, linked: !!known })
    }
  }

  return [...groups]
    .map(([muscleGroup, g]) => ({
      muscleGroup,
      sets: g.sets,
      daysSince: daysBetween(g.last, today),
      exercises: [...g.exercises.values()].sort((a, b) => b.sets - a.sets)
    }))
    .filter(g => g.sets > 0 || ON_FIGURE.has(g.muscleGroup))
    .sort((a, b) => b.sets - a.sets || b.daysSince - a.daysSince || a.muscleGroup.localeCompare(b.muscleGroup, 'sv'))
}

/** Gruppen på figuren som väntat längst, 7 till 56 dagar. Äldre än så är något man slutat med, inte glömt. */
export function longestWait(groups: MuscleStatus[]): MuscleStatus | null {
  return groups
    .filter(g => ON_FIGURE.has(g.muscleGroup) && g.daysSince >= 7 && g.daysSince <= 56)
    .reduce<MuscleStatus | null>((longest, g) => longest && longest.daysSince >= g.daysSince ? longest : g, null)
}
