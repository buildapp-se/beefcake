import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { DayLoad } from '../lib/dayPlan'

export type ExerciseKind = 'weight' | 'bodyweight' | 'time' | 'distance'

export interface Exercise {
  id: string
  name: string
  kind?: ExerciseKind
  muscleGroup?: string
  equipment?: string
  /** Höjningsförslaget mot platå, se src/lib/progression.ts. Följer med kontot i snapshoten. Sedan 2026-10-06. */
  progression?: ExerciseProgression
  /** Egen stångvikt i kg (damstång 15, trap bar 25), går före utrustningens stång i src/lib/plates.ts. Sedan 2026-12-02. */
  barWeight?: number
  /** Egen vilotid i sekunder: vilotimern startar med den i stället för enhetens snabbval. Sedan 2026-12-02. */
  restSeconds?: number
  /** Ensidig övning (utfall, enarmsrodd): reps gäller en sida och volymen dubblas, se src/lib/volume.ts. Sedan 2026-12-23. */
  perSide?: boolean
  /** Målet i övningen, se src/lib/goals.ts. Om det är nått räknas ur historiken och sparas aldrig. Sedan 2026-12-30. */
  goal?: ExerciseGoal
  createdAt: string
}

export interface ExerciseGoal {
  weight: number
  reps: number
  /** Dagen målet sattes, YYYY-MM-DD i lokal tid */
  since: string
}

export interface ExerciseProgression {
  /** "Håll vikten med flit": toppvikten när valet gjordes. Tystar förslaget tills toppvikten ändras. */
  holdAt?: number
  /** Väntande förslag, visas vid övningen tills det tas eller avböjs. Aldrig tyst ifyllt. */
  next?: { weight: number; reps: number }
}

export interface SetEntry {
  sets: number
  reps: number
  weight: number
  /** RPE 5 till 10, valfritt. Saknas i all historik före 2026-09-01. */
  rpe?: number
  /**
   * AMRAP-setet från höjningsförslagets test: när det bockas av räknas nästa pass vikt ut. Sparas
   * med passet sedan 2026-10-11, så nästa pass inte tar testet för ett vanligt arbetsset.
   */
  calibration?: boolean
  /** Uppvärmning: inget arbetsset att börja nästa pass med eller lägga i programmet. Saknas i pass före 2026-12-23. */
  warmup?: boolean
}

export interface TemplateExercise {
  exerciseId: string
  defaultSetEntry: SetEntry
  order: number
  /** Superset: övningen (id) som körs ihop med den här, se src/lib/superset.ts. Sedan 2026-10-22. */
  supersetWith?: string
}

export interface Template {
  id: string
  name: string
  exercises: TemplateExercise[]
  updatedAt: string
}

export interface SessionExercise {
  exerciseId: string
  exerciseName: string
  setEntries: SetEntry[]
  order: number
  notes?: string
}

export interface Session {
  id: string
  date: string
  templateId: string
  templateName: string
  exercises: SessionExercise[]
  createdAt: string
  /** Cardiopass (promenad, löpning, annat): templateName är aktiviteten, exercises är tom. Sedan 2026-10-22. */
  cardio?: CardioEntry
  /** Passets ungefärliga längd i minuter, från utkastets starttid till Slutför, se src/lib/sessionSummary.ts. Saknas före 2026-12-02 och för pass loggade i efterhand. */
  durationMinutes?: number
  /** Kört lättare med flit: 0,7 till 0,9 av de vanliga vikterna. Nästa pass hittar de vanliga vikterna förbi det. Sedan 2026-12-22. */
  level?: number
}

export interface CardioEntry {
  minutes: number
  km?: number
  notes?: string
}

export interface ExerciseHistory {
  id: string
  date: string
  exerciseId: string
  exerciseName: string
  setEntries: SetEntry[]
  volume: number
  sessionId: string
}

/** Kroppsvikt: ett värde per dag, datumet (YYYY-MM-DD) är nyckeln. Kilo med en decimal. Sedan 2026-09-01. */
export interface BodyWeight {
  date: string
  kg: number
}

export interface AppSetting {
  key: string
  value: unknown
}

// Bakåtkompatibla typer för migrering från gammal seedData-structur
export interface LegacyTemplateExercise {
  exerciseId: string
  defaultSets: number
  defaultReps: number
  defaultWeight: number
  order: number
}

export interface LegacySessionExercise {
  exerciseId: string
  exerciseName: string
  sets: number
  reps: number
  weight: number
  order: number
}

export interface LegacySession {
  id: string
  date: string
  templateId: string
  templateName: string
  exercises: LegacySessionExercise[]
  createdAt: string
}

export interface LegacyExerciseHistory {
  id: string
  date: string
  exerciseId: string
  exerciseName: string
  sets: number
  reps: number
  weight: number
  volume: number
  sessionId: string
}

export type SetType = 'normal' | 'warmup' | 'drop' | 'failure'

export interface ActiveSetEntry extends SetEntry {
  completed?: boolean
  type?: SetType
  /** Grundvärdet som "Vikter i dag" räknar från. Saknas när vikten är satt för hand, sparas inte i passet. */
  base?: { weight: number; reps: number }
}

export interface ActiveExercise {
  exerciseId: string
  exerciseName: string
  setEntries: ActiveSetEntry[]
  order: number
  notes?: string
  /** Kopplad i superset med övningen under, se src/lib/superset.ts */
  supersetWithNext?: boolean
  /** Övningens eget val av vikter i dag, saknas när den följer passets `dayLoad` */
  load?: DayLoad
}

/** Träningspartnerns övning i det pågående passet. Rör aldrig ägarens pass, historik eller statistik. */
export interface PartnerExercise {
  exerciseId: string
  exerciseName: string
  /** Alla set, ett per rad. De första `done.length` är redan gjorda */
  planned: SetEntry[]
  done: SetEntry[]
  /** Partnern är på tur med nästa set */
  up?: boolean
  /** Senaste setet går att ångra, tills du bockar ditt nästa */
  undo?: boolean
}

/** Träna två, se src/lib/partner.ts. Sedan 2026-12-30. */
export interface TrainingPartner {
  name: string
  exercises: PartnerExercise[]
}

export interface ActiveWorkout {
  id: string
  date: string
  templateId: string
  templateName: string
  exercises: ActiveExercise[]
  startTime: string
  updatedAt: string
  /** "Vikter i dag", saknas för vanliga vikter. Se src/lib/dayPlan.ts */
  dayLoad?: DayLoad
  /** Setet på tur, så ett återupptaget pass öppnas där man var och inte på första övningen */
  focus?: { exIdx: number; setIdx: number }
  /** Den du tränar ihop med. Följer utkastet till 'finished', aldrig till passet eller snapshoten */
  partner?: TrainingPartner
  /** Bara på posten 'finished': passet som utkastet blev, se reopenSession */
  sessionId?: string
  /** Bara på 'finished' när passet redigerats efteråt: `sessionId` är borta då, men partnerns set hör fortfarande hit */
  partnerOf?: string
  /** Bara på 'finished' medan passet är öppnat igen: det sparade passet, som ett Avbryt ger tillbaka */
  session?: Session
  /** Bara på 'finished': pass som öppnats igen. De får inte komma tillbaka ur kontot vid en hopslagning */
  replaced?: string[]
}

export interface BeefcakeDB extends DBSchema {
  templates: {
    key: string
    value: Template
    indexes: { 'by-name': string; 'by-updated': string }
  }
  exercises: {
    key: string
    value: Exercise
    indexes: { 'by-name': string; 'by-muscle': string }
  }
  sessions: {
    key: string
    value: Session
    indexes: { 'by-date': string; 'by-template': string }
  }
  exerciseHistory: {
    key: string
    value: ExerciseHistory
    indexes: { 'by-exercise': string; 'by-date': string; 'by-session': string }
  }
  settings: {
    key: string
    value: AppSetting
  }
  activeWorkout: {
    key: string
    value: ActiveWorkout
  }
  bodyWeight: {
    key: string
    value: BodyWeight
  }
}

const DB_NAME = 'beefcake-db'
const DB_VERSION = 5

let dbInstance: IDBPDatabase<BeefcakeDB> | null = null

export async function getDB(): Promise<IDBPDatabase<BeefcakeDB>> {
  if (dbInstance) {
    // En stängd anslutning säger inte alltid till (terminated): prova den, annars faller varje sparning till omladdning
    try {
      dbInstance.transaction('settings')
      return dbInstance
    } catch {
      dbInstance = null
    }
  }

  dbInstance = await openDB<BeefcakeDB>(DB_NAME, DB_VERSION, {
    // Webbläsaren kan stänga databasen själv (iOS i bakgrunden): nästa anrop öppnar den igen
    terminated() { dbInstance = null },
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (!db.objectStoreNames.contains('templates')) {
        const templateStore = db.createObjectStore('templates', { keyPath: 'id' })
        templateStore.createIndex('by-name', 'name')
        templateStore.createIndex('by-updated', 'updatedAt')
      }
      if (!db.objectStoreNames.contains('exercises')) {
        const exerciseStore = db.createObjectStore('exercises', { keyPath: 'id' })
        exerciseStore.createIndex('by-name', 'name', { unique: true })
        exerciseStore.createIndex('by-muscle', 'muscleGroup')
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const sessionStore = db.createObjectStore('sessions', { keyPath: 'id' })
        sessionStore.createIndex('by-date', 'date')
        sessionStore.createIndex('by-template', 'templateId')
      }
      if (!db.objectStoreNames.contains('exerciseHistory')) {
        const historyStore = db.createObjectStore('exerciseHistory', { keyPath: 'id' })
        historyStore.createIndex('by-exercise', 'exerciseId')
        historyStore.createIndex('by-date', 'date')
        historyStore.createIndex('by-session', 'sessionId')
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' })
      }
      if (!db.objectStoreNames.contains('activeWorkout')) {
        db.createObjectStore('activeWorkout', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('bodyWeight')) {
        db.createObjectStore('bodyWeight', { keyPath: 'date' })
      }

      // Datamigrering från formatet före SetEntry (före 2026-08-09). En enhet som
      // sparade pass då och aldrig fick data från D1 har kvar sets, reps och weight
      // direkt på övningen, utan setEntries, och kraschar i volymberäkningen i
      // Historik. Samma värden i nytt format. Poster i nytt format rörs inte.
      if (oldVersion < 5) {
        const sessionStore = tx.objectStore('sessions')
        for (const session of await sessionStore.getAll()) {
          const exercises: (SessionExercise | LegacySessionExercise)[] = (session as unknown as LegacySession).exercises ?? []
          if (!exercises.some(isLegacySessionExercise)) continue
          await sessionStore.put({
            ...session,
            exercises: exercises.map(e => isLegacySessionExercise(e) ? migrateSessionExercise(e) : e)
          })
        }

        const historyStore = tx.objectStore('exerciseHistory')
        for (const h of await historyStore.getAll()) {
          if (!('setEntries' in h)) {
            await historyStore.put(migrateExerciseHistory(h as unknown as LegacyExerciseHistory))
          }
        }

        const templateStore = tx.objectStore('templates')
        for (const t of await templateStore.getAll()) {
          const exercises: (TemplateExercise | LegacyTemplateExercise)[] = (t as unknown as { exercises?: (TemplateExercise | LegacyTemplateExercise)[] }).exercises ?? []
          if (!exercises.some(isLegacyTemplateExercise)) continue
          await templateStore.put({
            ...t,
            exercises: exercises.map(te => isLegacyTemplateExercise(te) ? migrateTemplateExercise(te) : te)
          })
        }
      }
    }
  })

  return dbInstance
}

export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function nowISO(): string {
  return new Date().toISOString()
}

export function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Migreringsfunktioner från Legacy-typ till ny SetEntry-baserad typ
export function migrateTemplateExercise(legacy: LegacyTemplateExercise): TemplateExercise {
  return {
    exerciseId: legacy.exerciseId,
    defaultSetEntry: {
      sets: legacy.defaultSets,
      reps: legacy.defaultReps,
      weight: legacy.defaultWeight
    },
    order: legacy.order
  }
}

export function migrateSessionExercise(legacy: LegacySessionExercise): SessionExercise {
  return {
    exerciseId: legacy.exerciseId,
    exerciseName: legacy.exerciseName,
    setEntries: [{
      sets: legacy.sets,
      reps: legacy.reps,
      weight: legacy.weight
    }],
    order: legacy.order
  }
}

export function migrateSession(legacy: LegacySession): Session {
  return {
    id: legacy.id,
    date: legacy.date,
    templateId: legacy.templateId,
    templateName: legacy.templateName,
    exercises: legacy.exercises.map(migrateSessionExercise),
    createdAt: legacy.createdAt
  }
}

export function migrateExerciseHistory(legacy: LegacyExerciseHistory): ExerciseHistory {
  return {
    id: legacy.id,
    date: legacy.date,
    exerciseId: legacy.exerciseId,
    exerciseName: legacy.exerciseName,
    setEntries: [{
      sets: legacy.sets,
      reps: legacy.reps,
      weight: legacy.weight
    }],
    volume: legacy.volume,
    sessionId: legacy.sessionId
  }
}
function isLegacySessionExercise(e: SessionExercise | LegacySessionExercise): e is LegacySessionExercise {
  return !('setEntries' in e)
}

function isLegacyTemplateExercise(te: TemplateExercise | LegacyTemplateExercise): te is LegacyTemplateExercise {
  return !('defaultSetEntry' in te)
}
