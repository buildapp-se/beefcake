import { getDB, generateId, nowISO, migrateSession, migrateTemplateExercise } from '../models'
import type {
  Template,
  TemplateExercise,
  Exercise,
  ExerciseKind,
  ExerciseProgression,
  Session,
  CardioEntry,
  SessionExercise,
  ExerciseHistory,
  LegacySession,
  LegacyTemplateExercise,
  ActiveWorkout,
  TrainingPartner,
  BodyWeight
} from '../models'
import type { SnapshotData } from '../lib/snapshot'
import { clearFormDrafts, CLOUD_SETTING_KEYS, isCloudInSync, isCloudSyncConfigured, loadSnapshotFromCloud, restoreCloudRevision, syncSnapshot } from './cloudSyncService'
import { signOutUser } from './authService'
import { parseImportData } from '../lib/importValidation'
import { historyVolume, perSideIds, setVolume, setsVolume, type PerSideIds } from '../lib/volume'
import { findDbExerciseByName, loadExerciseDb, metaFromDbExercise } from '../lib/exerciseDb'
import { isISODate, localDateISO, parseLocalDate } from '../lib/date'
import { epley1RM } from '../lib/exerciseMetrics'
import { clearDraftBackup, newestDraft } from '../lib/draftBackup'
import { OWN_FACE_KEY } from './faceService'
import { PARTNER_KEY } from './partnerService'
import { programSet, type LastPerformance } from '../lib/dayPlan'

// Active Workout Service (pågående pass sparat lokalt i realtid)
export async function getActiveWorkout(): Promise<ActiveWorkout | undefined> {
  const db = await getDB()
  return newestDraft(await db.get('activeWorkout', 'current'))
}

/** `updatedAt` är när ändringen gjordes: sparningen kan bli klar efter att nästa ändring redan ligger i kopian. */
export async function saveActiveWorkout(workout: Omit<ActiveWorkout, 'id' | 'updatedAt'> & { updatedAt?: string }): Promise<ActiveWorkout> {
  const db = await getDB()
  const active: ActiveWorkout = {
    ...workout,
    id: 'current',
    updatedAt: workout.updatedAt ?? nowISO()
  }
  await db.put('activeWorkout', active)
  return active
}

/** Ett pass som öppnats igen (reopenSession) var redan sparat: då kommer det sparade tillbaka, bara ändringarna försvinner. */
export async function clearActiveWorkout(): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['sessions', 'exerciseHistory', 'activeWorkout'], 'readwrite')
  const drafts = tx.objectStore('activeWorkout')
  const [current, finished] = await Promise.all([drafts.get('current'), drafts.get('finished')])
  const saved = finished?.session && finished.startTime === current?.startTime ? finished.session : undefined
  if (finished && saved) {
    await tx.objectStore('sessions').put(saved)
    for (const h of historyOf(saved)) await tx.objectStore('exerciseHistory').put(h)
    const { session: _session, ...rest } = finished
    await drafts.put({ ...rest, replaced: finished.replaced?.filter(id => id !== saved.id) })
  }
  await drafts.delete('current')
  await tx.done
  clearDraftBackup()
  if (saved) syncCloudData()
}

/**
 * Har en annan flik slutfört, avbrutit eller ersatt utkastet som den här fliken läst in eller sparat?
 * `ownStartTime` är det utkastets startTime, null när fliken inte äger något. Då är svaret ja bara när
 * ett annat pass än flikens eget (`startTime`) redan pågår: det får fliken inte skriva över eller radera.
 */
export async function isDraftTakenElsewhere(ownStartTime: string | null, startTime?: string): Promise<boolean> {
  if (ownStartTime === null) {
    const running = startTime === undefined ? undefined : await getResumableWorkout()
    return !!running && running.startTime !== startTime
  }
  const stored = await getActiveWorkout()
  return !stored || (stored.startTime ?? '') !== ownStartTime
}

/**
 * Utkastet att återuppta när appen startar: bara ett faktiskt påbörjat pass räknas, med minst
 * ett set (samma regel som när loggvyn öppnas). Förvalda övningar utan set lämnar inget spår.
 */
export async function getResumableWorkout(): Promise<ActiveWorkout | undefined> {
  const active = await getActiveWorkout()
  if (!active || !active.exercises.some(e => e.setEntries.length > 0)) return undefined
  return active
}

// Exercise name → muscle group mapping for seed data and new exercises
const MUSCLE_GROUP_MAP: Record<string, string> = {
  'Armhävningar': 'Bröst', 'Axlar baksida rep': 'Axlar', 'Axlar sidolyft': 'Axlar',
  'Axlar sidolyft bakåt': 'Axlar', 'Benböj': 'Ben', 'Benlyft mage': 'Mage',
  'Benspark': 'Ben', 'Benspark baksida': 'Ben', 'Bicepscurl bänk': 'Biceps',
  'Bicepscurl ez stång': 'Biceps', 'Bicepscurl hantel': 'Biceps', 'Bänk': 'Bröst',
  'Chins': 'Rygg', 'Hantelpress': 'Axlar', 'Hantelrodd': 'Rygg',
  'Hip-thrusts': 'Bakre kedjan', 'Hopprep': 'Kondition', 'Hängande benlyft': 'Mage',
  'Marklyft': 'Bakre kedjan', 'Militärpress': 'Axlar', 'Situps': 'Mage',
  'Skivstångsrodd': 'Rygg', 'Snedbänk': 'Bröst', 'Snedbänk hantlar': 'Bröst',
  'Triceps pushdown': 'Triceps', 'Triceps stång': 'Triceps', 'Triceps övning': 'Triceps',
  'Vadpress skivstång': 'Ben', 'Vadpress maskin': 'Ben', 'Ab roller': 'Mage',
  'Axelpress maskin': 'Axlar', 'Latsdrag': 'Rygg', 'Leg curl': 'Ben',
  'Leg extension': 'Ben',
  // Startprogrammens övningar som inte fanns i katalogen (src/data/starterPrograms.ts)
  'Kabelrodd': 'Rygg', 'Face pull': 'Axlar', 'Hammercurl': 'Biceps', 'Triceps över huvudet': 'Triceps',
  'Rumänsk marklyft': 'Bakre kedjan', 'Benpress': 'Ben',
  // Fyra som hade bild men ingen grupp, och startprogrammen 2026-10-03 (PHUL, Stopgap, GBR, Arnold)
  'Triceps dips stång': 'Triceps', 'Triceps skull crush': 'Triceps', 'Utfall bakåt': 'Ben', 'Vadpress hantel': 'Ben',
  'Bicepscurl skivstång': 'Biceps', 'Flyes hantel': 'Bröst', 'Bicepscurl lutande bänk': 'Biceps', 'Frontböj': 'Ben',
  'Utfall skivstång': 'Ben', 'Vadpress sittande': 'Ben', 'Bulgarisk utfallsböj': 'Ben', 'Golvpress hantlar': 'Bröst',
  'Stelbent marklyft hantlar': 'Bakre kedjan', 'Plankan': 'Mage', 'Hantelrodd båda armar': 'Rygg',
  'Pullover hantel': 'Bröst', 'Crunch': 'Mage', 'Omvänd crunch': 'Mage', 'Frivändning med press': 'Axlar',
  'Upprätt rodd': 'Axlar', 'Bänk smalt grepp': 'Triceps', 'Fransk press stående': 'Triceps',
  'Handledscurl': 'Underarmar', 'Omvänd handledscurl': 'Underarmar', 'Stelbent marklyft': 'Bakre kedjan',
  'Good morning': 'Bakre kedjan'
}

export function muscleGroupForName(name: string): string | undefined {
  return MUSCLE_GROUP_MAP[name]
}

// Övningar med stång: styr plattraden i loggvyn. Ingen övning i seeden har equipment satt,
// så fältet fylls här av namnet, samma väg som muskelgruppen. Stångvikter i src/lib/plates.ts.
const EQUIPMENT_MAP: Record<string, string> = {
  'Benböj': 'skivstång', 'Bänk': 'skivstång', 'Marklyft': 'skivstång', 'Militärpress': 'skivstång',
  'Skivstångsrodd': 'skivstång', 'Snedbänk': 'skivstång', 'Vadpress skivstång': 'skivstång',
  'Hip-thrusts': 'skivstång', 'Bicepscurl ez stång': 'ez-stång', 'Triceps stång': 'ez-stång', 'Rumänsk marklyft': 'skivstång',
  'Bicepscurl skivstång': 'skivstång', 'Frontböj': 'skivstång', 'Utfall skivstång': 'skivstång',
  'Frivändning med press': 'skivstång', 'Upprätt rodd': 'skivstång', 'Bänk smalt grepp': 'skivstång',
  'Fransk press stående': 'skivstång', 'Handledscurl': 'skivstång', 'Omvänd handledscurl': 'skivstång',
  'Stelbent marklyft': 'skivstång', 'Good morning': 'skivstång'
}

// Kroppsviktsövningar: kg-fältet är det man hänger på sig, 0 är bara kroppen (Patrik 2026-10-06).
// Excel-historiken har kroppsvikten (70) inskriven som vikt på dem; den står kvar, inget skrivs om.
const KIND_MAP: Record<string, ExerciseKind> = {
  'Chins': 'bodyweight', 'Armhävningar': 'bodyweight', 'Triceps dips stång': 'bodyweight'
}

// Fyll på muscleGroup, equipment och kind där de saknas, ur namnkartorna. Additivt: ett satt värde rörs aldrig.
export async function backfillExerciseMeta(): Promise<number> {
  const db = await getDB()
  const exercises = await db.getAll('exercises')
  let updated = 0
  const tx = db.transaction(['exercises'], 'readwrite')
  for (const e of exercises) {
    const mg = e.muscleGroup ? undefined : MUSCLE_GROUP_MAP[e.name]
    const eq = e.equipment ? undefined : EQUIPMENT_MAP[e.name]
    const kind = e.kind ? undefined : KIND_MAP[e.name]
    if (mg || eq || kind) {
      await tx.objectStore('exercises').put({ ...e, ...(mg ? { muscleGroup: mg } : {}), ...(eq ? { equipment: eq } : {}), ...(kind ? { kind } : {}) })
      updated++
    }
  }
  await tx.done
  return updated
}

// Template Service
export async function getAllTemplates(): Promise<Template[]> {
  const db = await getDB()
  return db.getAllFromIndex('templates', 'by-updated')
}

export async function createTemplate(name: string, exercises: Omit<TemplateExercise, 'order'>[]): Promise<Template> {
  const db = await getDB()
  const template: Template = {
    id: generateId(),
    name,
    exercises: exercises.map((e, i) => ({ ...e, order: i })),
    updatedAt: nowISO()
  }
  await db.put('templates', template)
  syncCloudData()
  return template
}

export async function updateTemplate(id: string, updates: Partial<Template>): Promise<Template> {
  const db = await getDB()
  const existing = await db.get('templates', id)
  if (!existing) throw new Error(`Template ${id} not found`)
  const updated = { ...existing, ...updates, updatedAt: nowISO() }
  await db.put('templates', updated)
  syncCloudData()
  return updated
}

export async function deleteTemplate(id: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['templates'], 'readwrite')
  await tx.objectStore('templates').delete(id)
  await tx.done
  syncCloudData()
}

// Exercise Service
export async function getAllExercises(): Promise<Exercise[]> {
  const db = await getDB()
  return db.getAllFromIndex('exercises', 'by-name')
}

export async function getExercise(id: string): Promise<Exercise | undefined> {
  const db = await getDB()
  return db.get('exercises', id)
}

// Databasen är en egen chunk (701 kB) som bara laddas här när ett nytt namn saknas i kartorna.
// Går den inte att ladda skapas övningen ändå, utan grupp som förut.
async function dbMetaForName(name: string): Promise<ReturnType<typeof metaFromDbExercise>> {
  try {
    const hit = findDbExerciseByName(await loadExerciseDb(), name)
    return hit ? metaFromDbExercise(hit) : {}
  } catch {
    return {}
  }
}

export async function getOrCreateExercise(rawName: string, muscleGroup?: string): Promise<Exercise> {
  // En namnlös övning gör hela snapshoten ogiltig: Workern svarar 400 på varje synk efter den
  const name = rawName.trim()
  if (!name) throw new Error('Övningen saknar namn')
  const db = await getDB()
  const existing = await db.getFromIndex('exercises', 'by-name', name)
    ?? (await db.getAll('exercises')).find(e => exerciseKey(e.name) === exerciseKey(name))
  if (existing) {
    if (muscleGroup && !existing.muscleGroup) {
      existing.muscleGroup = muscleGroup
      await db.put('exercises', existing)
    }
    return existing
  }
  // Namnkartorna först. Ett namn som saknas där men är en övning i databasen (tillagd från /ovningar)
  // får grupp, stång och typ ur posten, så den inte hamnar under Övrigt utan plattrad.
  const known = MUSCLE_GROUP_MAP[name] !== undefined || EQUIPMENT_MAP[name] !== undefined || KIND_MAP[name] !== undefined
  const fromDb = known ? {} : await dbMetaForName(name)
  const equipment = EQUIPMENT_MAP[name] ?? fromDb.equipment
  const kind = KIND_MAP[name] ?? fromDb.kind
  const group = muscleGroup ?? MUSCLE_GROUP_MAP[name] ?? fromDb.muscleGroup
  const exercise: Exercise = {
    id: generateId(),
    name,
    muscleGroup: group,
    ...(equipment ? { equipment } : {}),
    ...(kind ? { kind } : {}),
    createdAt: nowISO()
  }
  // Två rader med samma nya namn sparas samtidigt: den andra får den första, inte ett fel från det unika indexet
  const tx = db.transaction('exercises', 'readwrite')
  const created = (await tx.store.getAll()).find(e => exerciseKey(e.name) === exerciseKey(name))
  if (!created) await tx.store.put(exercise)
  await tx.done
  return created ?? exercise
}

/** Höjningsförslagets val per övning. Tomt värde tar bort fältet. Synkas, så valet följer med kontot. */
export async function saveExerciseProgression(id: string, progression: ExerciseProgression): Promise<void> {
  const db = await getDB()
  const existing = await db.get('exercises', id)
  if (!existing) throw new Error(`Exercise ${id} not found`)
  const updated: Exercise = { ...existing }
  delete updated.progression
  if (progression.holdAt !== undefined || progression.next) updated.progression = progression
  await db.put('exercises', updated)
  syncCloudData()
}

/** Egna val per övning. Ett fält som är undefined tas bort. Synkas, samma väg som progression. */
export type ExerciseSettings = Partial<Pick<Exercise, 'barWeight' | 'restSeconds' | 'perSide' | 'goal'>>

export async function saveExerciseSettings(id: string, settings: ExerciseSettings): Promise<void> {
  const db = await getDB()
  const existing = await db.get('exercises', id)
  if (!existing) throw new Error(`Exercise ${id} not found`)
  await db.put('exercises', applyExerciseSettings(existing, settings))
  syncCloudData()
}

export function applyExerciseSettings(exercise: Exercise, settings: ExerciseSettings): Exercise {
  const updated: Exercise = { ...exercise, ...settings }
  for (const key of Object.keys(settings) as (keyof ExerciseSettings)[]) {
    if (settings[key] === undefined) delete updated[key]
  }
  return updated
}

// Session Service
export async function getAllSessions(): Promise<Session[]> {
  const db = await getDB()
  const sessions = await db.getAllFromIndex('sessions', 'by-date')
  return sessions.sort((a: Session, b: Session) => b.date.localeCompare(a.date))
}

export async function getSession(id: string): Promise<Session | undefined> {
  const db = await getDB()
  return db.get('sessions', id)
}

// Ett tömt datumfält gav ett pass med datum '' som varken kalendern eller historiken visar ("NaN undefined NaN")
function assertSessionDate(date: string): void {
  if (!isISODate(date)) throw new Error(`Ogiltigt datum för pass: "${date}"`)
}

export async function createSession(
  date: string,
  templateId: string,
  templateName: string,
  exercises: Omit<SessionExercise, 'order'>[],
  durationMinutes?: number,
  level?: number,
  /** Passet kommer inte ur utkastet (snabbloggning): ett pågående pass ligger kvar orört */
  keepDraft = false
): Promise<Session> {
  assertSessionDate(date)
  const db = await getDB()
  const session: Session = {
    id: generateId(),
    date,
    templateId,
    templateName,
    exercises: exercises.map((e, i) => ({ ...e, order: i })),
    createdAt: nowISO(),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    ...(level !== undefined ? { level } : {})
  }

  const history: ExerciseHistory[] = exercises.map(e => {
    const totalVolume = setsVolume(e.setEntries)
    return {
      id: generateId(),
      date,
      exerciseId: e.exerciseId,
      exerciseName: e.exerciseName,
      setEntries: e.setEntries,
      volume: totalVolume,
      sessionId: session.id
    }
  })

  // Hämta den befintliga templaten för att uppdatera default-värden. Ett lättare pass är ett undantag, inte programmet
  const template = level === undefined ? await db.get('templates', templateId) : undefined
  if (template) {
    for (const e of exercises) {
      const ex = template.exercises.find(te => te.exerciseId === e.exerciseId)
      const done = programSet(e.setEntries, (await db.get('exercises', e.exerciseId))?.kind === 'bodyweight')
      if (ex && done) {
        ex.defaultSetEntry = done
        template.updatedAt = nowISO()
      }
    }
  }

  // Utkastet blir passet i samma transaktion: dör appen emellan låg det annars kvar och loggades en gång till
  const tx = db.transaction(['sessions', 'exerciseHistory', 'templates', 'activeWorkout'], 'readwrite')
  await tx.objectStore('sessions').put(session)
  for (const h of history) {
    await tx.objectStore('exerciseHistory').put(h)
  }
  if (template) {
    await tx.objectStore('templates').put(template)
  }
  // Utkastet ligger kvar som 'finished' tills nästa pass: ett Slutför av misstag går att ta tillbaka
  if (!keepDraft) {
    const drafts = tx.objectStore('activeWorkout')
    const draft = newestDraft(await drafts.get('current'))
    if (draft) await drafts.put({ ...draft, id: 'finished', sessionId: session.id, replaced: (await drafts.get('finished'))?.replaced })
    await drafts.delete('current')
  }
  await tx.done
  if (!keepDraft) clearDraftBackup()
  syncCloudData()

  return session
}

/** Partnerns gjorda set i det senast slutförda passet, null när passet inte är det eller ingen var med. */
export async function findPartnerOf(sessionId: string): Promise<TrainingPartner | null> {
  const finished = await (await getDB()).get('activeWorkout', 'finished')
  if (!finished?.partner || (finished.sessionId !== sessionId && finished.partnerOf !== sessionId)) return null
  const exercises = finished.partner.exercises.filter(e => e.done.length > 0)
  return exercises.length > 0 ? { ...finished.partner, exercises } : null
}

const REOPEN_HOURS = 12

/** Går passet att fortsätta? Bara det senast slutförda, samma dag, orört sedan dess och utan ett nytt pass på gång. */
export async function canReopenSession(id: string): Promise<boolean> {
  const db = await getDB()
  const [finished, current, session] = await Promise.all([db.get('activeWorkout', 'finished'), db.get('activeWorkout', 'current'), db.get('sessions', id)])
  return !!session && finished?.sessionId === id && !current && Date.now() - Date.parse(session.createdAt) < REOPEN_HOURS * 3_600_000
}

/** Ett pass som slutfördes av misstag blir pågående igen, med seten som inte bockades. Slutförs det på nytt blir det ett pass, inte två. */
export async function reopenSession(id: string): Promise<void> {
  if (!await canReopenSession(id)) throw new Error('Passet går inte att fortsätta.')
  const db = await getDB()
  const tx = db.transaction(['sessions', 'exerciseHistory', 'activeWorkout'], 'readwrite')
  const drafts = tx.objectStore('activeWorkout')
  const finished = (await drafts.get('finished'))!
  const { sessionId: _sessionId, replaced = [], ...draft } = finished
  await drafts.put({ ...draft, id: 'current', updatedAt: nowISO() })
  await drafts.put({ ...finished, session: await tx.objectStore('sessions').get(id), replaced: [...replaced, id] })
  for (const key of await tx.objectStore('exerciseHistory').index('by-session').getAllKeys(id)) await tx.objectStore('exerciseHistory').delete(key)
  await tx.objectStore('sessions').delete(id)
  await tx.done
  syncCloudData()
}

/** Cardiopass: ett vanligt pass utan övningar, så historik, kalender och synk tar det som det är. Redigering går via updateSession. */
export async function createCardioSession(date: string, activity: string, cardio: CardioEntry): Promise<Session> {
  assertSessionDate(date)
  const db = await getDB()
  const session: Session = { id: generateId(), date, templateId: 'cardio', templateName: activity, exercises: [], createdAt: nowISO(), cardio }
  await db.put('sessions', session)
  syncCloudData()
  return session
}

export async function updateSession(id: string, updates: Partial<Session>): Promise<Session> {
  if (updates.date !== undefined) assertSessionDate(updates.date)
  const db = await getDB()
  const existing = await db.get('sessions', id)
  if (!existing) throw new Error(`Session ${id} not found`)
  const updated = { ...existing, ...updates, id }

  const history: ExerciseHistory[] = updated.exercises.map((e, i) => {
    const totalVolume = setsVolume(e.setEntries)
    return {
      id: `${id}-${i}`,
      date: updated.date,
      exerciseId: e.exerciseId,
      exerciseName: e.exerciseName,
      setEntries: e.setEntries,
      volume: totalVolume,
      sessionId: id
    }
  })

  const stale = await db.getAllFromIndex('exerciseHistory', 'by-session', id)
  const tx = db.transaction(['sessions', 'exerciseHistory'], 'readwrite')
  for (const h of stale) await tx.objectStore('exerciseHistory').delete(h.id)
  for (const h of history) await tx.objectStore('exerciseHistory').put(h)
  await tx.objectStore('sessions').put(updated)
  await tx.done
  // Ett redigerat pass är inte längre utkastet det kom ur: Fortsätt passet hade kastat redigeringen
  const finished = await db.get('activeWorkout', 'finished')
  if (finished?.sessionId === id) await db.put('activeWorkout', { ...finished, sessionId: undefined, partnerOf: id })
  syncCloudData()

  return updated
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['sessions', 'exerciseHistory'], 'readwrite')
  
  const history = await tx.objectStore('exerciseHistory').index('by-session').getAll(id)
  for (const h of history) {
    await tx.objectStore('exerciseHistory').delete(h.id)
  }
  
  await tx.objectStore('sessions').delete(id)
  await tx.done
  syncCloudData()
}

function historyOf(session: Session): ExerciseHistory[] {
  return session.exercises.map((e, i) => ({
    id: `${session.id}-${i}`,
    date: session.date,
    exerciseId: e.exerciseId,
    exerciseName: e.exerciseName,
    setEntries: e.setEntries,
    volume: setsVolume(e.setEntries),
    sessionId: session.id
  }))
}

/** Återställer ett raderat pass med samma id, inklusive dess exerciseHistory. Används av Ångra i Historik. */
export async function restoreSession(session: Session): Promise<void> {
  const db = await getDB()
  const history = historyOf(session)
  const tx = db.transaction(['sessions', 'exerciseHistory'], 'readwrite')
  await tx.objectStore('sessions').put(session)
  for (const h of history) {
    await tx.objectStore('exerciseHistory').put(h)
  }
  await tx.done
  syncCloudData()
}

// Stats Service
export async function getPerSideIds(): Promise<PerSideIds> {
  return perSideIds(await (await getDB()).getAll('exercises'))
}

/** `volume` på raderna är båda sidornas för en ensidig övning, se historyVolume. Skriv aldrig tillbaka raderna. */
export async function getExerciseHistory(exerciseId: string): Promise<ExerciseHistory[]> {
  const db = await getDB()
  const [rows, perSide] = await Promise.all([db.getAllFromIndex('exerciseHistory', 'by-exercise', exerciseId), getPerSideIds()])
  const history = rows.map(h => ({ ...h, volume: historyVolume(h, perSide) }))
  return history.sort((a: ExerciseHistory, b: ExerciseHistory) => a.date.localeCompare(b.date))
}

/** Alla övningars rader i en läsning, för målen på Hem. `volume` är den sparade, utan dubbling för ensidiga övningar. */
export async function getAllExerciseHistory(): Promise<ExerciseHistory[]> {
  return (await getDB()).getAll('exerciseHistory')
}

export async function getVolumeOverTime(exerciseId: string): Promise<{ date: string; volume: number }[]> {
  const history = await getExerciseHistory(exerciseId)
  return history.map(h => ({ date: h.date, volume: h.volume }))
}

/** Förra gången övningen kördes: set, datum och passets anteckning (den bor bara på Session, inte i historiken). */
/** Med `program`: förra gången i det programmet går före ett nyare utförande i ett annat. */
export async function getLastPerformanceForExercise(exerciseId: string, program?: string): Promise<LastPerformance | null> {
  const history = await getExerciseHistory(exerciseId)
  if (history.length === 0) return null
  const db = await getDB()
  const runs = await Promise.all(history.map(async row => ({ row, session: await db.get('sessions', row.sessionId) })))
  const key = program?.trim().toLowerCase()
  const inProgram = key ? runs.filter(r => r.session?.templateName.trim().toLowerCase() === key) : []
  const pool = inProgram.length > 0 ? inProgram : runs
  const { row, session } = pool[pool.length - 1]
  const usual = session?.level !== undefined ? pool.filter(r => r.session?.level === undefined).pop() : undefined
  const notes = session?.exercises.find(e => e.exerciseId === exerciseId)?.notes
  return {
    date: row.date,
    setEntries: row.setEntries,
    ...(notes ? { notes } : {}),
    ...(inProgram.length > 0 ? { sameProgram: true } : {}),
    ...(usual ? { usual: usual.row.setEntries } : {})
  }
}

/**
 * Antal pass per mall. Utan datumgränser räknas hela historiken.
 * `fromISO` och `toISO` är inklusive, formatet är `YYYY-MM-DD`.
 */
export async function getFrequencyPerTemplate(fromISO?: string, toISO?: string): Promise<{ templateName: string; count: number }[]> {
  const db = await getDB()
  const sessions = await db.getAll('sessions')
  const map = new Map<string, number>()
  for (const s of sessions) {
    if (fromISO && s.date < fromISO) continue
    if (toISO && s.date > toISO) continue
    // Passen från den trasiga mallen "undefined" i seeden ska inte få en egen
    // stapel, se CONTEXT.md om mallen som filtreras bort i syncSeed.
    if (!s.templateName || s.templateName === 'undefined') continue
    map.set(s.templateName, (map.get(s.templateName) || 0) + 1)
  }
  return Array.from(map.entries())
    .map(([templateName, count]) => ({ templateName, count }))
    .sort((a, b) => b.count - a.count)
}

/** Kalenderår som har minst ett pass, nyast först. Matar årsfiltret i Statistik. */
export async function getSessionYears(): Promise<number[]> {
  const db = await getDB()
  const sessions = await db.getAll('sessions')
  const years = new Set(sessions.map(s => Number(s.date.slice(0, 4))))
  return Array.from(years).sort((a, b) => b - a)
}

/**
 * Hur många gånger varje övning körts sedan `fromISO`, som `exerciseId -> antal`.
 * Används för att sortera de övningar du faktiskt tränar överst, istället för
 * bokstavsordning där armhävningar alltid hamnade först.
 */
export async function getExerciseTrainingCounts(fromISO: string): Promise<Map<string, number>> {
  const db = await getDB()
  const history = await db.getAll('exerciseHistory')
  const counts = new Map<string, number>()
  for (const h of history) {
    if (h.date < fromISO) continue
    counts.set(h.exerciseId, (counts.get(h.exerciseId) || 0) + 1)
  }
  return counts
}

export async function getPRs(): Promise<{ exerciseId: string; exerciseName: string; maxWeight: number; maxVolume: number; maxWeightDate: string; maxVolumeDate: string }[]> {
  const db = await getDB()
  const [history, perSide] = await Promise.all([db.getAll('exerciseHistory'), getPerSideIds()])
  const map = new Map<string, { exerciseName: string; maxWeight: number; maxVolume: number; maxWeightDate: string; maxVolumeDate: string }>()

  // Äldst först: raderna ligger i id-ordning, och då fick en tangerad vikt dagens datum och räknades som nytt PR.
  for (const h of history.sort((a, b) => a.date.localeCompare(b.date))) {
    const maxWeight = Math.max(...h.setEntries.map(s => s.weight))
    const totalVolume = historyVolume(h, perSide)
    
    const existing = map.get(h.exerciseId)
    if (!existing) {
      map.set(h.exerciseId, {
        exerciseName: h.exerciseName,
        maxWeight,
        maxVolume: totalVolume,
        maxWeightDate: h.date,
        maxVolumeDate: h.date
      })
    } else {
      if (maxWeight > existing.maxWeight) {
        existing.maxWeight = maxWeight
        existing.maxWeightDate = h.date
      }
      if (totalVolume > existing.maxVolume) {
        existing.maxVolume = totalVolume
        existing.maxVolumeDate = h.date
      }
    }
  }

  return Array.from(map.entries()).map(([exerciseId, data]) => ({ exerciseId, ...data }))
}

/** Övningens rekord hittills: tyngsta set och bästa e1RM, null första gången. Loggvyn jämför bockade set mot dem. */
export async function getExerciseRecords(exerciseId: string): Promise<{ maxWeight: number; maxE1RM: number } | null> {
  const history = await getExerciseHistory(exerciseId)
  if (history.length === 0) return null
  let maxWeight = 0
  let maxE1RM = 0
  for (const h of history) {
    for (const set of h.setEntries) {
      maxWeight = Math.max(maxWeight, set.weight)
      maxE1RM = Math.max(maxE1RM, epley1RM(set.weight, set.reps) ?? 0)
    }
  }
  return { maxWeight, maxE1RM }
}

// Bästa estimerade 1RM över hela historiken. Formeln bor i src/lib/exerciseMetrics.ts.
export async function getEstimated1RM(exerciseId: string): Promise<{ exerciseName: string; estimated1RM: number; date: string } | null> {
  const history = await getExerciseHistory(exerciseId)
  let best: { exerciseName: string; estimated1RM: number; date: string } | null = null
  for (const h of history) {
    for (const set of h.setEntries) {
      const rm = epley1RM(set.weight, set.reps)
      if (rm !== null && (!best || rm > best.estimated1RM)) {
        best = { exerciseName: h.exerciseName, estimated1RM: rm, date: h.date }
      }
    }
  }
  return best
}

// Get volume per muscle group
export async function getVolumeByMuscleGroup(): Promise<{ muscleGroup: string; volume: number; sessions: number }[]> {
  const db = await getDB()
  const [exercises, history] = await Promise.all([
    db.getAll('exercises'),
    db.getAll('exerciseHistory')
  ])
  
  const exerciseMuscleMap = new Map(exercises.map(e => [e.id, e.muscleGroup || 'Övrigt']))
  const perSide = perSideIds(exercises)
  const map = new Map<string, { volume: number; sessionIds: Set<string> }>()
  
  for (const h of history) {
    const mg = exerciseMuscleMap.get(h.exerciseId) || 'Övrigt'
    const existing = map.get(mg) || { volume: 0, sessionIds: new Set() }
    existing.volume += historyVolume(h, perSide)
    existing.sessionIds.add(h.sessionId)
    map.set(mg, existing)
  }
  
  return Array.from(map.entries())
    .map(([muscleGroup, data]) => ({ muscleGroup, volume: data.volume, sessions: data.sessionIds.size }))
    .sort((a, b) => b.volume - a.volume)
}

// Hypertrofi: Hårda set per muskelgrupp för en given vecka
export async function getWeeklyHardSetsPerMuscleGroup(weekStartDate: string): Promise<{ muscleGroup: string; sets: number }[]> {
  const db = await getDB()
  const [sessions, exercises] = await Promise.all([
    db.getAll('sessions'),
    db.getAll('exercises')
  ])

  const exerciseMuscleMap = new Map(exercises.map(e => [e.id, e.muscleGroup || 'Övrigt']))
  const weekEndDate = parseLocalDate(weekStartDate)
  weekEndDate.setDate(weekEndDate.getDate() + 6)
  const weekEndISO = localDateISO(weekEndDate)

  const map = new Map<string, number>()
  for (const s of sessions) {
    if (s.date >= weekStartDate && s.date <= weekEndISO) {
      for (const ex of s.exercises) {
        const mg = exerciseMuscleMap.get(ex.exerciseId) || 'Övrigt'
        // Räkna antal set (varje setEntry i ett pass representerar 1 eller fler set)
        const totalSets = ex.setEntries.reduce((sum, set) => sum + (set.sets || 1), 0)
        map.set(mg, (map.get(mg) || 0) + totalSets)
      }
    }
  }

  return Array.from(map.entries())
    .map(([muscleGroup, sets]) => ({ muscleGroup, sets }))
    .sort((a, b) => b.sets - a.sets)
}

// Kroppsvikt: ett värde per dag, samma datum skriver över. Nyast först.
export async function getBodyWeights(): Promise<BodyWeight[]> {
  const db = await getDB()
  return (await db.getAll('bodyWeight')).sort((a, b) => b.date.localeCompare(a.date))
}

export async function saveBodyWeight(date: string, kg: number): Promise<void> {
  const db = await getDB()
  await db.put('bodyWeight', { date, kg: Math.round(kg * 10) / 10 })
  syncCloudData()
}

export async function deleteBodyWeight(date: string): Promise<void> {
  const db = await getDB()
  await db.delete('bodyWeight', date)
  syncCloudData()
}

// Export/Import. Snapshotens samlingar: de fyra i domänmodellen plus kroppsvikten.
const SNAPSHOT_STORES = ['templates', 'exercises', 'sessions', 'exerciseHistory', 'bodyWeight'] as const

export async function exportAllData(): Promise<string> {
  const db = await getDB()
  const tx = db.transaction(SNAPSHOT_STORES, 'readonly')
  const [templates, exercises, sessions, history, bodyWeight] = await Promise.all([
    tx.objectStore('templates').getAll(),
    tx.objectStore('exercises').getAll(),
    tx.objectStore('sessions').getAll(),
    tx.objectStore('exerciseHistory').getAll(),
    tx.objectStore('bodyWeight').getAll()
  ])
  await tx.done
  return JSON.stringify({ templates, exercises, sessions, exerciseHistory: history, bodyWeight }, null, 2)
}

async function readLocalSnapshot(): Promise<SnapshotData> {
  return JSON.parse(await exportAllData()) as SnapshotData
}

export async function importAllData(json: string): Promise<void> {
  await replaceDataInLocal(parseImportData(json))
  await uploadSnapshot()
}

/** Ersätt den lokala cachen med en hel snapshot: D1:s auktoritativa eller en importerad JSON. */
async function replaceDataInLocal(data: SnapshotData): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(SNAPSHOT_STORES, 'readwrite')
  await Promise.all(SNAPSHOT_STORES.map(store => tx.objectStore(store).clear()))
  for (const t of data.templates) await tx.objectStore('templates').put(t)
  for (const e of data.exercises) await tx.objectStore('exercises').put(e)
  for (const s of data.sessions) await tx.objectStore('sessions').put(s)
  for (const h of data.exerciseHistory) await tx.objectStore('exerciseHistory').put(h)
  // Serverns snapshot kommer råa: en äldre D1-snapshot saknar bodyWeight
  for (const b of data.bodyWeight ?? []) await tx.objectStore('bodyWeight').put(b)
  await tx.done
}

function exerciseKey(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * Återställer en tidigare version från kontot ("Tidigare versioner" i Inställningar): servern
 * skriver den som en ny revision och enheten läser in den. Inget raderas på servern.
 */
export async function restoreCloudVersion(revision: number): Promise<void> {
  // Versionen man lämnar ska gå att hämta tillbaka, och det osynkade finns bara här
  if (await hasUnsyncedChanges()) {
    throw new Error('Enheten har ändringar som inte är sparade på kontot, och de skulle försvinna. Ladda om sidan och försök igen.')
  }
  await restoreCloudRevision(revision, readLocalSnapshot)
  await loadSnapshotFromCloud(readLocalSnapshot, replaceDataInLocal)
}

function sessionKey(date: string, templateName: string): string {
  return `${date} ${templateName}`
}

/** @param seedEmpty seeda en tom databas med Excel-historiken. Förval: bara utan moln, en ny användare i D1 startar tom. */
export async function syncSeed(seedEmpty = !isCloudSyncConfigured()): Promise<{ sessionsAdded: number; exercisesAdded: number; replaced: boolean }> {
  const replaced = await loadSnapshotFromCloud(readLocalSnapshot, replaceDataInLocal)
  const backfilled = await backfillExerciseMeta()

  const db = await getDB()
  const [existingExercises, existingTemplates, existingSessions] = await Promise.all([
    db.getAll('exercises'),
    db.getAll('templates'),
    db.getAll('sessions')
  ])

  // Seeden är en engångsimport i en tom databas. Den var additiv vid varje uppstart,
  // och då kom varje raderat seedpass tillbaka nästa gång appen laddades.
  if (!seedEmpty || existingExercises.length || existingTemplates.length || existingSessions.length) {
    // Det lokala är just läst från D1: bara en backfill ger något nytt att ladda upp
    if (backfilled) syncCloudData()
    return { sessionsAdded: 0, exercisesAdded: 0, replaced }
  }

  const { seedTemplates, seedExercises, seedSessions } = await import('../db/seedData')

  const exerciseIdByName = new Map(existingExercises.map(e => [exerciseKey(e.name), e.id]))
  const templateIdByName = new Map(existingTemplates.map(t => [exerciseKey(t.name), t.id]))
  const haveSession = new Set(existingSessions.map(s => sessionKey(s.date, s.templateName)))
  const seedNameById = new Map(seedExercises.map(e => [e.id, e.name]))

  const newExercises: Exercise[] = []
  for (const e of seedExercises) {
    if (exerciseIdByName.has(exerciseKey(e.name))) continue
    exerciseIdByName.set(exerciseKey(e.name), e.id)
    const mg = MUSCLE_GROUP_MAP[e.name]
    const eq = EQUIPMENT_MAP[e.name]
    const kind = KIND_MAP[e.name]
    newExercises.push({ ...e, ...(mg ? { muscleGroup: mg } : {}), ...(eq ? { equipment: eq } : {}), ...(kind ? { kind } : {}) })
  }

  const newTemplates: Template[] = []
  for (const t of seedTemplates) {
    if (templateIdByName.has(exerciseKey(t.name))) continue
    if (t.name === 'undefined') continue
    templateIdByName.set(exerciseKey(t.name), t.id)
    newTemplates.push({
      ...t,
      exercises: t.exercises.map(te => {
        const migrated = migrateTemplateExercise(te as unknown as LegacyTemplateExercise)
        const cleanMigrated = {
          ...migrated,
          exerciseId: exerciseIdByName.get(exerciseKey(seedNameById.get(te.exerciseId) ?? '')) ?? te.exerciseId,
          defaultSetEntry: {
            sets: migrated.defaultSetEntry.sets || 0,
            reps: migrated.defaultSetEntry.reps || 0,
            weight: migrated.defaultSetEntry.weight || 0
          }
        }
        return cleanMigrated
      })
    })
  }

  const newSessions: Session[] = []
  const newHistory: ExerciseHistory[] = []
  for (const s of seedSessions) {
    if (haveSession.has(sessionKey(s.date, s.templateName))) continue
    const migratedSession = migrateSession(s as LegacySession)
    migratedSession.templateId = templateIdByName.get(exerciseKey(s.templateName)) ?? s.templateId
    
    migratedSession.exercises = migratedSession.exercises.map(e => ({
      ...e,
      exerciseId: exerciseIdByName.get(exerciseKey(e.exerciseName)) ?? e.exerciseId
    }))
    
    newSessions.push(migratedSession)
    
    for (const e of migratedSession.exercises) {
      const totalVolume = setsVolume(e.setEntries)
      newHistory.push({
        id: `${s.id}-${e.order}`,
        date: s.date,
        exerciseId: e.exerciseId,
        exerciseName: e.exerciseName,
        setEntries: e.setEntries,
        volume: totalVolume,
        sessionId: s.id
      })
    }
  }

  if (!newExercises.length && !newTemplates.length && !newSessions.length) {
    syncCloudData()
    return { sessionsAdded: 0, exercisesAdded: 0, replaced }
  }

  const tx = db.transaction(['templates', 'exercises', 'sessions', 'exerciseHistory'], 'readwrite')
  for (const e of newExercises) await tx.objectStore('exercises').put(e)
  for (const t of newTemplates) await tx.objectStore('templates').put(t)
  for (const s of newSessions) await tx.objectStore('sessions').put(s)
  for (const h of newHistory) await tx.objectStore('exerciseHistory').put(h)
  await tx.done

  syncCloudData()

  return { sessionsAdded: newSessions.length, exercisesAdded: newExercises.length, replaced }
}

/** Textcell: citattecken dubblas och en ledande formelstart får en apostrof, så Excel inte kör den (OWASP 2026-11-24, A03). */
function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""')}"`
}

export async function exportSessionsCSV(): Promise<string> {
  const [sessions, perSide] = await Promise.all([getAllSessions(), getPerSideIds()])
  const headers = ['Datum', 'Pass', 'Övning', 'Set', 'Reps', 'Vikt (kg)', 'Volym']
  // Svenskt Excel: semikolon som avgränsare och decimalkomma, annars hamnar raden i en kolumn
  // och 18.75 blir text eller datum
  const num = (n: number) => String(n).replace('.', ',')
  const rows = [headers.join(';')]
  for (const s of sessions) {
    for (const e of s.exercises) {
      for (const set of e.setEntries) {
        rows.push([
          s.date,
          csvText(s.templateName),
          csvText(e.exerciseName),
          num(set.sets),
          num(set.reps),
          num(set.weight),
          num(setVolume(set, perSide.has(e.exerciseId)))
        ].join(';'))
      }
    }
  }
  return rows.join('\n')
}

/** Finns det något på enheten som kontot kanske saknar? Försöker ladda upp det först. Fråga före signOutAndClear. */
export async function hasUnsyncedChanges(): Promise<boolean> {
  if (await isCloudInSync(readLocalSnapshot)) return false
  return uploadSnapshot().then(() => false, () => true)
}

/**
 * Utloggning tömmer enheten: passen, det pågående passet, det egna ansiktet, träningspartnern, serverrevisionen och
 * kontomärket. Nästa konto på samma enhet startar från sin egen D1-snapshot, aldrig
 * från förra kontots (OWASP 2026-09-16, A01). Säkerhetskopians filhandtag är
 * enhetens och lämnas.
 */
export async function signOutAndClear(): Promise<void> {
  await signOutUser()
  const db = await getDB()
  const tx = db.transaction([...SNAPSHOT_STORES, 'settings', 'activeWorkout'], 'readwrite')
  await Promise.all([
    ...SNAPSHOT_STORES.map(store => tx.objectStore(store).clear()),
    ...[...CLOUD_SETTING_KEYS, OWN_FACE_KEY, PARTNER_KEY].map(key => tx.objectStore('settings').delete(key)),
    tx.objectStore('activeWorkout').clear()
  ])
  await tx.done
  clearFormDrafts()
}

export async function clearAllData(): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(SNAPSHOT_STORES, 'readwrite')
  await Promise.all(SNAPSHOT_STORES.map(store => tx.objectStore(store).clear()))
  await tx.done
  await uploadSnapshot()
}

/** Laddar upp det lokala och kastar om det inte gick: import, "Radera all data" och utloggning måste veta. */
export async function uploadSnapshot(): Promise<void> {
  await syncSnapshot(readLocalSnapshot)
}

/**
 * Synken efter en vanlig sparning. Den lokala skrivningen är redan klar, så ett synkfel får inte se ut
 * som en misslyckad sparning: vyn bad om ett nytt försök, som gav passet två gånger. Felet står i
 * synkbannern (setSyncError) tills en synk lyckas. Ingen väntar på svaret: på ett nät som hänger stod
 * Slutför annars på "Sparar pass…" i 30 sekunder.
 */
function syncCloudData(): void {
  uploadSnapshot().catch(error => console.error('Sparat på enheten men inte i molnet:', error))
}
