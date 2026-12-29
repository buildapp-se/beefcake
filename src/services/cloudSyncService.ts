import { getDB } from '../models'
import { getCurrentUid, getIdToken } from './authService'
import { clearDraftBackup } from '../lib/draftBackup'
import {
  emptySnapshot,
  hasTrainingData,
  mergeGuestIntoAccount,
  selectAuthoritativeSnapshot,
  type SnapshotData
} from '../lib/snapshot'

export type { SnapshotData } from '../lib/snapshot'

interface ServerSnapshot {
  revision: number
  data: SnapshotData | null
}

const REVISION_SETTING_KEY = 'server-revision'
/** Vilket konto den lokala datan hör till. Sätts när D1 lästs in, kontrolleras före varje uppladdning. */
const OWNER_SETTING_KEY = 'owner-uid'
/** Kontomärket för data loggad utan konto: den enda lokala data som får följa med in i ett konto. */
const GUEST_OWNER = 'guest'
/** Kontomärket medan data byts från en ägare till en annan: matchar inget konto och ingen gäst. */
const SWITCHING_OWNER = 'switching'
/** Fingeravtryck av det kontot senast bevisligen hade gemensamt med enheten. Skiljer sig det lokala finns något osynkat. */
const SYNCED_SETTING_KEY = 'synced-snapshot'
/** Fingeravtryck av den senaste uppladdningen, sparat innan den skickas: så känns den igen om svaret försvinner. */
const UPLOADING_SETTING_KEY = 'uploading-snapshot'
/** Skrevs före 2026-12-23 när gästens pass väntade på uppladdning; läses bara när SYNCED saknas. */
const PENDING_SETTING_KEY = 'guest-merge-pending'
const SNAPSHOT_STORES = ['templates', 'exercises', 'sessions', 'exerciseHistory', 'bodyWeight'] as const
/** Inställningarna som töms vid utloggning, tillsammans med passen (OWASP 2026-09-16, A01). */
export const CLOUD_SETTING_KEYS = [REVISION_SETTING_KEY, OWNER_SETTING_KEY, SYNCED_SETTING_KEY, UPLOADING_SETTING_KEY, PENDING_SETTING_KEY] as const
const apiUrl = typeof import.meta.env.VITE_BEEFCAKE_API_URL === 'string'
  ? import.meta.env.VITE_BEEFCAKE_API_URL.replace(/\/$/, '')
  : ''
let syncQueue: Promise<void> = Promise.resolve()
let syncError: string | null = null
const syncErrorListeners = new Set<(error: string | null) => void>()

export function isCloudSyncConfigured(): boolean {
  return apiUrl.length > 0
}

async function getKnownRevision(): Promise<number> {
  const db = await getDB()
  const setting = await db.get('settings', REVISION_SETTING_KEY)
  const value = setting?.value
  return typeof value === 'number' ? value : 0
}

async function setKnownRevision(revision: number): Promise<void> {
  const db = await getDB()
  await db.put('settings', { key: REVISION_SETTING_KEY, value: revision })
}

/**
 * Samma innehåll ger samma fingeravtryck oavsett ordning: IndexedDB svarar i nyckelordning, en hopslagning
 * inte. En hash, aldrig innehållet: en synk som blir klar efter utloggningen får inte lämna kvar passen.
 */
async function fingerprint(snapshot: SnapshotData | null): Promise<string> {
  const s = snapshot ?? emptySnapshot()
  const sorted = <T,>(rows: T[] | undefined, key: (row: T) => string) =>
    [...rows ?? []].sort((a, b) => key(a) < key(b) ? -1 : 1)
  const text = JSON.stringify([
    sorted(s.templates, x => x.id), sorted(s.exercises, x => x.id), sorted(s.sessions, x => x.id),
    sorted(s.exerciseHistory, x => x.id), sorted(s.bodyWeight, x => x.date)
  ])
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Var på servern det lokala utgår från. Läses alltid före det lokala: en annan flik kan synka däremellan, och
 * en ny revision ihop med gammal data skulle skriva över den flikens pass. Omvänt blir det bara en konflikt.
 */
interface SyncBase { revision: number; uploading: unknown }

async function readBase(): Promise<SyncBase> {
  const db = await getDB()
  return { revision: await getKnownRevision(), uploading: (await db.get('settings', UPLOADING_SETTING_KEY))?.value }
}

/** Ligger enhetens egen uppladdning överst på servern, fast svaret aldrig kom, är det den revisionen det lokala bygger på. */
async function baseRevision(base: SyncBase, server: ServerSnapshot): Promise<number> {
  return server.revision !== base.revision && server.data && await fingerprint(server.data) === base.uploading
    ? server.revision : base.revision
}

async function setSynced(value: string): Promise<void> {
  const db = await getDB()
  await db.put('settings', { key: SYNCED_SETTING_KEY, value })
  await db.put('settings', { key: PENDING_SETTING_KEY, value: false })
  // Uppladdningen är bekräftad: kvar skulle märket ta en återställd version för enhetens egen uppladdning
  await db.put('settings', { key: UPLOADING_SETTING_KEY, value: null })
}

async function hasUnsynced(local: SnapshotData): Promise<boolean> {
  const db = await getDB()
  const synced = (await db.get('settings', SYNCED_SETTING_KEY))?.value
  if (typeof synced === 'string') return await fingerprint(local) !== synced
  return (await db.get('settings', PENDING_SETTING_KEY))?.value === true
}

export async function getKnownOwner(): Promise<string | null> {
  const db = await getDB()
  const value = (await db.get('settings', OWNER_SETTING_KEY))?.value
  return typeof value === 'string' ? value : null
}

/** Halvskrivna formulär och kopian av det pågående passet hör till kontot. Bara appens egna: buildapp.se delas med andra appar. */
export function clearFormDrafts(): void {
  clearDraftBackup()
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('beefcake-')) sessionStorage.removeItem(key)
  } catch { /* Utan sessionStorage finns inga utkast */ }
}

async function setKnownOwner(uid: string | null): Promise<void> {
  const db = await getDB()
  await db.put('settings', { key: OWNER_SETTING_KEY, value: uid })
}

/**
 * Utan inloggad användare: får appen användas som gäst? Ja om enheten är gästens eller tom
 * (tom märks som gästens). Data som hör till ett konto, med märke eller äldre utan märke,
 * kräver inloggning som förut, så att en utgången session inte visar eller blandar kontots pass.
 */
export async function canBrowseAsGuest(): Promise<boolean> {
  const owner = await getKnownOwner()
  if (owner === GUEST_OWNER) return true
  if (owner !== null) return false
  const db = await getDB()
  const counts = await Promise.all(SNAPSHOT_STORES.map(store => db.count(store)))
  if (counts.some(count => count > 0)) return false
  await setKnownOwner(GUEST_OWNER)
  return true
}

function setSyncError(error: string | null): void {
  syncError = error
  for (const listener of syncErrorListeners) listener(error)
}

export function getCloudSyncError(): string | null {
  return syncError
}

/** Har kontot det som ligger på enheten? Läses ur märket, inte ur syncError: en annan flik kan ha misslyckats. */
export async function isCloudInSync(readLocal: () => Promise<SnapshotData>): Promise<boolean> {
  await syncQueue
  const db = await getDB()
  const synced = (await db.get('settings', SYNCED_SETTING_KEY))?.value
  return typeof synced === 'string' ? await fingerprint(await readLocal()) === synced : syncError === null
}

export function subscribeToCloudSyncError(listener: (error: string | null) => void): () => void {
  syncErrorListeners.add(listener)
  return () => {
    syncErrorListeners.delete(listener)
  }
}

/** Firebase ID-token i varje anrop. Workern verifierar den och läser e-postadressen ur den. */
async function authHeaders(): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await getIdToken()}` }
}

async function getServerSnapshot(): Promise<ServerSnapshot> {
  const response = await fetch(`${apiUrl}/api/snapshot`, { headers: await authHeaders(), signal: timeoutSignal() })
  if (!response.ok) throw new Error(`Servern kunde inte läsas (${response.status}).`)
  return response.json() as Promise<ServerSnapshot>
}

/** Läser det lokala först när kön är framme: en inläsning före i kön kan ha lagt till en annan enhets pass. */
export async function syncSnapshot(readLocal: () => Promise<SnapshotData>): Promise<void> {
  const next = syncQueue.then(async () => {
    if (!isCloudSyncConfigured()) return
    const base = await readBase()
    await syncSnapshotNow(await readLocal(), base)
  })
  syncQueue = next.catch(() => undefined)
  return next
}

/**
 * Får det lokala visas för kontot när D1 inte gick att läsa? Ja om det är kontots eget,
 * gästens eller tomt; ett annat kontos pass (med märke eller äldre utan) aldrig.
 */
export async function mayShowLocalData(uid: string): Promise<boolean> {
  return await isLocalDataOwnedBy(uid) || await canBrowseAsGuest()
}

/** Sant när enheten redan bär det här kontots D1-snapshot: appen kan visas innan servern svarat. */
export async function isLocalDataOwnedBy(uid: string): Promise<boolean> {
  return (await getKnownOwner()) === uid
}

/**
 * Läser D1 och ersätter det lokala med serverns snapshot. Svarar sant när det lokala skrevs om.
 * Osynkat kastas aldrig: har kontot inte ändrats sedan sist laddas det lokala upp, har en annan
 * enhet sparat slås de ihop (beslut 2026-12-23, ersätter "D1 är sanningen, alltid").
 * Går i samma kö som sparningarna: appen kan redan vara igång när servern svarar.
 */
export async function loadSnapshotFromCloud(
  readLocal: () => Promise<SnapshotData>,
  replaceLocalSnapshot: (snapshot: SnapshotData) => Promise<void>
): Promise<boolean> {
  const next = syncQueue.then(() => loadSnapshotNow(readLocal, replaceLocalSnapshot))
  syncQueue = next.then(() => undefined, () => undefined)
  return next
}

async function loadSnapshotNow(
  readLocal: () => Promise<SnapshotData>,
  replaceLocalSnapshot: (snapshot: SnapshotData) => Promise<void>
): Promise<boolean> {
  if (!isCloudSyncConfigured()) return false

  try {
    const base = await readBase()
    const local = await readLocal()
    const before = JSON.stringify(local)
    const server = await getServerSnapshot()
    const uid = await getCurrentUid()
    const owner = await getKnownOwner()
    // Samma revision som enheten känner till: det lokala är en ren fortsättning, ladda upp det som det är.
    // En tömd enhet får inte tömma kontot, då gäller servern.
    const sameContent = await fingerprint(local) === await fingerprint(server.data)
    if (owner !== null && owner === uid && server.revision === await baseRevision(base, server)
      && hasTrainingData(local) && !sameContent) {
      // Misslyckas det visar synkbannern felet och det lokala ligger kvar till nästa försök
      await syncSnapshotNow(local, base).catch(() => undefined)
      return false
    }
    // Gästens pass, och pass som aldrig kom upp innan en annan enhet sparade, slås ihop med kontot
    // (samma id läggs inte till två gånger).
    // shortcut: kontot vinner på samma id, så en osynkad ändring av ett gammalt pass går förlorad, och ett
    // pass raderat på den andra enheten kommer tillbaka; jämför per rad mot SYNCED om det blir vanligt
    const unsynced = owner === GUEST_OWNER || (owner !== null && owner === uid && await hasUnsynced(local))
    const guest = unsynced && hasTrainingData(local) ? local : null
    // Ett pass som öppnats igen är ersatt av det pågående, eller av det som slutfördes på nytt
    const replaced = guest ? (await (await getDB()).get('activeWorkout', 'finished'))?.replaced ?? [] : []
    const account = selectAuthoritativeSnapshot(server.data)
    const snapshot = guest
      ? mergeGuestIntoAccount({ ...account, sessions: account.sessions.filter(s => !replaced.includes(s.id)), exerciseHistory: account.exerciseHistory.filter(h => !replaced.includes(h.sessionId)) }, guest)
      : selectAuthoritativeSnapshot(server.data)
    if (owner !== null && owner === uid) {
      // Vanliga fallet: enheten har redan exakt serverns snapshot, inget att skriva om
      if (!guest && server.revision === base.revision && sameContent) {
        await setSynced(await fingerprint(local))
        setSyncError(null)
        return false
      }
      // Något sparades medan servern svarade: skriv inte över det. Sparningens egen synk
      // står näst i kön och visar konflikten.
      // ponytail: jämförelsen och omskrivningen är inte en transaktion, några ms glapp kvar.
      if (JSON.stringify(await readLocal()) !== before) return false
    }
    if (owner !== uid) {
      // Ett påbörjat pass är också förra ägarens. Bara gästens får följa med in i kontot.
      if (owner !== GUEST_OWNER) {
        await (await getDB()).clear('activeWorkout')
        clearFormDrafts()
      }
      // Stängs appen mitt i bytet får kontots data aldrig ligga under förra ägarens märke. Gästens pass
      // räknas som osynkade ('' är aldrig lika), ett annat kontos rester går varken att visa eller ladda upp.
      if (guest) await setSynced('')
      if (guest || owner !== null) await setKnownOwner(guest ? uid : SWITCHING_OWNER)
    }
    await replaceLocalSnapshot(snapshot)
    await setSynced(await fingerprint(server.data))
    await setKnownRevision(server.revision)
    await setKnownOwner(uid)
    setSyncError(null)
    // Misslyckas uppladdningen visar synkbannern felet, och nästa sparning eller start försöker igen
    if (guest) await syncSnapshotNow(snapshot, { ...base, revision: server.revision }).catch(() => undefined)
    return true
  } catch (error) {
    const message = syncErrorMessage(error, 'D1 kunde inte läsas.')
    setSyncError(message)
    throw new Error(message, { cause: error })
  }
}

async function syncSnapshotNow(snapshot: SnapshotData, base: SyncBase): Promise<void> {
  if (!isCloudSyncConfigured()) return

  try {
    // Gäst: allt stannar på enheten tills ett konto loggar in (loadSnapshotFromCloud tar med det)
    const uid = await getCurrentUid()
    if (uid === null) return
    // Kontobyte utan att D1 hunnit läsas in: det lokala hör till ett annat konto och
    // får inte laddas upp under det här. Utan märke (ny enhet) räcker revisionsspärren.
    const owner = await getKnownOwner()
    if (owner !== null && owner !== uid) {
      throw new Error('Datan på enheten hör till ett annat konto. Ladda om sidan.')
    }
    const server = await getServerSnapshot()
    const knownRevision = await baseRevision(base, server)
    const data = snapshot
    let expectedRevision = knownRevision

    // Före konfliktspärren: försvann svaret på en uppladdning ligger allt redan på servern, under en ny revision
    if (server.data && JSON.stringify(data) === JSON.stringify(server.data)) {
      await setKnownRevision(server.revision)
      await setSynced(await fingerprint(data))
      setSyncError(null)
      return
    }

    if (server.revision === 0 && server.data === null) {
      expectedRevision = 0
    } else if (knownRevision === 0 && server.data) {
      throw new Error('Serverdata finns men den lokala revisionen saknas. Ladda om sidan innan du sparar.')
    } else if (server.revision !== knownRevision) {
      throw new Error(`Serverkonflikt: lokal revision ${knownRevision}, serverrevision ${server.revision}.`)
    }

    // Går märket inte att spara (fullt minne) laddas passen upp ändå
    await (await getDB()).put('settings', { key: UPLOADING_SETTING_KEY, value: await fingerprint(data) }).catch(() => undefined)
    const response = await fetch(`${apiUrl}/api/snapshot`, {
      method: 'POST',
      signal: timeoutSignal(),
      headers: { ...await authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision, data })
    })
    if (!response.ok) {
      if (response.status === 409) throw new Error('Servern har ändrats. Ingen lokal data skrevs över.')
      throw new Error(`Servern kunde inte spara (${response.status}).`)
    }

    const result = await response.json() as { revision: number }
    await setKnownRevision(result.revision)
    await setSynced(await fingerprint(data))
    setSyncError(null)
  } catch (error) {
    const message = syncErrorMessage(error, 'D1 kunde inte spara snapshoten.')
    setSyncError(message)
    throw new Error(message, { cause: error })
  }
}

/** Latmask-mejlet, valfritt per konto. Bor i D1, inte i snapshoten: det är ingen träningsdata. */
export async function getReminderEnabled(): Promise<boolean> {
  const response = await fetch(`${apiUrl}/api/reminders`, { headers: await authHeaders(), signal: timeoutSignal() })
  if (!response.ok) throw new Error(`Inställningen kunde inte läsas (${response.status}).`)
  return ((await response.json()) as { enabled: boolean }).enabled
}

export async function setReminderEnabled(enabled: boolean): Promise<void> {
  const response = await fetch(`${apiUrl}/api/reminders`, {
    method: 'PUT',
    signal: timeoutSignal(),
    headers: { ...await authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled })
  })
  if (!response.ok) throw new Error(`Inställningen kunde inte sparas (${response.status}).`)
}

export interface CloudRevision { revision: number; createdAt: string; sessions: number }

/** Sparade versioner på kontot, nyast först: de 20 senaste och månadens första två år bakåt. */
export async function listCloudRevisions(): Promise<CloudRevision[]> {
  const response = await fetch(`${apiUrl}/api/revisions`, { headers: await authHeaders(), signal: timeoutSignal() })
  if (!response.ok) throw new Error(`Versionerna kunde inte läsas (${response.status}).`)
  return ((await response.json()) as { revisions: CloudRevision[] }).revisions
}

/**
 * Återställer en tidigare version: servern skriver den som en ny revision, inget raderas.
 * Går i samma kö som sparningarna. Det lokala byts först när anroparen läser in D1 igen (syncSeed).
 */
export async function restoreCloudRevision(revision: number, readLocal: () => Promise<SnapshotData>): Promise<void> {
  const next = syncQueue.then(async () => {
    const local = await readLocal()
    const response = await fetch(`${apiUrl}/api/restore`, {
      method: 'POST',
      signal: timeoutSignal(),
      headers: { ...await authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, expectedRevision: await getKnownRevision() })
    })
    if (response.status === 409) throw new Error('En annan enhet har sparat sedan sidan laddades. Ladda om sidan och försök igen.')
    if (!response.ok) throw new Error(`Versionen kunde inte återställas (${response.status}).`)
    // Det lokala är den version användaren valde bort och räknas inte som osynkat. Loggas något mer
    // innan den återställda lästs in är det osynkat, och då slås de ihop
    await setSynced(await fingerprint(local))
  })
  syncQueue = next.catch(() => undefined)
  return next
}

const MAX_ERROR_REPORTS = 5
const reportedErrors = new Set<string>()

/**
 * Skickar ett okänt fel (window.onerror, unhandledrejection) till Workern: meddelande, rutt och
 * byggversion, aldrig något ur passen. Bara inloggad med moln; högst MAX_ERROR_REPORTS olika
 * meddelanden per sidladdning, så ett fel i en slinga inte äter dagskvoten för sparningar.
 * Kastar aldrig: ett fel i felrapporten får inte bli ett nytt fel.
 */
export async function reportClientError(message: string, route: string): Promise<void> {
  try {
    const text = message.slice(0, 500)
    if (!isCloudSyncConfigured() || !text || reportedErrors.has(text) || reportedErrors.size >= MAX_ERROR_REPORTS) return
    if (!(await getCurrentUid())) return
    reportedErrors.add(text)
    await fetch(`${apiUrl}/api/client-error`, {
      method: 'POST',
      signal: timeoutSignal(),
      headers: { ...await authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, route: route.slice(0, 200), build: String(import.meta.env.VITE_BUILD ?? 'dev') })
    })
  } catch { /* se ovan */ }
}

/**
 * Varje anrop ger upp efter en stund: ett nät som tar emot men aldrig svarar (hotell-wifi,
 * dålig täckning) lämnade annars "Hämtar dina pass…" på skärmen för alltid (nattpass 14).
 * ponytail: ett tak för alla anrop, snapshoten är störst; dela upp om den växer förbi några MB
 */
const REQUEST_TIMEOUT_MS = 30_000

function timeoutSignal(): AbortSignal {
  return AbortSignal.timeout(REQUEST_TIMEOUT_MS)
}

/** fetch kastar TypeError med webbläsarens engelska ("Failed to fetch", "Load failed") när nätet är borta. */
function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError && /fetch|load failed|network/i.test(error.message)
}

function syncErrorMessage(error: unknown, fallback: string): string {
  const noContact = error instanceof DOMException && error.name === 'TimeoutError' ? 'Servern svarar inte.'
    : isNetworkError(error) ? 'Ingen kontakt med servern.' : null
  if (noContact) return `${noContact} Ändringarna finns på den här enheten men inte på kontot. De sparas där när du har nät igen.`
  const detail = error instanceof Error && error.message ? error.message : fallback
  return `${detail} Ändringarna finns kvar på denna enhet men är inte sparade i D1.`
}
