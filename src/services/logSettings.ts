import { getDB } from '../models'

/** Val för loggvyn, per enhet. Sparade värden i passen rörs aldrig när ett val stängs av. */
export interface LogSettings {
  /** En ändring av vikt eller reps gäller alla set som är kvar i övningen */
  sameForAll: boolean
  rpe: boolean
  warmup: boolean
  setTypes: boolean
  /** Telefon: vilan täcker setlistan med stor klocka och nästa set */
  bigRest: boolean
}

export const DEFAULT_LOG_SETTINGS: LogSettings = { sameForAll: true, rpe: false, warmup: false, setTypes: false, bigRest: true }
const KEY = 'log-settings'

export async function loadLogSettings(): Promise<LogSettings> {
  const saved = (await (await getDB()).get('settings', KEY))?.value
  return { ...DEFAULT_LOG_SETTINGS, ...(typeof saved === 'object' && saved !== null ? saved : {}) }
}

export async function saveLogSettings(settings: LogSettings): Promise<void> {
  await (await getDB()).put('settings', { key: KEY, value: settings })
}
