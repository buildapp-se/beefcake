import type { ActiveWorkout } from '../models'

/**
 * Det pågående passets senaste ändring, skriven synkront vid sidan av IndexedDB: dör appen direkt
 * efter ett bockat set, eller är databasens anslutning borta (iOS i bakgrunden), hann inte utkastet dit.
 * Kopian är bara en nyare version av ett utkast som finns: saknas utkastet, eller är det ett annat
 * pass, gäller den aldrig, annars kunde ett slutfört pass komma tillbaka och loggas en gång till.
 */
const KEY = 'beefcake-active-workout'

export function writeDraftBackup(draft: ActiveWorkout): void {
  try { localStorage.setItem(KEY, JSON.stringify(draft)) } catch { /* Fullt eller blockerat: IndexedDB gäller som förut */ }
}

export function clearDraftBackup(): void {
  try { localStorage.removeItem(KEY) } catch { /* se ovan */ }
}

/** Samma pass öppet i två flikar: den andra flikens ändring, annars skrev den inaktuella över den. null när det inte rör flikens pass. */
export function draftFromOtherTab(event: Pick<StorageEvent, 'key' | 'newValue'>, ownStartTime: string | null): ActiveWorkout | null {
  if (event.key !== KEY || !event.newValue || ownStartTime === null) return null
  try {
    const draft = JSON.parse(event.newValue) as ActiveWorkout
    return Array.isArray(draft.exercises) && draft.startTime === ownStartTime ? draft : null
  } catch { return null }
}

export function newestDraft(stored: ActiveWorkout | undefined): ActiveWorkout | undefined {
  if (!stored) return undefined
  try {
    const backup = JSON.parse(localStorage.getItem(KEY) ?? 'null') as ActiveWorkout | null
    if (backup && Array.isArray(backup.exercises) && backup.startTime === stored.startTime && backup.updatedAt > stored.updatedAt) return backup
  } catch { /* Trasig kopia: IndexedDB gäller */ }
  return stored
}
