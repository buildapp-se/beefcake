import { getDB } from '../models'
import { getKnownOwner } from './cloudSyncService'

/** Skickas på window när ansiktet sparats eller tagits bort, så att alla Cartman-bilder byts direkt. */
export const OWN_FACE_CHANGED_EVENT = 'beefcake-own-face-changed'
/** Eget ansikte på figuren. Ligger bara i `settings`: aldrig i snapshoten, exporten eller felrapporterna. Töms vid utloggning. */
export const OWN_FACE_KEY = 'own-face'

interface OwnFace {
  /** Kontot som var inloggat: ett annat konto på samma enhet ser aldrig ansiktet */
  owner: string
  /** JPEG som data-URL, 512 × 512 */
  image: string
}

export async function loadOwnFace(): Promise<string | null> {
  const saved = (await (await getDB()).get('settings', OWN_FACE_KEY))?.value as OwnFace | undefined
  return saved && saved.owner === await getKnownOwner() ? saved.image : null
}

export async function saveOwnFace(image: string): Promise<void> {
  const owner = await getKnownOwner()
  if (!owner) throw new Error('Enheten har inget konto att spara ansiktet på')
  const value: OwnFace = { owner, image }
  await (await getDB()).put('settings', { key: OWN_FACE_KEY, value })
  window.dispatchEvent(new Event(OWN_FACE_CHANGED_EVENT))
}

export async function removeOwnFace(): Promise<void> {
  await (await getDB()).delete('settings', OWN_FACE_KEY)
  window.dispatchEvent(new Event(OWN_FACE_CHANGED_EVENT))
}
