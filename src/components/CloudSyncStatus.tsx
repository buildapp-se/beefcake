import { useEffect, useState } from 'preact/hooks'
import { getCloudSyncError, subscribeToCloudSyncError } from '../services/cloudSyncService'
import { saveBackupToFile } from '../services/backupService'
import { uploadSnapshot } from '../services/dataService'
import { Button } from './Button'

async function saveThenReload(): Promise<void> {
  const result = await saveBackupToFile()
  if (result.success) window.location.reload()
}

export function CloudSyncStatus() {
  const [error, setError] = useState(getCloudSyncError())

  useEffect(() => subscribeToCloudSyncError(setError), [])
  // Passet är sparat på enheten: försök igen när nätet är tillbaka eller appen tas fram, i stället för att
  // vänta på nästa sparning. En omstart läser D1 och tar inte med det som aldrig kom upp.
  useEffect(() => {
    if (!error) return
    const retry = () => { if (document.visibilityState === 'visible') uploadSnapshot().catch(() => undefined) }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [error])

  if (!error) return null

  return (
    <div class="sync-error" role="alert">
      <span>
        <strong>Molnsynk misslyckades.</strong> {error}
      </span>
      {/* Omladdningen ersätter det lokala med D1:s snapshot, så det lokala sparas
          som fil först: en revisionskonflikt får inte kasta pass (OWASP 2026-09-16, A04).
          Sparningen kan avbrytas i filväljaren, då laddas sidan inte om. */}
      <Button size="sm" onClick={() => void saveThenReload()}>Spara lokal kopia och ladda om</Button>
    </div>
  )
}
