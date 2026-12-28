/**
 * Två klienter mot samma D1, deterministiskt och utan nätverk. Klientens riktiga
 * dataService och cloudSyncService kör mot fake-indexeddb, Workerns riktiga
 * handler kör mot en D1-attrapp som bara kan de tre SQL-satserna i index.ts.
 * Testet ligger under server/ så att klientens tsc-projekt inte drar in Worker-typerna.
 */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import worker, { sendLazyReminders } from './index'

// Firebase finns inte i testet: klienten skickar en låtsastoken, Workern kör i dev-läge och läser den inte
const auth = vi.hoisted(() => ({ uid: 'test-uid' as string | null }))
vi.mock('../../src/services/authService', () => ({
  getIdToken: async () => 'test-token',
  getCurrentUid: async () => {
    if (auth.uid === 'NOSDK') throw new TypeError('Failed to fetch dynamically imported module')
    return auth.uid
  },
  signOutUser: async () => undefined
}))

interface Row { owner: string; revision: number; payload: string; created_at: string }

// ponytail: strängmatchning på satserna i index.ts, byt till sqlite om Workern får fler frågor
class FakeD1 {
  rows: Row[] = []
  reminders = new Map<string, { enabled: number; last_sent: string | null }>()
  quota = new Map<string, { day: string; count: number }>()
  clientErrors: { id: number; owner: string; message: string; route: string; build: string }[] = []

  prepare(sql: string) {
    const rows = this.rows
    const latest = (owner: string) => rows.filter(r => r.owner === owner).sort((a, b) => b.revision - a.revision)[0]
    // Riktig D1 tillåter first/all/run direkt på satsen, utan bind
    const statement = (args: unknown[]) => ({
        first: async () => {
          const owner = String(args[0])
          if (sql.includes('SELECT revision, payload')) return latest(owner) ?? null
          if (sql.includes('SELECT payload FROM snapshots')) return rows.find(r => r.owner === owner && r.revision === Number(args[1])) ?? null
          if (sql.includes('AS revision')) return { revision: latest(owner)?.revision ?? 0 }
          if (sql.includes('SELECT enabled FROM reminders')) return this.reminders.get(owner) ?? null
          if (sql.includes('INSERT INTO write_quota')) {
            const day = String(args[1])
            const max = Number(args[2])
            const q = this.quota.get(owner)
            if (q && q.day === day && q.count >= max) return null // WHERE i upserten: ingen skrivning
            const count = q && q.day === day ? q.count + 1 : 1
            this.quota.set(owner, { day, count })
            return { count }
          }
          throw new Error(`FakeD1 kan inte: ${sql}`)
        },
        all: async () => {
          if (sql.includes('json_array_length')) {
            return { results: rows.filter(r => r.owner === String(args[0])).sort((a, b) => b.revision - a.revision)
              .map(r => ({ revision: r.revision, createdAt: r.created_at, sessions: (JSON.parse(r.payload) as { sessions: unknown[] }).sessions.length })) }
          }
          if (!sql.includes('FROM reminders WHERE enabled = 1')) throw new Error(`FakeD1 kan inte: ${sql}`)
          return { results: [...this.reminders].filter(([, r]) => r.enabled === 1).map(([owner, r]) => ({ owner, last_sent: r.last_sent })) }
        },
        run: async () => {
          if (sql.includes('INSERT INTO client_errors')) {
            const [owner, , message, route, build] = args as string[]
            this.clientErrors.push({ id: (this.clientErrors.at(-1)?.id ?? 0) + 1, owner, message, route, build })
            return { meta: { changes: 1 } }
          }
          if (sql.includes('DELETE FROM client_errors')) {
            const [owner, , keep] = args as [string, string, number]
            const keepIds = new Set(this.clientErrors.filter(e => e.owner === owner).slice(-keep).map(e => e.id))
            this.clientErrors = this.clientErrors.filter(e => e.owner !== owner || keepIds.has(e.id))
            return { meta: { changes: 1 } }
          }
          if (sql.includes('INSERT INTO reminders')) {
            const [owner, enabled] = args as [string, number]
            this.reminders.set(owner, { enabled, last_sent: this.reminders.get(owner)?.last_sent ?? null })
            return { meta: { changes: 1 } }
          }
          if (sql.includes('UPDATE reminders SET last_sent')) {
            const [lastSent, owner] = args as [string, string]
            const r = this.reminders.get(owner)
            if (r) r.last_sent = lastSent
            return { meta: { changes: r ? 1 : 0 } }
          }
          if (sql.includes('DELETE FROM snapshots')) {
            const [owner, upTo, , months] = args as [string, number, string, number]
            const before = rows.length
            // Månadens första revision behålls, för de senaste `months` månaderna
            const firstOfMonth = new Map<string, number>()
            for (const r of rows.filter(r => r.owner === owner)) {
              const month = r.created_at.slice(0, 7)
              firstOfMonth.set(month, Math.min(firstOfMonth.get(month) ?? Infinity, r.revision))
            }
            const keep = new Set([...firstOfMonth.values()].sort((a, b) => b - a).slice(0, months))
            for (let i = rows.length - 1; i >= 0; i--) if (rows[i].owner === owner && rows[i].revision <= upTo && !keep.has(rows[i].revision)) rows.splice(i, 1)
            return { meta: { changes: before - rows.length } }
          }
          if (!sql.includes('INSERT INTO snapshots')) throw new Error(`FakeD1 kan inte: ${sql}`)
          const [owner, revision, payload, createdAt, , expected] = args as [string, number, string, string, string, number]
          if ((latest(owner)?.revision ?? 0) !== expected) return { meta: { changes: 0 } }
          rows.push({ owner, revision, payload, created_at: createdAt })
          return { meta: { changes: 1 } }
        }
    })
    return { bind: (...args: unknown[]) => statement(args), ...statement([]) }
  }

  latestRevision(owner = 'local@beefcake.invalid'): number {
    return this.rows.filter(r => r.owner === owner).sort((a, b) => b.revision - a.revision)[0]?.revision ?? 0
  }

  latestSessionIds(owner = 'local@beefcake.invalid'): string[] {
    const row = this.rows.filter(r => r.owner === owner).sort((a, b) => b.revision - a.revision)[0]
    return row ? (JSON.parse(row.payload) as { sessions: { id: string }[] }).sessions.map(s => s.id) : []
  }
}

const db = new FakeD1()
const env = { DB: db, AUTH_MODE: 'dev', FRONTEND_ORIGINS: '', APP_URL: 'https://buildapp.se/beefcake/', RESEND_API_KEY: 're_test' } as unknown as Parameters<typeof worker.fetch>[1]
const resendCalls: { body: string; auth: string | null }[] = []
const API = 'http://api.test'

type Client = {
  data: typeof import('../../src/services/dataService')
  sync: typeof import('../../src/services/cloudSyncService')
}

/** En klient är en egen IndexedDB plus egna modulinstanser (revision och synkkö bor i modulerna). */
async function newClient(): Promise<Client> {
  globalThis.indexedDB = new IDBFactory()
  vi.resetModules()
  const data = await import('../../src/services/dataService')
  const sync = await import('../../src/services/cloudSyncService')
  return { data: settled(data, sync), sync }
}

const SAVES = ['createTemplate', 'updateTemplate', 'deleteTemplate', 'saveExerciseProgression', 'saveExerciseSettings', 'createSession',
  'createCardioSession', 'updateSession', 'deleteSession', 'restoreSession', 'saveBodyWeight', 'deleteBodyWeight', 'syncSeed'] as const

/** En sparning svarar innan kontot har den. Testerna läser servern direkt efteråt, så här väntas synkkön ut. */
function settled(data: Client['data'], sync: Client['sync']): Client['data'] {
  const waiting = SAVES.map(name => [name, async (...args: unknown[]) => {
    const result = await (data[name] as (...a: unknown[]) => Promise<unknown>)(...args)
    await sync.isCloudInSync(async () => ({ templates: [], exercises: [], sessions: [], exerciseHistory: [], bodyWeight: [] }))
    return result
  }])
  return { ...data, ...Object.fromEntries(waiting) as Partial<Client['data']> }
}

function apiFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  if (url.startsWith('https://api.resend.com/')) {
    // Resend-attrapp: samlar breven, svarar som Resend gör
    resendCalls.push({ body: String(init?.body ?? ''), auth: new Headers(init?.headers).get('authorization') })
    return Promise.resolve(new Response('{"id":"x"}', { status: 200 }))
  }
  const { credentials: _credentials, ...rest } = init ?? {}
  return worker.fetch(new Request(url, rest), env)
}

async function sessionIds(client: Client): Promise<string[]> {
  return (await client.data.getAllSessions()).map(s => s.id)
}

beforeAll(() => {
  vi.stubEnv('VITE_BEEFCAKE_API_URL', API)
  vi.stubGlobal('fetch', apiFetch)
})

describe('sparning på ett nät som hänger', () => {
  it('passet är sparat och klart på enheten innan servern svarat', async () => {
    globalThis.indexedDB = new IDBFactory()
    vi.resetModules()
    const data = await import('../../src/services/dataService')
    let answer = () => {}
    const gate = new Promise<void>(ok => { answer = ok })
    const calls = vi.fn(async () => { await gate; return new Response('{}', { status: 503 }) })
    vi.stubGlobal('fetch', calls)
    try {
      const saved = await Promise.race([
        data.createSession('2026-12-31', 'custom', 'Nyårspass', []),
        new Promise<null>(ok => setTimeout(() => ok(null), 500))
      ])
      expect(saved?.templateName).toBe('Nyårspass')
      await vi.waitFor(() => expect(calls).toHaveBeenCalled())
    } finally {
      answer()
      vi.stubGlobal('fetch', apiFetch)
    }
  })
})

describe('två klienter mot D1', () => {
  it('serverradering mot stale cache, revisionskonflikt och fail-closed återhämtning', async () => {
    // Klient A startar mot tom D1: seedens pass blir revision 1
    const a = await newClient()
    await a.data.syncSeed(true)
    expect(db.latestRevision()).toBe(1)
    const seeded = await sessionIds(a)
    expect(seeded.length).toBeGreaterThan(0)

    // Klient B startar: D1 är sanningen, cachen fylls från servern
    const b = await newClient()
    await b.data.syncSeed()
    expect(await sessionIds(b)).toEqual(seeded)
    expect(db.latestRevision()).toBe(1)

    // A skapar ett pass och raderar ett gammalt, två revisioner till
    const created = await a.data.createSession('2026-09-01', 'custom', 'Testpass', [
      { exerciseId: 'x', exerciseName: 'Bänk', setEntries: [{ sets: 1, reps: 5, weight: 100 }] }
    ])
    await a.data.deleteSession(seeded[0])
    expect(db.latestRevision()).toBe(3)
    expect(db.latestSessionIds()).toContain(created.id)
    expect(db.latestSessionIds()).not.toContain(seeded[0])

    // B har fortfarande det raderade passet i cachen: en omstart får inte återuppliva det
    expect(await sessionIds(b)).toContain(seeded[0])
    await b.data.syncSeed()
    expect(await sessionIds(b)).not.toContain(seeded[0])
    expect(await sessionIds(b)).toContain(created.id)
    expect(db.latestRevision()).toBe(3)

    // Revisionskonflikt: A skriver igen, B försöker skriva på gammal revision
    await a.data.createSession('2026-09-02', 'custom', 'Pass från A', [])
    expect(db.latestRevision()).toBe(4)
    await b.data.createSession('2026-09-02', 'custom', 'Pass från B', [])
    expect(db.latestRevision()).toBe(4)
    expect(db.latestSessionIds()).not.toContain((await b.data.getAllSessions()).find(s => s.templateName === 'Pass från B')?.id)
    expect(b.sync.getCloudSyncError()).toContain('Serverkonflikt')

    // Fail-closed: en klient utan känd revision får inte skriva över serverdata
    const c = await newClient()
    await c.data.createSession('2026-09-03', 'custom', 'Pass från C', [])
    expect(c.sync.getCloudSyncError()).toContain('lokala revisionen saknas')
    expect(db.latestRevision()).toBe(4)

    // Återhämtning: C läser in servern först, sedan går skrivningen igenom
    await c.data.syncSeed()
    expect((await sessionIds(c)).sort()).toEqual(db.latestSessionIds().sort())
    const fromC = await c.data.createSession('2026-09-03', 'custom', 'Pass från C', [])
    expect(db.latestRevision()).toBe(5)
    expect(db.latestSessionIds()).toContain(fromC.id)
  })

  // OWASP 2026-09-16, A01: nästa konto på enheten ärver inte förra kontots pass.
  it('utloggning tömmer enheten och ett kontobyte utan omladdning får inte ladda upp', async () => {
    const a = await newClient()
    await a.data.syncSeed()
    expect((await sessionIds(a)).length).toBeGreaterThan(0)
    const revisionBefore = db.latestRevision()

    // Samma enhet, annat konto, D1 inte inläst: kontomärket stoppar uppladdningen
    auth.uid = 'other-uid'
    await a.data.createSession('2026-09-04', 'custom', 'Pass från fel konto', [])
    expect(a.sync.getCloudSyncError()).toContain('annat konto')
    expect(db.latestRevision()).toBe(revisionBefore)
    auth.uid = 'test-uid'

    // Utloggning: passen, revisionen och märket borta; nästa skrivning är fail-closed
    await a.data.signOutAndClear()
    expect(await sessionIds(a)).toEqual([])
    await a.data.createSession('2026-09-04', 'custom', 'Pass efter utloggning', [])
    expect(a.sync.getCloudSyncError()).toContain('lokala revisionen saknas')
    expect(db.latestRevision()).toBe(revisionBefore)
  })

  it('Workern svarar 409 på en förlegad revision', async () => {
    const data = JSON.parse(db.rows[db.rows.length - 1].payload) as unknown
    const response = await apiFetch(`${API}/api/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision: 0, data })
    })
    expect(response.status).toBe(409)
    expect(db.latestRevision()).toBe(5)
  })
})

describe('sparning när molnet inte svarar (2026-12-23)', () => {
  it('passet är sparat på enheten, felet står i synkbannern och nästa sparning laddar upp båda', async () => {
    const c = await newClient()
    await c.data.syncSeed()
    const before = await sessionIds(c)
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    try {
      const offline = await c.data.createSession('2026-09-03', 'custom', 'Utan nät', [])
      expect(await sessionIds(c)).toContain(offline.id)
      expect(c.sync.getCloudSyncError()).toContain('Ingen kontakt med servern.')
      expect(await c.data.hasUnsyncedChanges()).toBe(true)
      // De här måste få veta: utan server kommer det raderade tillbaka vid nästa start
      await expect(c.data.clearAllData()).rejects.toThrow('Ingen kontakt med servern.')
      await expect(c.data.importAllData(JSON.stringify({ templates: [], exercises: [], sessions: [offline], exerciseHistory: [] }))).rejects.toThrow('Ingen kontakt')
    } finally {
      vi.stubGlobal('fetch', apiFetch)
    }
    const online = await c.data.createSession('2026-09-04', 'custom', 'Med nät', [])
    expect(c.sync.getCloudSyncError()).toBeNull()
    expect(await c.data.hasUnsyncedChanges()).toBe(false)
    expect(db.latestSessionIds()).toHaveLength(2)
    // Städa: kontots pass tillbaka för testerna nedan
    await c.data.restoreCloudVersion(db.latestRevision() - 1)
    expect(await sessionIds(c)).toEqual(before)
    expect(before).not.toContain(online.id)
  })
})

describe('svaret på en uppladdning försvinner (2026-12-23)', () => {
  it('nästa försök ser att allt redan ligger på servern, i stället för en konflikt som bara en omladdning löste', async () => {
    const c = await newClient()
    await c.data.syncSeed()
    const before = db.latestRevision()
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const response = await apiFetch(input, init)
      if (init?.method === 'POST') throw new TypeError('Failed to fetch')
      return response
    })
    try {
      await c.data.createSession('2026-09-05', 'custom', 'Svaret borta', [])
    } finally {
      vi.stubGlobal('fetch', apiFetch)
    }
    expect(db.latestRevision()).toBe(before + 1)
    expect(c.sync.getCloudSyncError()).toContain('Ingen kontakt')
    await c.data.uploadSnapshot()
    expect(c.sync.getCloudSyncError()).toBeNull()
    expect(db.latestRevision()).toBe(before + 1)
    // Och nästa pass går upp som vanligt
    const later = await c.data.createSession('2026-09-06', 'custom', 'Efteråt', [])
    expect(db.latestSessionIds()).toContain(later.id)
    // Städa: kontots pass tillbaka för testerna nedan
    await c.data.restoreCloudVersion(before)
  })
})

describe('kroppsvikt i snapshoten', () => {
  it('Workern tar emot en snapshot utan bodyWeight, en med, och avvisar en trasig', async () => {
    const base = JSON.parse(db.rows[db.rows.length - 1].payload) as Record<string, unknown>
    const post = (data: unknown) => apiFetch(`${API}/api/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision: db.latestRevision(), data })
    })
    const { bodyWeight: _bodyWeight, ...withoutBodyWeight } = base
    expect((await post(withoutBodyWeight)).status).toBe(201)
    expect((JSON.parse(db.rows[db.rows.length - 1].payload) as { bodyWeight: unknown }).bodyWeight).toEqual([])

    const rows = [{ date: '2026-09-01', kg: 82.5 }]
    expect((await post({ ...base, bodyWeight: rows })).status).toBe(201)
    expect((JSON.parse(db.rows[db.rows.length - 1].payload) as { bodyWeight: unknown }).bodyWeight).toEqual(rows)

    const revision = db.latestRevision()
    expect((await post({ ...base, bodyWeight: [{ date: 'igår', kg: 82.5 }] })).status).toBe(400)
    expect(db.latestRevision()).toBe(revision)
  })

  it('Workern behåller kroppsvikten när en äldre klient skriver utan fältet', async () => {
    // Ny klient sparar två kroppsvikter
    const fresh = await newClient()
    await fresh.data.syncSeed()
    await fresh.data.saveBodyWeight('2026-09-01', 82.5)
    await fresh.data.saveBodyWeight('2026-09-02', 82.1)
    const latestBody = () => (JSON.parse(db.rows[db.rows.length - 1].payload) as { bodyWeight: unknown }).bodyWeight
    expect(latestBody()).toHaveLength(2)

    // Gammal klient (bundeln före kroppsvikten) skriver ett pass: POST utan fältet alls
    const { bodyWeight: _omitted, ...oldClientData } = JSON.parse(db.rows[db.rows.length - 1].payload) as Record<string, unknown>
    const sessions = [...(oldClientData.sessions as unknown[]), {
      id: 'old-client-1', date: '2026-09-02', templateId: 'custom', templateName: 'Från gammal klient', createdAt: '2026-09-02T10:00:00.000Z',
      exercises: [{ exerciseId: 'x', exerciseName: 'Bänk', setEntries: [{ sets: 1, reps: 5, weight: 100 }], order: 0 }]
    }]
    const response = await apiFetch(`${API}/api/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision: db.latestRevision(), data: { ...oldClientData, sessions } })
    })
    expect(response.status).toBe(201)
    expect(latestBody()).toEqual([{ date: '2026-09-01', kg: 82.5 }, { date: '2026-09-02', kg: 82.1 }])
    expect(db.latestSessionIds()).toContain('old-client-1')

    // Ny klient laddar om: passet från den gamla klienten kom in och båda kroppsvikterna är kvar
    await fresh.data.syncSeed()
    expect(await sessionIds(fresh)).toContain('old-client-1')
    expect((await fresh.data.getBodyWeights()).map(b => b.kg)).toEqual([82.1, 82.5])

    // En ny klient som skickar tom lista har raderat: Workern respekterar det
    const { bodyWeight: _all, ...rest } = JSON.parse(db.rows[db.rows.length - 1].payload) as Record<string, unknown>
    expect((await apiFetch(`${API}/api/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision: db.latestRevision(), data: { ...rest, bodyWeight: [] } })
    })).status).toBe(201)
    expect(latestBody()).toEqual([])
  })
})

describe('latmask-mejlet', () => {
  it('inställningen sparas per konto och cronen skickar ett brev per dag från dag fyra', async () => {
    const client = await newClient()
    await client.data.syncSeed()
    expect(await client.sync.getReminderEnabled()).toBe(false)
    await client.sync.setReminderEnabled(true)
    expect(await client.sync.getReminderEnabled()).toBe(true)

    // Senaste passet i D1 är 2026-09-03 (från flödet ovan). Tre dagar senare: inget brev.
    const ctx = { waitUntil: (p: Promise<unknown>) => { pending = p }, passThroughOnException: () => {} } as unknown as ExecutionContext
    let pending: Promise<unknown> = Promise.resolve()
    const run = async (iso: string) => {
      await worker.scheduled({ scheduledTime: Date.parse(iso), cron: '0 17 * * *', noRetry: () => {} }, env, ctx)
      await pending
    }
    await run('2026-09-06T17:00:00Z')
    expect(resendCalls).toHaveLength(0)

    // Dag fyra: ett brev med antalet, till kontots adress, från underdomänen
    await run('2026-09-07T17:00:00Z')
    expect(resendCalls).toHaveLength(1)
    const mail = JSON.parse(resendCalls[0].body) as { to: string[]; subject: string; from: string }
    expect(mail.to).toEqual(['local@beefcake.invalid'])
    expect(mail.subject).toBe('Nu har du inte tränat på 4 dagar, din latmask.')
    expect(mail.from).toContain('@beefcake.buildapp.se')
    expect(resendCalls[0].auth).toBe('Bearer re_test')

    // Samma dag igen: inget dubbelbrev. Nästa dag: fem dagar.
    await run('2026-09-07T20:00:00Z')
    expect(resendCalls).toHaveLength(1)
    await run('2026-09-08T17:00:00Z')
    expect(resendCalls).toHaveLength(2)
    expect((JSON.parse(resendCalls[1].body) as { subject: string }).subject).toContain('5 dagar')

    // Avstängt: tyst
    await client.sync.setReminderEnabled(false)
    await run('2026-09-09T17:00:00Z')
    expect(resendCalls).toHaveLength(2)
  })
})

describe('tak per konto (OWASP 2026-09-16)', () => {
  it('sparar högst 20 revisioner och svarar 429 efter dagens 300 skrivningar', async () => {
    const owner = 'local@beefcake.invalid'
    if (db.latestRevision(owner) === 0) {
      const c = await newClient()
      await c.data.syncSeed(true)
    }
    const latest = db.rows.filter(r => r.owner === owner).sort((a, b) => b.revision - a.revision)[0]
    const data = JSON.parse(latest.payload) as unknown
    const post = () => worker.fetch(new Request(`${API}/api/snapshot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: JSON.stringify({ expectedRevision: db.latestRevision(owner), data })
    }), env)

    for (let i = 0; i < 30; i++) expect((await post()).status).toBe(201)
    // 20 senaste plus månadens första revision (månadskopian, 2026-12-02)
    expect(db.rows.filter(r => r.owner === owner)).toHaveLength(21)
    expect(db.latestRevision(owner)).toBe(latest.revision + 30)

    db.quota.set(owner, { day: new Date().toISOString().slice(0, 10), count: 300 })
    const blocked = await post()
    expect(blocked.status).toBe(429)
    expect(db.latestRevision(owner)).toBe(latest.revision + 30)
    // Över taket skrivs inget, inte ens räknaren (OWASP 2026-11-24)
    expect(db.quota.get(owner)?.count).toBe(300)
    // Inställningen räknas i samma kvot
    const put = await worker.fetch(new Request(`${API}/api/reminders`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: '{"enabled":true}'
    }), env)
    expect(put.status).toBe(429)
  })

  it('ett kastat fel mot Resend stoppar inte breven till nästa konto', async () => {
    const cronDb = new FakeD1()
    for (const owner of ['a@beefcake.invalid', 'b@beefcake.invalid']) {
      cronDb.rows.push({ owner, revision: 1, payload: JSON.stringify({ sessions: [{ date: '2026-09-01' }] }), created_at: '' })
      cronDb.reminders.set(owner, { enabled: 1, last_sent: null })
    }
    let calls = 0
    vi.stubGlobal('fetch', () => ++calls === 1 ? Promise.reject(new Error('nätfel')) : Promise.resolve(new Response('{}', { status: 200 })))
    try {
      const sent = await sendLazyReminders({ ...env, DB: cronDb } as unknown as Parameters<typeof sendLazyReminders>[0], new Date('2026-09-10T17:00:00Z'))
      expect(sent).toBe(1)
      expect(calls).toBe(2)
    } finally {
      vi.stubGlobal('fetch', apiFetch)
    }
  })
})

describe('månadskopior och återställning (2026-12-02)', () => {
  const owner = 'local@beefcake.invalid'
  const empty = { templates: [], exercises: [], sessions: [], exerciseHistory: [] }
  const withSession = { ...empty, sessions: [{ id: 's1', date: '2027-01-01', templateId: 'custom', templateName: 'Januaripasset', exercises: [], createdAt: '2027-01-01T10:00:00.000Z' }] }
  const call = (monthDb: FakeD1, path: string, body?: unknown) => worker.fetch(new Request(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  }), { ...env, DB: monthDb } as unknown as typeof env)

  it('behåller månadens första revision utöver de 20 senaste, listar dem och återställer som ny revision', async () => {
    const monthDb = new FakeD1()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      for (const month of ['01', '02', '03']) {
        vi.setSystemTime(new Date(`2027-${month}-10T12:00:00Z`))
        for (let i = 0; i < 25; i++) {
          const expectedRevision = monthDb.latestRevision(owner)
          expect((await call(monthDb, '/api/snapshot', { expectedRevision, data: expectedRevision === 0 ? withSession : empty })).status).toBe(201)
        }
      }
      // 56 till 75 är de 20 senaste; 1, 26 och 51 är månadernas första
      const kept = monthDb.rows.map(r => r.revision).sort((a, b) => a - b)
      expect(kept).toEqual([1, 26, 51, ...Array.from({ length: 20 }, (_, i) => 56 + i)])

      const list = await (await call(monthDb, '/api/revisions')).json() as { revisions: { revision: number; createdAt: string; sessions: number }[] }
      expect(list.revisions.map(r => r.revision)).toEqual([...kept].reverse())
      expect(list.revisions.at(-1)).toMatchObject({ revision: 1, sessions: 1 })
      expect(list.revisions[0]).toMatchObject({ revision: 75, sessions: 0 })
      expect(list.revisions.at(-1)?.createdAt.startsWith('2027-01-10')).toBe(true)

      // Återställning: januari skrivs som revision 76, inget raderas
      expect((await call(monthDb, '/api/restore', { revision: 1, expectedRevision: 74 })).status).toBe(409)
      expect((await call(monthDb, '/api/restore', { revision: 2, expectedRevision: 75 })).status).toBe(404)
      expect((await call(monthDb, '/api/restore', { revision: 'x', expectedRevision: 75 })).status).toBe(400)
      const restored = await call(monthDb, '/api/restore', { revision: 1, expectedRevision: 75 })
      expect(restored.status).toBe(201)
      expect(await restored.json()).toMatchObject({ revision: 76 })
      expect(monthDb.latestSessionIds(owner)).toEqual(['s1'])
      expect(monthDb.rows.some(r => r.revision === 1)).toBe(true)
      expect(monthDb.rows.some(r => r.revision === 75)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('högst 24 månadskopior: den äldsta månaden faller bort när den 25:e kommer utanför de senaste 20', async () => {
    const monthDb = new FakeD1()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      for (let m = 0; m < 26; m++) {
        vi.setSystemTime(new Date(Date.UTC(2027, m, 10, 12)))
        expect((await call(monthDb, '/api/snapshot', { expectedRevision: m, data: empty })).status).toBe(201)
      }
      expect(monthDb.rows.map(r => r.revision).sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, i) => 3 + i))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('felrapporter från klienten (2026-12-02)', () => {
  const report = (body: unknown) => worker.fetch(new Request(`${API}/api/client-error`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  }), env)

  it('sparar meddelande, rutt och bygge kapade, behåller de 50 senaste och avvisar fel format och för stor kropp', async () => {
    db.quota.clear()
    const first = await report({ message: 'x'.repeat(900), route: '/beefcake/log', build: 'abc1234', sessions: ['ska inte sparas'] })
    expect(first.status).toBe(201)
    expect(db.clientErrors).toHaveLength(1)
    expect(db.clientErrors[0]).toMatchObject({ owner: 'local@beefcake.invalid', route: '/beefcake/log', build: 'abc1234' })
    expect(db.clientErrors[0].message).toHaveLength(500)
    expect(Object.keys(db.clientErrors[0]).sort()).toEqual(['build', 'id', 'message', 'owner', 'route'])

    for (let i = 0; i < 55; i++) await report({ message: `fel ${i}`, route: '/', build: 'dev' })
    expect(db.clientErrors).toHaveLength(50)
    expect(db.clientErrors.at(-1)?.message).toBe('fel 54')
    expect(db.clientErrors[0].message).toBe('fel 5')

    expect((await report({ message: 1, route: '/', build: 'dev' })).status).toBe(400)
    expect((await report('inte json')).status).toBe(400)
    expect((await report({ message: 'y'.repeat(3000), route: '/', build: 'dev' })).status).toBe(413)
    expect(db.clientErrors).toHaveLength(50)
  })

  it('räknas i dagskvoten: över taket sparas inget', async () => {
    db.quota.set('local@beefcake.invalid', { day: new Date().toISOString().slice(0, 10), count: 300 })
    const before = db.clientErrors.length
    expect((await report({ message: 'över taket', route: '/', build: 'dev' })).status).toBe(429)
    expect(db.clientErrors).toHaveLength(before)
    db.quota.clear()
  })

  it('klienten skickar ett fel en gång, högst fem olika per sidladdning, och aldrig som gäst', async () => {
    db.clientErrors = []
    const c = await newClient()
    await c.sync.reportClientError('TypeError: x is undefined', '/beefcake/log')
    await c.sync.reportClientError('TypeError: x is undefined', '/beefcake/log')
    expect(db.clientErrors.map(e => e.message)).toEqual(['TypeError: x is undefined'])
    for (let i = 0; i < 8; i++) await c.sync.reportClientError(`fel ${i}`, '/')
    expect(db.clientErrors).toHaveLength(5)

    auth.uid = null
    const g = await newClient()
    await g.sync.reportClientError('gästens fel', '/')
    auth.uid = 'test-uid'
    expect(db.clientErrors).toHaveLength(5)
  })
})

describe('cors', () => {
  it('preflighten tillåter PUT, annars stoppar webbläsaren sparandet av inställningen', async () => {
    const response = await worker.fetch(new Request('https://beefcake-api.buildapp.se/api/reminders', { method: 'OPTIONS' }), env)
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('PUT')
  })
})

describe('gäst utan konto (2026-10-03)', () => {
  it('gästens pass stannar på enheten, följer med in i ett tomt konto och slås ihop med ett konto som har data', async () => {
    const saved = db.rows.splice(0) // tom D1 för dev-ägaren, återställs efteråt
    db.quota.clear() // kvottestet ovan har förbrukat dagens 300 skrivningar
    try {
      auth.uid = null
      const g = await newClient()
      expect(await g.sync.canBrowseAsGuest()).toBe(true)
      await g.data.createSession('2026-10-02', 'custom', 'Gästpass', [])
      expect(db.rows).toHaveLength(0)

      auth.uid = 'test-uid'
      await g.data.syncSeed()
      expect((await sessionIds(g)).sort()).toEqual(db.latestSessionIds().sort())
      expect(db.latestSessionIds()).toHaveLength(1)

      // Ny gäst på en annan enhet, kontot har redan ett pass: båda finns efter inloggningen
      auth.uid = null
      const h = await newClient()
      expect(await h.sync.canBrowseAsGuest()).toBe(true)
      await h.data.createSession('2026-10-03', 'custom', 'Andra gästpasset', [])
      auth.uid = 'test-uid'
      await h.data.syncSeed()
      expect(await sessionIds(h)).toHaveLength(2)
      expect(db.latestSessionIds()).toHaveLength(2)

      // Uppladdningen vid inloggningen misslyckas: gästens pass får inte skrivas över av D1 vid nästa start
      auth.uid = null
      const i = await newClient()
      expect(await i.sync.canBrowseAsGuest()).toBe(true)
      const third = await i.data.createSession('2026-10-04', 'custom', 'Tredje gästpasset', [])
      auth.uid = 'test-uid'
      vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
        init?.method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : apiFetch(input, init))
      await i.data.syncSeed()
      vi.stubGlobal('fetch', apiFetch)
      expect(db.latestSessionIds()).not.toContain(third.id)
      expect(i.sync.getCloudSyncError()).toContain('Ingen kontakt')
      await i.data.syncSeed()
      expect(await sessionIds(i)).toContain(third.id)
      expect(db.latestSessionIds()).toHaveLength(3)
      // Uppladdat: därefter gäller D1 som vanligt, ett pass raderat på en annan enhet kommer inte tillbaka
      await h.data.syncSeed()
      await h.data.deleteSession(third.id)
      await i.data.syncSeed()
      expect(await sessionIds(i)).not.toContain(third.id)

      // Kontots data på enheten utan inloggning: ingen gäst, inloggningen krävs som förut
      auth.uid = null
      expect(await h.sync.canBrowseAsGuest()).toBe(false)
    } finally {
      auth.uid = 'test-uid'
      vi.stubGlobal('fetch', apiFetch)
      db.rows.splice(0, db.rows.length, ...saved)
    }
  })
})

/** Osynkade pass (beslut 2026-12-23): samma enhet startas om med sin IndexedDB kvar, D1 är attrappen ovan. */
describe('osynkat vid omstart', () => {
  const offline = async () => { throw new TypeError('Failed to fetch') }
  const factories = new Map<Client, IDBFactory>()
  async function fresh(): Promise<Client> {
    const client = await newClient()
    factories.set(client, globalThis.indexedDB as IDBFactory)
    return client
  }
  async function restart(client: Client): Promise<Client> {
    const factory = factories.get(client)!
    globalThis.indexedDB = factory
    vi.resetModules()
    const sync = await import('../../src/services/cloudSyncService')
    const next = { data: settled(await import('../../src/services/dataService'), sync), sync }
    factories.set(next, factory)
    return next
  }
  const log = (client: Client, name: string) => client.data.createSession('2026-09-01', 'custom', name, [])
  const names = async (client: Client) => (await client.data.getAllSessions()).map(s => s.templateName).sort()
  const serverNames = () => (JSON.parse(db.rows.filter(r => r.owner === 'local@beefcake.invalid').at(-1)!.payload) as { sessions: { templateName: string }[] })
    .sessions.map(s => s.templateName).sort()
  async function setup() {
    db.rows = []
    db.quota.clear()
    vi.stubGlobal('fetch', apiFetch)
    auth.uid = 'test-uid'
    const b = await fresh()
    await b.data.syncSeed()
    await log(b, 'P1')
    await log(b, 'P2')
    const a = await fresh()
    await a.data.syncSeed()
    return { a, b }
  }

  it('en enhet utan osynkat återupplivar inte det en annan enhet raderat', async () => {
    const { a, b: b0 } = await setup()
    let b = b0
    b = await restart(b)
    vi.stubGlobal('fetch', offline); await b.data.syncSeed().catch(() => 0); vi.stubGlobal('fetch', apiFetch)
    await a.data.deleteSession((await a.data.getAllSessions()).find(s => s.templateName === 'P1')!.id)
    await b.data.uploadSnapshot().catch(() => 0)
    b = await restart(b); await b.data.syncSeed()
    expect(serverNames()).toEqual(['P2'])
  })
  it('en enhet utan osynkat återupplivar inget när den andra raderat all data', async () => {
    const { a, b: b0 } = await setup()
    let b = b0
    vi.stubGlobal('fetch', offline); await b.data.syncSeed().catch(() => 0); vi.stubGlobal('fetch', apiFetch)
    await a.data.clearAllData()
    await b.data.uploadSnapshot().catch(() => 0)
    b = await restart(b); await b.data.syncSeed()
    expect(serverNames()).toEqual([])
  })
  it('en återställning står kvar även när inläsningen efteråt misslyckas', async () => {
    const { b: b0 } = await setup()
    let b = b0
    const target = db.latestRevision() - 1
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => i?.method === 'POST' ? apiFetch(u, i) : offline())
    await b.data.restoreCloudVersion(target).catch(() => 0)
    vi.stubGlobal('fetch', apiFetch)
    expect(serverNames()).toEqual(['P1'])
    await b.data.uploadSnapshot().catch(() => 0)
    b = await restart(b); await b.data.syncSeed()
    expect(serverNames()).toEqual(['P1'])
  })
  it('osynkat överlever: appen dödas medan sparningen köar bakom en hängande start, annan enhet sparar', async () => {
    const { a, b: b0 } = await setup()
    let b = b0
    b = await restart(b)
    vi.stubGlobal('fetch', () => new Promise(() => 0))
    void b.data.syncSeed(); await new Promise(r => setTimeout(r, 50))
    void log(b, 'OSYNKAT'); await new Promise(r => setTimeout(r, 100))
    expect(await names(b)).toContain('OSYNKAT')
    vi.stubGlobal('fetch', apiFetch); await log(a, 'ANDRA')
    b = await restart(b); await b.data.syncSeed()
    expect(await names(b)).toContain('OSYNKAT')
  })
  it('en sparning köad före en inläsning skriver inte över den andra enhetens pass', async () => {
    const { a, b } = await setup()
    await log(a, 'ANDRA')
    let release!: () => void; const gate = new Promise<void>(r => { release = r })
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => { await gate; return apiFetch(u, i) })
    const x = log(b, 'X'); await new Promise(r => setTimeout(r, 50))
    const load = b.data.syncSeed(); const y = log(b, 'Y'); await new Promise(r => setTimeout(r, 50))
    release(); await Promise.all([x, load, y])
    expect(serverNames()).toContain('ANDRA')
  })
  it('inga onödiga skrivningar efter hopslagning', async () => {
    const { a, b: b0 } = await setup()
    let b = b0
    vi.stubGlobal('fetch', offline); await log(b, 'OFF'); vi.stubGlobal('fetch', apiFetch); await log(a, 'ANDRA')
    const revs: number[] = []
    for (let i = 0; i < 4; i++) { b = await restart(b); await b.data.syncSeed(); revs.push(db.latestRevision()) }
    expect(serverNames()).toEqual(['ANDRA', 'OFF', 'P1', 'P2']); expect(revs[3]).toBe(revs[1])
  })

  it('osynkat överlever: Firebase-SDK:n går inte att ladda utan nät, annan enhet sparar', async () => {
    const { a, b: b0 } = await setup()
    let b = b0
    auth.uid = 'NOSDK'; await log(b, 'OSYNKAT'); auth.uid = 'test-uid'
    await log(a, 'ANDRA'); b = await restart(b); await b.data.syncSeed()
    expect(await names(b)).toContain('OSYNKAT')
  })

  /** Uppladdningen når servern men svaret kommer aldrig fram. */
  const answerLost = async (input: string, init?: RequestInit) => {
    const response = await apiFetch(input, init)
    if (init?.method === 'POST') throw new TypeError('Failed to fetch')
    return response
  }

  it('svaret på uppladdningen försvann: ändringen efteråt vinner över den egna gamla uppladdningen vid nästa start', async () => {
    const { b: b0 } = await setup()
    let b = b0
    vi.stubGlobal('fetch', answerLost); const logged = await log(b, 'FEL NAMN')
    vi.stubGlobal('fetch', offline)
    await b.data.updateSession(logged.id, { templateName: 'RÄTTAT' })
    await b.data.deleteSession((await b.data.getAllSessions()).find(s => s.templateName === 'P1')!.id)
    vi.stubGlobal('fetch', apiFetch)
    b = await restart(b); await b.data.syncSeed()
    expect(await names(b)).toEqual(['P2', 'RÄTTAT'])
    expect(serverNames()).toEqual(['P2', 'RÄTTAT'])
  })
  it('svaret på uppladdningen försvann: nästa sparning går upp i stället för att ge en konflikt med sig själv', async () => {
    const { b } = await setup()
    vi.stubGlobal('fetch', answerLost); await log(b, 'P3')
    vi.stubGlobal('fetch', apiFetch); await log(b, 'P4')
    expect(b.sync.getCloudSyncError()).toBeNull()
    expect(serverNames()).toEqual(['P1', 'P2', 'P3', 'P4'])
  })
  it('ett pass loggat efter en återställning som inte hann läsas in finns kvar vid nästa start', async () => {
    const { b: b0 } = await setup()
    let b = b0
    const target = db.latestRevision() - 1
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => u.endsWith('/api/restore') ? apiFetch(u, i) : offline())
    await b.data.restoreCloudVersion(target).catch(() => 0)
    await log(b, 'NYTT')
    vi.stubGlobal('fetch', apiFetch)
    b = await restart(b); await b.data.syncSeed()
    expect(await names(b)).toContain('NYTT')
    expect(serverNames()).toContain('NYTT')
  })
  it('återställning fram och tillbaka: enhetens egen senaste uppladdning går att återställa', async () => {
    const { b } = await setup()
    await log(b, 'P3'); const latest = db.latestRevision()
    await b.data.restoreCloudVersion(1)
    expect(await names(b)).not.toContain('P3')
    await b.data.restoreCloudVersion(latest)
    expect(await names(b)).toEqual(['P1', 'P2', 'P3'])
    expect(serverNames()).toEqual(['P1', 'P2', 'P3'])
  })
  it('osynkat laddas upp före en återställning, så versionen man lämnar går att hämta tillbaka', async () => {
    const { b } = await setup()
    const target = db.latestRevision() - 1
    vi.stubGlobal('fetch', offline); await log(b, 'OSYNKAT'); vi.stubGlobal('fetch', apiFetch)
    await b.data.restoreCloudVersion(target)
    expect(await names(b)).toEqual(['P1'])
    expect(db.rows.some(r => r.payload.includes('OSYNKAT'))).toBe(true)
  })
  it('två flikar: en inläsning som började före den andra flikens sparning skriver inte tillbaka det gamla', async () => {
    const { b } = await setup()
    const tab2 = await restart(b)
    // Flik 1 läser det lokala och väntar på servern; under tiden raderar flik 2 ett pass och loggar ett nytt
    let release!: () => void; const gate = new Promise<void>(r => { release = r })
    let first = true
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => { if (first) { first = false; await gate } return apiFetch(u, i) })
    const load = b.data.syncSeed(); await new Promise(r => setTimeout(r, 50))
    await tab2.data.deleteSession((await tab2.data.getAllSessions()).find(s => s.templateName === 'P1')!.id)
    await log(tab2, 'FLIK 2')
    expect(serverNames()).toEqual(['FLIK 2', 'P2'])
    release(); await load
    expect(serverNames()).toEqual(['FLIK 2', 'P2'])
    expect(await names(b)).toEqual(['FLIK 2', 'P2'])
  })
  it('utloggning i en flik vet om att en annan flik har osynkat', async () => {
    const { b } = await setup()
    const tab2 = await restart(b)
    vi.stubGlobal('fetch', offline); await log(tab2, 'OSYNKAT')
    expect(b.sync.getCloudSyncError()).toBeNull()
    expect(await b.data.hasUnsyncedChanges()).toBe(true)
    vi.stubGlobal('fetch', apiFetch)
    expect(await b.data.hasUnsyncedChanges()).toBe(false)
    expect(serverNames()).toContain('OSYNKAT')
  })
  it('dör appen precis när passet sparats ligger utkastet inte kvar: då loggades passet två gånger', async () => {
    const { b } = await setup()
    await b.data.saveActiveWorkout({ date: '2026-09-01', templateId: 'custom', templateName: 'Fritt pass', exercises: [], startTime: 'x' })
    // Klienten öppnar databasen igen när anslutningen är död: då ska det vara sin egen
    globalThis.indexedDB = factories.get(b)!
    const original = IDBDatabase.prototype.transaction
    // Allt efter transaktionen som sparar passet uteblir
    let dead = false
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof original>) {
      if (dead) throw new Error('dödad')
      if (args[1] === 'readwrite') dead = true
      return original.apply(this, args)
    }
    try { await log(b, 'P3').catch(() => 0) } finally { IDBDatabase.prototype.transaction = original }
    expect(await names(b)).toContain('P3')
    expect(await b.data.getActiveWorkout()).toBeUndefined()
  })
  it('ett pass som öppnats igen och slutförts på nytt loggas en gång, även när en annan enhet sparat emellan', async () => {
    const { a, b } = await setup()
    await b.data.syncSeed()
    await b.data.saveActiveWorkout({ date: '2026-09-01', templateId: 'custom', templateName: 'Fritt pass', exercises: [], startTime: 'x' })
    const first = await log(b, 'FÖR TIDIGT')
    await a.data.syncSeed()
    await log(a, 'ANDRA ENHETEN')
    await b.data.reopenSession(first.id)
    await log(b, 'KLART')
    const again = await restart(b)
    await again.data.syncSeed()
    expect(await names(again)).toEqual(['ANDRA ENHETEN', 'KLART', 'P1', 'P2'])
    expect(serverNames()).toEqual(['ANDRA ENHETEN', 'KLART', 'P1', 'P2'])
  })
  it('ett påbörjat pass följer aldrig med till ett annat konto, men överlever samma kontos nya inloggning', async () => {
    const { b } = await setup()
    const draft = { date: '2026-09-01', templateId: 'custom', templateName: 'Mitt pass', exercises: [], startTime: 'x' }
    await b.data.saveActiveWorkout(draft)
    const again = await restart(b)
    await again.data.syncSeed()
    expect((await again.data.getActiveWorkout())?.templateName).toBe('Mitt pass')
    auth.uid = 'other-uid'
    try {
      const other = await restart(again)
      await other.data.syncSeed()
      expect(await other.data.getActiveWorkout()).toBeUndefined()
    } finally { auth.uid = 'test-uid' }
  })
  it('gästens påbörjade pass följer med in i kontot', async () => {
    await setup()
    auth.uid = null
    const g = await fresh()
    expect(await g.sync.canBrowseAsGuest()).toBe(true)
    await g.data.saveActiveWorkout({ date: '2026-09-01', templateId: 'custom', templateName: 'Gästpass', exercises: [], startTime: 'x' })
    auth.uid = 'test-uid'
    await g.data.syncSeed()
    expect((await g.data.getActiveWorkout())?.templateName).toBe('Gästpass')
  })
})
