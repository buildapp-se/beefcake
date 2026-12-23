/**
 * Volymberäkning på ett ställe. Formeln fanns i nio kopior i sex filer, vilket är
 * så en regel som "vikt 0 räknas inte" tappas bort i en av dem.
 */

interface VolumeSet {
  sets?: number
  reps: number
  weight: number
}

/** Id på de ensidiga övningarna (Exercise.perSide): reps gäller en sida, volymen båda. */
export type PerSideIds = ReadonlySet<string>

export function perSideIds(exercises: readonly { id: string; perSide?: boolean }[]): PerSideIds {
  return new Set(exercises.filter(e => e.perSide).map(e => e.id))
}

/** Vikt 0 betyder kroppsvikt eller kondition och ger ingen tonnagevolym. */
export function setVolume(set: VolumeSet, perSide = false): number {
  return set.weight > 0 ? (set.sets ?? 1) * set.reps * set.weight * (perSide ? 2 : 1) : 0
}

export function setsVolume(sets: VolumeSet[], perSide = false): number {
  return sets.reduce((sum, set) => sum + setVolume(set, perSide), 0)
}

export function exercisesVolume(exercises: { exerciseId: string; setEntries: VolumeSet[] }[], perSide: PerSideIds): number {
  return exercises.reduce((sum, e) => sum + setsVolume(e.setEntries, perSide.has(e.exerciseId)), 0)
}

/**
 * Volymen för en historikrad. Det sparade fältet är alltid utan dubbling, så en övning kan
 * bli ensidig (eller sluta vara det) utan att någon sparad rad skrivs om.
 */
export function historyVolume(row: { exerciseId: string; volume: number }, perSide: PerSideIds): number {
  return perSide.has(row.exerciseId) ? row.volume * 2 : row.volume
}
