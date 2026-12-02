import { authenticate, ApiError } from './auth'
import { validateSnapshot } from '../../src/lib/importValidation'
import { sendReminderEmail } from './email'
import { lazyDays, stockholmToday } from './reminders'

// RESEND_API_KEY är en secret och saknas i de genererade typerna
type ReminderEnv = Env & { RESEND_API_KEY?: string }

interface SnapshotRow {
  revision: number
  payload: string
  created_at: string
}

// Taken som håller den delade D1-kvoten (OWASP-granskningen 2026-09-16): registreringen
// är öppen, så gränsen måste sitta i koden. Största riktiga snapshot 2026-09-16 var
// 568 KB efter 25 revisioner, så 2 MB ger utrymme utan att ett konto kan fylla lagret.
const MAX_PAYLOAD_BYTES = 2_000_000
const KEEP_REVISIONS = 20
// Utöver de senaste: första revisionen varje månad, så ett fel som upptäcks sent går att backa
// längre än 20 sparningar. Lagret per konto är högst (KEEP_REVISIONS + KEEP_MONTHLY) × MAX_PAYLOAD_BYTES.
const KEEP_MONTHLY = 24
const MAX_WRITES_PER_DAY = 300
// Felrapporter från klienten: de senaste per konto, korta fält. Delar dagskvoten med sparningarna.
const KEEP_CLIENT_ERRORS = 50
const MAX_CLIENT_ERROR_BYTES = 2_048

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('origin')
    const headers = corsHeaders(origin, env.FRONTEND_ORIGINS)

    try {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
      if (origin && !isAllowedOrigin(origin, env.FRONTEND_ORIGINS)) {
        throw new ApiError(403, 'origin_not_allowed', 'The request origin is not allowed.')
      }

      const user = await authenticate(request, env)
      const url = new URL(request.url)

      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json({ ok: true }, 200, headers)
      }
      if (url.pathname === '/api/snapshot' && request.method === 'GET') {
        return await readSnapshot(env.DB, user.email, headers)
      }
      if (url.pathname === '/api/snapshot' && request.method === 'POST') {
        return await writeSnapshot(request, env.DB, user.email, headers)
      }
      if (url.pathname === '/api/reminders' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT enabled FROM reminders WHERE owner = ?').bind(user.email).first<{ enabled: number }>()
        return json({ enabled: row?.enabled === 1 }, 200, headers)
      }
      if (url.pathname === '/api/reminders' && request.method === 'PUT') {
        return await writeReminderSetting(request, env.DB, user.email, headers)
      }
      if (url.pathname === '/api/revisions' && request.method === 'GET') {
        return await listRevisions(env.DB, user.email, headers)
      }
      if (url.pathname === '/api/restore' && request.method === 'POST') {
        return await restoreRevision(request, env.DB, user.email, headers)
      }
      if (url.pathname === '/api/client-error' && request.method === 'POST') {
        return await writeClientError(request, env.DB, user.email, headers)
      }

      throw new ApiError(404, 'not_found', 'Route not found.')
    } catch (error) {
      return errorResponse(error, headers)
    }
  },

  // Latmask-mejlet, en gång per dag. Tiden i wrangler.jsonc är UTC.
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sendLazyReminders(env, new Date(event.scheduledTime)))
  }
} satisfies ExportedHandler<Env>

async function writeReminderSetting(request: Request, db: D1Database, owner: string, headers: Headers): Promise<Response> {
  await enforceDailyWriteQuota(db, owner, new Date().toISOString().slice(0, 10))
  // Kroppen är {"enabled": true}: allt över en kilobyte avvisas
  const raw = await readLimitedBody(request, 1_024)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'invalid_body', 'Fel format.')
  }
  if (!isRecord(body) || typeof body.enabled !== 'boolean') throw new ApiError(400, 'invalid_body', 'Fel format.')
  await db.prepare(
    'INSERT INTO reminders (owner, enabled) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET enabled = excluded.enabled'
  ).bind(owner, body.enabled ? 1 : 0).run()
  return json({ enabled: body.enabled }, 200, headers)
}

/**
 * Ett okänt fel på telefonen ska gå att läsa utan att koppla den till en dator. Sparar bara
 * felmeddelande, rutt och byggversion, kapade, och de KEEP_CLIENT_ERRORS senaste per konto.
 * Läses med: wrangler d1 execute beefcake --remote --command "SELECT * FROM client_errors ORDER BY id DESC LIMIT 20"
 */
async function writeClientError(request: Request, db: D1Database, owner: string, headers: Headers): Promise<Response> {
  const createdAt = new Date().toISOString()
  await enforceDailyWriteQuota(db, owner, createdAt.slice(0, 10))
  const raw = await readLimitedBody(request, MAX_CLIENT_ERROR_BYTES)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'invalid_body', 'Fel format.')
  }
  if (!isRecord(body) || typeof body.message !== 'string' || typeof body.route !== 'string' || typeof body.build !== 'string') {
    throw new ApiError(400, 'invalid_body', 'Fel format.')
  }
  await db.prepare('INSERT INTO client_errors (owner, created_at, message, route, build) VALUES (?, ?, ?, ?, ?)')
    .bind(owner, createdAt, body.message.slice(0, 500), body.route.slice(0, 200), body.build.slice(0, 40)).run()
  await db.prepare(
    'DELETE FROM client_errors WHERE owner = ? AND id NOT IN (SELECT id FROM client_errors WHERE owner = ? ORDER BY id DESC LIMIT ?)'
  ).bind(owner, owner, KEEP_CLIENT_ERRORS).run()
  return json({ ok: true }, 201, headers)
}

/**
 * Ett brev per påslaget konto och dag när glappet är över MAX_GAP_DAYS. Läser senaste
 * snapshoten per konto (två konton, ingen optimering behövs). Ett misslyckat brev
 * loggas och stoppar inte de andra.
 */
export async function sendLazyReminders(env: ReminderEnv, now: Date): Promise<number> {
  if (!env.RESEND_API_KEY) {
    console.warn(JSON.stringify({ event: 'reminders_skipped', reason: 'RESEND_API_KEY saknas' }))
    return 0
  }
  const today = stockholmToday(now)
  const { results } = await env.DB.prepare('SELECT owner, last_sent FROM reminders WHERE enabled = 1').all<{ owner: string; last_sent: string | null }>()
  let sent = 0
  for (const r of results) {
    if (r.last_sent === today) continue
    // Ett kastat fel (nätet till Resend, D1) stoppar bara det här kontot (OWASP 2026-11-24, A04)
    try {
      const row = await latestRow(env.DB, r.owner)
      if (!row) continue
      const sessions = (JSON.parse(row.payload) as { sessions: { date: string }[] }).sessions
      const days = lazyDays(sessions.map(s => s.date), today)
      if (days === null) continue
      const status = await sendReminderEmail({ to: r.owner, days, appUrl: env.APP_URL }, env.RESEND_API_KEY)
      if (status >= 200 && status < 300) {
        await env.DB.prepare('UPDATE reminders SET last_sent = ? WHERE owner = ?').bind(today, r.owner).run()
        sent++
      } else {
        console.error(JSON.stringify({ event: 'reminder_failed', status }))
      }
    } catch (error) {
      console.error(JSON.stringify({ event: 'reminder_failed', error: safeMessage(error) }))
    }
  }
  return sent
}

async function latestRow(db: D1Database, owner: string): Promise<SnapshotRow | null> {
  return db.prepare(
    'SELECT revision, payload, created_at FROM snapshots WHERE owner = ? ORDER BY revision DESC LIMIT 1'
  ).bind(owner).first<SnapshotRow>()
}

async function readSnapshot(db: D1Database, owner: string, headers: Headers): Promise<Response> {
  const row = await latestRow(db, owner)

  if (!row) return json({ revision: 0, data: null }, 200, headers)
  return json({ revision: row.revision, data: JSON.parse(row.payload), updatedAt: row.created_at }, 200, headers)
}

async function writeSnapshot(request: Request, db: D1Database, owner: string, headers: Headers): Promise<Response> {
  // Kvoten före kroppen: en skrivning över taket kostar varken parsning eller D1-skrivning
  const createdAt = new Date().toISOString()
  await enforceDailyWriteQuota(db, owner, createdAt.slice(0, 10))
  const rawBody = await readLimitedBody(request, MAX_PAYLOAD_BYTES)

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    throw new ApiError(400, 'invalid_snapshot', 'Snapshoten har fel format.')
  }
  if (!isRecord(body) || typeof body.expectedRevision !== 'number') {
    throw new ApiError(400, 'invalid_snapshot', 'Snapshoten har fel format.')
  }
  // En äldre klient utan kroppsvikt skickar ingen bodyWeight alls (undefined). Då behålls
  // serverns senaste lista, annars nollas den vid varje skrivning från den gamla bundeln.
  // En tom lista är ett medvetet "raderat" från en ny klient och respekteras.
  if (isRecord(body.data) && body.data.bodyWeight === undefined) {
    const previous = await latestRow(db, owner)
    const kept = previous ? (JSON.parse(previous.payload) as { bodyWeight?: unknown }).bodyWeight : undefined
    if (kept !== undefined) body.data = { ...body.data, bodyWeight: kept }
  }

  // Samma domänvalidering som JSON-importen i klienten: D1 tar bara emot hela modellen
  let data: ReturnType<typeof validateSnapshot>
  try {
    data = validateSnapshot(body.data)
  } catch (error) {
    throw new ApiError(400, 'invalid_snapshot', safeMessage(error))
  }

  const payload = JSON.stringify(data)
  if (new TextEncoder().encode(payload).byteLength > MAX_PAYLOAD_BYTES) {
    throw new ApiError(413, 'payload_too_large', 'Snapshoten är för stor.')
  }

  return json(await insertRevision(db, owner, body.expectedRevision, payload, createdAt), 201, headers)
}

/** Sparade revisioner för "Tidigare versioner" i Inställningar, nyast först, utan innehållet. */
async function listRevisions(db: D1Database, owner: string, headers: Headers): Promise<Response> {
  const { results } = await db.prepare(
    `SELECT revision, created_at AS createdAt, json_array_length(payload, '$.sessions') AS sessions
     FROM snapshots WHERE owner = ? ORDER BY revision DESC`
  ).bind(owner).all<{ revision: number; createdAt: string; sessions: number }>()
  return json({ revisions: results }, 200, headers)
}

/**
 * Återställer en tidigare revision genom att skriva den som en ny: inget raderas, och versionen
 * man lämnade ligger kvar i listan. Samma revisionslås och dagskvot som en vanlig sparning.
 */
async function restoreRevision(request: Request, db: D1Database, owner: string, headers: Headers): Promise<Response> {
  const createdAt = new Date().toISOString()
  await enforceDailyWriteQuota(db, owner, createdAt.slice(0, 10))
  const raw = await readLimitedBody(request, 1_024)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'invalid_body', 'Fel format.')
  }
  if (!isRecord(body) || typeof body.revision !== 'number' || typeof body.expectedRevision !== 'number') {
    throw new ApiError(400, 'invalid_body', 'Fel format.')
  }
  const row = await db.prepare('SELECT payload FROM snapshots WHERE owner = ? AND revision = ?')
    .bind(owner, body.revision).first<{ payload: string }>()
  if (!row) throw new ApiError(404, 'revision_not_found', 'Versionen finns inte kvar.')
  return json(await insertRevision(db, owner, body.expectedRevision, row.payload, createdAt), 201, headers)
}

/** Skriver nästa revision om klienten känner till den senaste (annars 409) och gallrar de gamla. */
async function insertRevision(db: D1Database, owner: string, expectedRevision: number, payload: string, createdAt: string): Promise<{ revision: number; updatedAt: string }> {
  const result = await db.prepare(
    `INSERT INTO snapshots (owner, revision, payload, created_at)
     SELECT ?, ?, ?, ?
     WHERE (SELECT COALESCE(MAX(revision), 0) FROM snapshots WHERE owner = ?) = ?`
  ).bind(owner, expectedRevision + 1, payload, createdAt, owner, expectedRevision).run()

  if (!result.meta.changes) {
    const current = await db.prepare(
      'SELECT COALESCE(MAX(revision), 0) AS revision FROM snapshots WHERE owner = ?'
    ).bind(owner).first<{ revision: number }>()
    throw new ApiError(409, 'revision_conflict', `Servern har revision ${current?.revision ?? 0}. Läs in den först.`)
  }

  // De senaste revisionerna sparas, plus månadens första för de senaste KEEP_MONTHLY månaderna.
  // Månadens första är alltid månadens lägsta revision, så den som en gång behållits ligger kvar.
  // ponytail: månaden räknas i UTC (created_at), en sparning strax efter midnatt den 1:a kan höra till förra månaden.
  await db.prepare(
    `DELETE FROM snapshots WHERE owner = ? AND revision <= ? AND revision NOT IN (
       SELECT MIN(revision) FROM snapshots WHERE owner = ? GROUP BY substr(created_at, 1, 7) ORDER BY MIN(revision) DESC LIMIT ?
     )`
  ).bind(owner, expectedRevision + 1 - KEEP_REVISIONS, owner, KEEP_MONTHLY).run()

  return { revision: expectedRevision + 1, updatedAt: createdAt }
}

/**
 * En rad per konto med dagens antal skrivningar, snapshots och inställningen tillsammans.
 * Över taket uppdateras ingen rad (WHERE i upserten ger inget RETURNING) och svaret blir 429,
 * så ett konto som hamrar efter taket inte äter den delade D1-skrivkvoten (OWASP 2026-11-24, A04).
 */
async function enforceDailyWriteQuota(db: D1Database, owner: string, day: string): Promise<void> {
  const row = await db.prepare(
    `INSERT INTO write_quota (owner, day, count) VALUES (?, ?, 1)
     ON CONFLICT(owner) DO UPDATE SET
       count = CASE WHEN write_quota.day = excluded.day THEN write_quota.count + 1 ELSE 1 END,
       day = excluded.day
     WHERE write_quota.day <> excluded.day OR write_quota.count < ?
     RETURNING count`
  ).bind(owner, day, MAX_WRITES_PER_DAY).first<{ count: number }>()
  if (!row) throw new ApiError(429, 'write_quota', 'För många sparningar i dag. Försök igen i morgon.')
}

/**
 * Läser kroppen med tak. Ett content-length som inte är ett tal avvisas (NaN > tak var falskt).
 * ponytail: text() buffrar hela kroppen; Cloudflares egen gräns (100 MB) bär taket, läs strömmande om det inte räcker.
 */
async function readLimitedBody(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (!(declared <= maxBytes)) throw new ApiError(413, 'payload_too_large', 'Kroppen är för stor.')
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new ApiError(413, 'payload_too_large', 'Kroppen är för stor.')
  return raw
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAllowedOrigin(origin: string, configured: string): boolean {
  return configured.split(',').map(value => value.trim()).filter(Boolean).includes(origin)
}

function corsHeaders(origin: string | null, configured: string): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    // HSTS och nosniff kommer från zonens HSTS-inställning
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
  })
  if (origin && isAllowedOrigin(origin, configured)) headers.set('Access-Control-Allow-Origin', origin)
  return headers
}

function json(data: unknown, status: number, headers: Headers): Response {
  return new Response(JSON.stringify(data), { status, headers })
}

function errorResponse(error: unknown, headers: Headers): Response {
  const apiError = error instanceof ApiError
    ? error
    : new ApiError(500, 'internal_error', 'Ett oväntat serverfel inträffade.')
  if (!(error instanceof ApiError)) console.error(JSON.stringify({ event: 'request_failed', error: safeMessage(error) }))
  // Nekade och kolliderande anrop syns i loggen, utan token och utan kropp (OWASP 2026-09-16, A09).
  // 413 och 429 sedan OWASP 2026-11-24: missbruk av taken ska synas.
  if ([401, 403, 409, 413, 429].includes(apiError.status)) {
    console.warn(JSON.stringify({ event: 'request_denied', status: apiError.status, code: apiError.code }))
  }
  return json({ error: { code: apiError.code, message: apiError.message } }, apiError.status, headers)
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : 'Unknown error'
}
