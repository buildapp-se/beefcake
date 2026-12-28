import { getDB } from '../models'

const PRESETS_KEY = 'rest-timer-presets'
const ALARM_DURATION_KEY = 'rest-timer-alarm-duration'
const DEFAULT_PRESETS = [3, 5, 8]
export const DEFAULT_REST_TIMER_ALARM_DURATION = 19
export const REST_TIMER_ALARM_DURATION_CHANGED_EVENT = 'beefcake-alarm-duration-changed'
export type RestTimerAlarmDuration = number | null

function validPresets(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 60)
}

export async function loadRestTimerPresets(): Promise<number[]> {
  const db = await getDB()
  const setting = await db.get('settings', PRESETS_KEY)
  return validPresets(setting?.value) ? setting.value : [...DEFAULT_PRESETS]
}

export async function saveRestTimerPresets(presets: number[]): Promise<void> {
  if (!validPresets(presets)) {
    throw new Error('Snabbvalen måste vara tre tider på 1 till 60 minuter.')
  }
  const db = await getDB()
  await db.put('settings', { key: PRESETS_KEY, value: presets })
}

function validAlarmDuration(value: unknown): value is RestTimerAlarmDuration {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 3600)
}

export async function loadRestTimerAlarmDuration(): Promise<RestTimerAlarmDuration> {
  const db = await getDB()
  const setting = await db.get('settings', ALARM_DURATION_KEY)
  return validAlarmDuration(setting?.value) ? setting.value : DEFAULT_REST_TIMER_ALARM_DURATION
}

export async function saveRestTimerAlarmDuration(duration: RestTimerAlarmDuration): Promise<void> {
  if (!validAlarmDuration(duration)) {
    throw new Error('Alarmtiden måste vara 1 till 3 600 sekunder eller utan tidsgräns.')
  }
  const db = await getDB()
  await db.put('settings', { key: ALARM_DURATION_KEY, value: duration })
}

export async function showRestTimerNotification(): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready
      const options: NotificationOptions & { vibrate?: number[] } = {
        body: 'Vilopausen är slut. Dags för nästa set.',
        tag: 'beefcake-rest-timer',
        icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
        vibrate: [180, 100, 180]
      }
      await registration.showNotification('Beefcake', options)
    } else {
      new Notification('Beefcake', { body: 'Vilopausen är slut. Dags för nästa set.' })
    }
  } catch {
    // The in-app signal and sound still work when notification delivery is blocked.
  }
}

export async function requestRestTimerNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported'
  return Notification.requestPermission()
}

/**
 * När vilan är slut, som klockslag i ms. Sparas så nedräkningen överlever att appen startas
 * om: iOS kastar ut en webbapp som ligger i bakgrunden, och timern fanns bara i minnet.
 * localStorage för att det läses synkront i första renderingen.
 */
const REST_DEADLINE_KEY = 'beefcake-rest-deadline'

const REST_PAUSED_KEY = 'beefcake-rest-paused'
/** En vila som gick ut medan appen var borta visas som slut så här länge, sedan glöms den */
const REST_OVER_MS = 3 * 3_600_000

/** Sparad sluttid. Den kan ha passerat: då tog vilan slut medan appen var borta, och det ska synas. */
export function loadRestDeadline(): number | null {
  try {
    const deadline = Number(localStorage.getItem(REST_DEADLINE_KEY))
    if (Number.isFinite(deadline) && deadline > Date.now() - REST_OVER_MS) return deadline
    localStorage.removeItem(REST_DEADLINE_KEY)
  } catch { /* Utan localStorage lever timern i minnet som förut */ }
  return null
}

export function saveRestDeadline(deadline: number | null): void {
  try {
    localStorage.removeItem(REST_PAUSED_KEY)
    if (deadline === null) localStorage.removeItem(REST_DEADLINE_KEY)
    else localStorage.setItem(REST_DEADLINE_KEY, String(deadline))
  } catch { /* se loadRestDeadline */ }
}

/** Sekunder kvar på en pausad vila, annars null. En ny sluttid (eller ingen) tar bort den. */
export function loadRestPaused(): number | null {
  try {
    const seconds = Number(localStorage.getItem(REST_PAUSED_KEY))
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null
  } catch { return null }
}

export function saveRestPaused(seconds: number): void {
  saveRestDeadline(null)
  try { localStorage.setItem(REST_PAUSED_KEY, String(seconds)) } catch { /* se loadRestDeadline */ }
}

export function startRestTimer(seconds?: number): void {
  window.dispatchEvent(new CustomEvent('beefcake-start-timer', { detail: { seconds } }))
}

/** Passet är slut eller avbrutet: en vila som pågår ska inte larma. */
export function stopRestTimer(): void {
  saveRestDeadline(null)
  window.dispatchEvent(new CustomEvent('beefcake-stop-timer'))
}

export function triggerHaptic(pattern: number | number[] = 40): void {
  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern)
    } catch {
      // Ignore vibration errors if blocked by browser
    }
  }
}
