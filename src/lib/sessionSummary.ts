/**
 * Passöversikten direkt efter Slutför (sedan 2026-12-02): jämförelsen mot förra gången
 * samma program kördes, passets nya rekord och längden. Enda stället för de reglerna.
 */
import type { ExerciseKind } from '../models'
import { winOf } from './beatTarget'
import { localDateISO } from './date'
import { epley1RM } from './exerciseMetrics'
import { exercisesVolume, type PerSideIds } from './volume'

interface SummarySet { sets?: number; reps: number; weight: number; warmup?: boolean }
interface SummaryExercise { exerciseId: string; exerciseName: string; setEntries: SummarySet[] }
interface SummarySession { id: string; date: string; templateId: string; templateName: string; createdAt: string; exercises: SummaryExercise[]; cardio?: unknown; level?: number }

/** Senaste passet med samma program före det här. Fritt pass har inget program att jämföra med. */
export function previousSameProgram<T extends SummarySession>(session: SummarySession, sessions: readonly T[]): T | null {
  if (session.templateId === 'custom') return null
  const name = session.templateName.trim().toLowerCase()
  const earlier = sessions.filter(s => s.id !== session.id && !s.cardio && s.templateName.trim().toLowerCase() === name
    && (s.date < session.date || (s.date === session.date && s.createdAt < session.createdAt)))
  earlier.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  return earlier[0] ?? null
}

/** Volymen mot förra gången: skillnaden i kg, positiv när dagens pass är större. */
export function volumeChange(session: SummarySession, previous: SummarySession, perSide: PerSideIds): number {
  return exercisesVolume(session.exercises, perSide) - exercisesVolume(previous.exercises, perSide)
}

export interface SessionRecord { exerciseId: string; exerciseName: string; weight: number; reps: number }

/**
 * Övningar där passet slår allt tidigare: tyngre set eller bättre e1RM, samma regel som PR-märket
 * i loggvyn. Första gången en övning körs är inget rekord, det finns inget att slå.
 * `earlier` är övningarnas historik från andra pass.
 */
export function sessionRecords(session: SummarySession, earlier: readonly { exerciseId: string; setEntries: SummarySet[] }[]): SessionRecord[] {
  const records: SessionRecord[] = []
  for (const ex of session.exercises) {
    const before = earlier.filter(h => h.exerciseId === ex.exerciseId).flatMap(h => h.setEntries)
    if (before.length === 0) continue
    const maxWeight = Math.max(...before.map(s => s.weight))
    const maxE1RM = Math.max(...before.map(s => epley1RM(s.weight, s.reps) ?? 0))
    // Bästa rekordsetet: tyngst, sedan flest reps
    const best = ex.setEntries
      .filter(s => s.weight > 0 && (s.weight > maxWeight || (epley1RM(s.weight, s.reps) ?? 0) > maxE1RM))
      .sort((a, b) => b.weight - a.weight || b.reps - a.reps)[0]
    if (best) records.push({ exerciseId: ex.exerciseId, exerciseName: ex.exerciseName, weight: best.weight, reps: best.reps })
  }
  return records
}

/**
 * Övningar där passet slår de senaste tolv veckorna, samma regel som "Bäst" i loggvyn. `earlier` är
 * historiken från andra pass. Det som redan är rekord räknas inte upp en gång till.
 */
export function windowRecords(
  session: SummarySession,
  earlier: readonly { exerciseId: string; date: string; setEntries: SummarySet[] }[],
  records: readonly SessionRecord[],
  kindOf: (exerciseId: string) => ExerciseKind | undefined
): SessionRecord[] {
  return session.exercises.flatMap(ex => {
    if (records.some(r => r.exerciseId === ex.exerciseId)) return []
    const ctx = { rows: earlier.filter(h => h.exerciseId === ex.exerciseId), date: session.date, kind: kindOf(ex.exerciseId), dayLoad: session.level }
    const best = ex.setEntries.filter(s => winOf(s, [], ctx)).sort((a, b) => b.weight - a.weight || b.reps - a.reps)[0]
    return best ? [{ exerciseId: ex.exerciseId, exerciseName: ex.exerciseName, weight: best.weight, reps: best.reps }] : []
  })
}

const MAX_DURATION_MINUTES = 360

/**
 * Passets ungefärliga längd i hela minuter, från utkastets starttid till Slutför. undefined när
 * tiden inte säger något: ett pass som loggas i efterhand på ett annat datum (dagen det startade
 * räknas, så ett pass över midnatt får sin längd), ett utkast som legat
 * över natten (över sex timmar) eller en trasig starttid.
 */
export function durationMinutes(startTime: string, endMs: number, sessionDate: string, today: string): number | undefined {
  if (sessionDate !== today && sessionDate !== localDateISO(new Date(startTime))) return undefined
  const minutes = Math.round((endMs - Date.parse(startTime)) / 60_000)
  return minutes >= 1 && minutes <= MAX_DURATION_MINUTES ? minutes : undefined
}

/** "52 min" eller "1 h 5 min". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`
}
