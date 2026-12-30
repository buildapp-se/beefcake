import { getDB } from '../models'
import type { SetEntry, TrainingPartner } from '../models'
import { getKnownOwner } from './cloudSyncService'

/** Partnerns namn och senaste vikter, för nästa gång. Ligger bara i `settings`, som OWN_FACE_KEY: aldrig i snapshoten eller exporten, töms vid utloggning. */
export const PARTNER_KEY = 'training-partner'

export interface RememberedPartner {
  name: string
  /** Per övnings-id */
  last: Record<string, SetEntry>
}

interface Stored extends RememberedPartner {
  /** Kontot som var inloggat, null utan moln: ett annat konto på enheten ser aldrig partnern */
  owner: string | null
}

export async function loadRememberedPartner(): Promise<RememberedPartner | null> {
  const saved = (await (await getDB()).get('settings', PARTNER_KEY))?.value as Stored | undefined
  return saved && saved.owner === await getKnownOwner() ? { name: saved.name, last: saved.last } : null
}

/** `idFor` ger övningens id i katalogen: en ny övning fick sitt först när passet sparades. */
export async function rememberPartner(partner: TrainingPartner, idFor: (name: string) => string | undefined): Promise<void> {
  const before = await loadRememberedPartner()
  // En annan partner lyfter andra vikter
  const last = before?.name === partner.name ? { ...before.last } : {}
  for (const e of partner.exercises) {
    const id = e.exerciseId.startsWith('new-') ? idFor(e.exerciseName) : e.exerciseId
    const set = e.done[e.done.length - 1] ?? e.planned[0]
    if (id && set) last[id] = { sets: e.planned.length, reps: set.reps, weight: set.weight }
  }
  const value: Stored = { owner: await getKnownOwner(), name: partner.name, last }
  await (await getDB()).put('settings', { key: PARTNER_KEY, value })
}
