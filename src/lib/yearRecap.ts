/**
 * Ditt träningsår: allt som sidan /aret och raden på Hem räknar ut. Bara läsning, inga
 * skrivningar. Volym och kedja räknas av volume.ts och streak.ts.
 */
import type { Exercise, Session, SetEntry } from '../models'
import { epley1RM } from './exerciseMetrics'
import { longestChain, type Chain } from './streak'
import { exercisesVolume, perSideIds, type PerSideIds } from './volume'

/** Raden på Hem kräver så många pass: under det är ett helt år inte mycket att visa upp. */
export const HOME_MIN_SESSIONS = 10

/** Fullvuxen savannelefanttjure, snittvikt i kg (Larramendi 2016, via Wikipedia, kontrollerat 2026-12-29). */
export const ELEPHANT_KG = 6000

/** Färre träningsdagar än så är för lite för att kalla en skillnad utveckling. */
const MIN_GROWTH_DAYS = 3
const TOP = 3

export interface LiftSet { weight: number; reps: number; date: string }
/** `linked` är falskt när övningen är borta ur katalogen: då finns ingen övningssida att gå till. */
interface RecapExercise { id: string; name: string; linked: boolean }
export interface Growth extends RecapExercise { from: LiftSet; to: LiftSet; gain: number }
export interface TopExercise extends RecapExercise { days: number }
export interface Totals { workouts: number; days: number; volume: number }
interface GroupSets { name: string; sets: number }

export interface YearRecap extends Totals {
  year: number
  /** Året pågår: siffrorna gäller till och med i dag, och jämförelsen samma datum förra året. */
  ongoing: boolean
  sets: number
  reps: number
  cardio: { workouts: number; minutes: number; km: number } | null
  chain: Chain | null
  growth: Growth[]
  mostTrained: TopExercise[]
  /** Pass per månad, januari först. */
  months: number[]
  groups: { most: GroupSets; least: GroupSets } | null
  previous: Totals | null
}

/** Året raden på Hem gäller, eller null utanför 15 december till 31 januari. */
export function recapYearForHome(todayISO: string): number | null {
  const year = Number(todayISO.slice(0, 4))
  const day = todayISO.slice(5)
  if (day >= '12-15') return year
  return day <= '01-31' ? year - 1 : null
}

/** Årets pass. Ett pass daterat i framtiden har inte hänt än och räknas inte. */
export function sessionsInYear<T extends { date: string }>(sessions: readonly T[], year: number, todayISO: string): T[] {
  return sessions.filter(s => s.date.startsWith(`${year}-`) && s.date <= todayISO)
}

/** Åren som går att öppna, nyast först. */
export function recapYears(sessions: readonly { date: string }[], todayISO: string): number[] {
  const years = new Set(sessions.filter(s => s.date && s.date <= todayISO).map(s => Number(s.date.slice(0, 4))))
  return Array.from(years).sort((a, b) => b - a)
}

/** Det valda året om det finns, annars i år (i januari förra året), annars det senaste med pass. */
export function chooseRecapYear(requested: string | null, years: readonly number[], todayISO: string): number | null {
  const current = Number(todayISO.slice(0, 4))
  const preferred = todayISO.slice(5, 7) === '01' ? [current - 1, current] : [current]
  return [Number(requested), ...preferred].find(y => years.includes(y)) ?? years[0] ?? null
}

/** "2,5" under tio, "42" från tio. null när volymen inte räcker till en hel elefant. */
export function elephants(volume: number): number | null {
  const n = volume / ELEPHANT_KG
  if (n < 1) return null
  const oneDecimal = Math.round(n * 10) / 10
  return oneDecimal < 10 ? oneDecimal : Math.round(n)
}

export function yearTotals(sessions: readonly Session[], perSide: PerSideIds): Totals {
  return {
    workouts: sessions.length,
    days: new Set(sessions.map(s => s.date)).size,
    volume: sessions.reduce((sum, s) => sum + exercisesVolume(s.exercises, perSide), 0)
  }
}

// Excel-historiken bär "3 × 12" som en rad med sets: 3
const countSets = (entries: readonly SetEntry[]) => entries.reduce((n, s) => n + (s.sets ?? 1), 0)

const oneRM = (s: { weight: number; reps: number }) => epley1RM(s.weight, s.reps) ?? 0

interface Trained { name: string; days: Set<string>; sets: number; unweighted: number; baseline: LiftSet | null; best: LiftSet | null }

/** Årets pass per övning. `sessions` äldst först, så första träffen är årets första. */
function trainedExercises(sessions: readonly Session[]): Map<string, Trained> {
  const map = new Map<string, Trained>()
  for (const s of sessions) {
    for (const e of s.exercises) {
      if (e.setEntries.length === 0) continue
      const t = map.get(e.exerciseId) ?? { name: '', days: new Set<string>(), sets: 0, unweighted: 0, baseline: null, best: null }
      map.set(e.exerciseId, t)
      t.name = e.exerciseName
      t.days.add(s.date)
      t.sets += countSets(e.setEntries)
      t.unweighted += countSets(e.setEntries.filter(set => set.weight === 0))
      for (const set of e.setEntries) {
        const lift = { weight: set.weight, reps: set.reps, date: s.date }
        if (set.warmup || oneRM(lift) === 0) continue
        if (!t.best || oneRM(lift) > oneRM(t.best)) t.best = lift
        // Ett pass kört lättare med flit är ingen startpunkt: allt efteråt hade sett ut som framsteg
        if (s.level) continue
        if (!t.baseline || (t.baseline.date === s.date && oneRM(lift) > oneRM(t.baseline))) t.baseline = lift
      }
    }
  }
  return map
}

export function yearRecap(year: number, allSessions: readonly Session[], exercises: readonly Exercise[], todayISO: string): YearRecap {
  const sessions = sessionsInYear(allSessions, year, todayISO).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  const perSide = perSideIds(exercises)
  const catalogue = new Map(exercises.map(e => [e.id, e]))
  const ongoing = todayISO.startsWith(`${year}-`)
  const entries = sessions.flatMap(s => s.exercises.flatMap(e => e.setEntries))

  const trained = Array.from(trainedExercises(sessions), ([id, t]) => {
    const known = catalogue.get(id)
    return { ...t, id, kind: known?.kind, name: known?.name ?? t.name, linked: known !== undefined }
  })
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'sv')

  const growth = trained.flatMap(({ id, name, linked, kind, days, sets, unweighted, baseline, best }): Growth[] => {
    // Kroppsvikt, tid och distans har inte lyft vikt i kg-fältet (Excel-raderna bär kroppsvikten 70)
    if ((kind && kind !== 'weight') || days.size < MIN_GROWTH_DAYS || !baseline || !best) return []
    // Mest kört utan vikt: Benlyft mage 2024 har 31 rader på 0 kg och en på 70, kroppsvikten, som såg ut som en rekordökning
    if (unweighted * 2 > sets) return []
    // Avrundat, så lika ökningar inte sorteras efter flyttalsbrus
    const gain = Math.round((oneRM(best) / oneRM(baseline) - 1) * 10_000) / 10_000
    return gain > 0 && best.date > baseline.date ? [{ id, name, linked, from: baseline, to: best, gain }] : []
  }).sort((a, b) => b.gain - a.gain || byName(a, b)).slice(0, TOP)

  const mostTrained = [...trained]
    .sort((a, b) => b.days.size - a.days.size || b.sets - a.sets || byName(a, b))
    .slice(0, TOP)
    .map(({ id, name, linked, days }) => ({ id, name, linked, days: days.size }))

  const groupSets = new Map<string, number>()
  for (const t of trained) {
    const group = catalogue.get(t.id)?.muscleGroup
    if (group && group !== 'Övrigt' && group !== 'Kondition') groupSets.set(group, (groupSets.get(group) ?? 0) + t.sets)
  }
  const groups = Array.from(groupSets, ([name, sets]) => ({ name, sets })).sort((a, b) => b.sets - a.sets || byName(a, b))

  const months = Array<number>(12).fill(0)
  for (const s of sessions) months[Number(s.date.slice(5, 7)) - 1] += 1

  const cardio = sessions.flatMap(s => s.cardio ? [s.cardio] : [])
  // Strängjämförelse: den 29 februari blir "till och med 29 feb" också ett år utan den dagen
  const previous = yearTotals(sessionsInYear(allSessions, year - 1, ongoing ? `${year - 1}${todayISO.slice(4)}` : todayISO), perSide)

  return {
    ...yearTotals(sessions, perSide),
    year,
    ongoing,
    sets: countSets(entries),
    reps: entries.reduce((n, s) => n + (s.sets ?? 1) * s.reps, 0),
    cardio: cardio.length > 0
      ? { workouts: cardio.length, minutes: cardio.reduce((n, c) => n + c.minutes, 0), km: cardio.reduce((n, c) => n + (c.km ?? 0), 0) }
      : null,
    chain: longestChain(sessions.filter(s => !s.cardio).map(s => s.date), sessions.filter(s => s.cardio).map(s => s.date)),
    growth,
    mostTrained,
    months,
    groups: groups.length > 1 && groups[0].sets > groups[groups.length - 1].sets ? { most: groups[0], least: groups[groups.length - 1] } : null,
    previous: previous.workouts > 0 ? previous : null
  }
}

const SEEN_KEY = 'beefcake-year-recap-seen'

/** Året vars genomgång redan öppnats på den här enheten. Blockerat localStorage: raden visas igen, inget annat. */
export function seenRecapYear(): number | null {
  try { return Number(localStorage.getItem(SEEN_KEY)) || null } catch { return null }
}

export function markRecapSeen(year: number): void {
  try { localStorage.setItem(SEEN_KEY, String(year)) } catch { /* se seenRecapYear */ }
}
