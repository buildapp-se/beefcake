import type { CardioEntry } from '../models'

/** Förslagen i aktivitetsfältet. Fritext går också, "Annat" är bara ett förslag bland andra. */
export const CARDIO_ACTIVITIES = ['Promenad', 'Löpning', 'Cykling', 'Simning', 'Annat']

/** "45 min · 3,2 km", raden som ersätter "övningar · kg" för ett cardiopass. */
export function cardioSummary(c: CardioEntry): string {
  return c.km ? `${c.minutes} min · ${c.km.toLocaleString('sv-SE')} km` : `${c.minutes} min`
}

// ponytail: tak mot felskrivningar (300 för 30, 50 km för 5,0), inte en gräns för ultralopp
const MAX_MINUTES = 1440
const MAX_KM = 1000

/** Minuterna som tal, eller NaN. Fältet är `type="number"`, så decimalpunkt. */
export function parseCardioMinutes(text: string): number {
  return text.trim() ? Number(text) : NaN
}

/** Km med decimalkomma eller punkt; tomt fält ger undefined, ogiltigt NaN. */
export function parseCardioKm(text: string): number | undefined {
  return text.trim() ? Number(text.replace(',', '.')) : undefined
}

/** Varför cardiopasset inte går att spara, eller null när det går. */
export function cardioInputProblem(activity: string, minutes: string, km: string): string | null {
  if (!activity.trim()) return 'Skriv vilken aktivitet du gjorde.'
  const m = parseCardioMinutes(minutes)
  if (!(m >= 1 && m <= MAX_MINUTES)) return 'Skriv tiden i minuter, mellan 1 och 1 440.'
  const k = parseCardioKm(km)
  if (k !== undefined && !(k >= 0 && k <= MAX_KM)) return 'Skriv sträckan i kilometer, mellan 0 och 1 000, till exempel 3,5.'
  return null
}
