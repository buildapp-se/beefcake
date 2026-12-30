import { isISODate, todayISO } from './date'

/**
 * Länken som lämnar partnerns set till partnerns egen Beefcake. Passet ligger i adressens fragment, som
 * webbläsaren aldrig skickar till servern, och bär inget namn på någon av de två. Allt som läses ur en
 * länk är främmande indata: `check` släpper bara igenom det den själv byggt om.
 */
export interface Handover {
  date: string
  program: string
  exercises: { name: string; sets: { reps: number; weight: number }[] }[]
}

const KEY = '#pass='
const MAX_LENGTH = 8000

function invalid(what: string): never {
  throw new Error(`Ogiltig passlänk: ${what}`)
}

function text(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed.length >= 1 && trimmed.length <= 80 ? trimmed : invalid('namn')
}

function list(value: unknown, max: number): unknown[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= max ? value : invalid('lista')
}

function check(raw: unknown): Handover {
  if (typeof raw !== 'object' || raw === null) return invalid('innehåll')
  const { v, date, program, exercises } = raw as Record<string, unknown>
  if (v !== 1) invalid('version')
  if (typeof date !== 'string' || !isISODate(date) || date > todayISO()) return invalid('datum')
  return {
    date,
    program: text(program),
    exercises: list(exercises, 40).map(e => {
      const { name, sets } = (e ?? {}) as Record<string, unknown>
      return {
        name: text(name),
        sets: list(sets, 20).map(s => {
          const [reps, weight] = Array.isArray(s) && s.length === 2 ? s as unknown[] : invalid('set')
          if (typeof reps !== 'number' || !Number.isInteger(reps) || reps < 1 || reps > 999) return invalid('reps')
          if (typeof weight !== 'number' || !(weight >= 0 && weight <= 500)) return invalid('vikt')
          return { reps, weight }
        })
      }
    })
  }
}

/** Fragmentet med `#pass=` först. Kastar hellre än ger en länk som mottagaren inte kan öppna. */
export function encodeHandover({ date, program, exercises }: Handover): string {
  const payload = {
    v: 1, date, program: program.trim().slice(0, 80),
    exercises: exercises.map(e => ({ name: e.name.trim().slice(0, 80), sets: e.sets.map(s => [s.reps, s.weight]) }))
  }
  check(payload)
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  const code = btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return code.length <= MAX_LENGTH ? KEY + code : invalid('för långt')
}

/** Passet i adressen, null när adressen inte bär något. Kastar när det inte går att läsa. */
export function findHandover(hash: string): Handover | null {
  if (!hash.startsWith(KEY)) return null
  const code = hash.slice(KEY.length)
  if (code.length > MAX_LENGTH) invalid('för långt')
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  return check(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
}
