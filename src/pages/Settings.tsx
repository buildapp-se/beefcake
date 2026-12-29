import { useState, useEffect, useRef } from 'preact/hooks'
import { getAllTemplates, exportAllData, importAllData, exportSessionsCSV, clearActiveWorkout, clearAllData, getBodyWeights, saveBodyWeight, deleteBodyWeight, getResumableWorkout, hasUnsyncedChanges, signOutAndClear, restoreCloudVersion } from '../services/dataService'
import { formatDateTime, formatDateWithWeekday, todayISO } from '../lib/date'
import { formatWeight, parseDecimal } from '../lib/format'
import { findLastBackupAt, saveBackupToFile } from '../services/backupService'
import { icon } from '../icons'
import { BeefcakeImage, faceLabel, useBeefcakeStreak, useFaceDialog, useOwnFace } from '../components/BeefcakeBadge'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { useAuthUser, useIsGuest } from '../components/LoginGate'
import { getReminderEnabled, listCloudRevisions, setReminderEnabled, type CloudRevision } from '../services/cloudSyncService'
import {
  DEFAULT_REST_TIMER_ALARM_DURATION,
  loadRestTimerAlarmDuration,
  REST_TIMER_ALARM_DURATION_CHANGED_EVENT,
  saveRestTimerAlarmDuration,
  type RestTimerAlarmDuration
} from '../services/timerService'
import { DEFAULT_LOG_SETTINGS, loadLogSettings, saveLogSettings, type LogSettings } from '../services/logSettings'
import { EmptyState } from '../components/EmptyState'
import { useNewDay } from '../components/useNewDay'
import { Field } from '../components/Field'
import type { Template, BodyWeight } from '../models'

const LOG_EXTRAS: { key: 'bigRest' | 'rpe' | 'warmup' | 'setTypes'; label: string }[] = [
  { key: 'bigRest', label: 'Stor vila mellan seten, på telefon' },
  { key: 'rpe', label: 'RPE, ansträngning per set' },
  { key: 'warmup', label: 'Knappen Uppvärmning' },
  { key: 'setTypes', label: 'Settyper: uppvärmning, drop och failure' }
]

const MAX_BODY_WEIGHT_KG = 400 // ponytail: tak mot felskrivningar som 825 för 82,5, inte en medicinsk gräns

/** Kroppsvikt: "82,5" eller "82.5" till tal med en decimal, 0, över taket eller ogiltigt ger null. */
function parseKg(text: string): number | null {
  const n = parseDecimal(text)
  if (n === null) return null
  const kg = Math.round(n * 10) / 10
  return kg > 0 && kg <= MAX_BODY_WEIGHT_KG ? kg : null
}

function parseAlarmSeconds(text: string): number | null {
  if (!/^\d+$/.test(text)) return null
  const seconds = Number.parseInt(text, 10)
  return seconds >= 1 && seconds <= 3600 ? seconds : null
}

/** Samma ruta som på figuren på Hem, så att ansiktet går att hitta igen och ta bort. */
function FaceRow({ onMessage }: { onMessage: (message: string) => void }) {
  const { level } = useBeefcakeStreak()
  const face = useOwnFace()
  const { open, dialog } = useFaceDialog(level, onMessage)
  return (
    <div class="face-row">
      <BeefcakeImage class="beefcake-avatar" level={level} headOnly alt="" width="40" height="40" />
      <Button variant="secondary" onClick={open}>{faceLabel(face)}</Button>
      {dialog}
    </div>
  )
}

// Toast component
function Toast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3000)
    return () => clearTimeout(timer)
  }, [onDismiss])

  return (
    <div class="toast" onClick={onDismiss}>
      {message}
    </div>
  )
}

// Delete confirmation dialog
function DeleteDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Radera'
}: {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmLabel?: string
}) {
  if (!isOpen) return null

  return (
    <Dialog labelledBy="import-dialog-title" onClose={onClose}>
      <div class="flex justify-between items-center mb">
        <h2 id="import-dialog-title" class="m-0">{title}</h2>
        <button class="banner-dismiss" onClick={onClose} aria-label="Stäng">
          <svg width="16" height="16" viewBox="0 0 19 19"><use href={icon('x-icon')} /></svg>
        </button>
      </div>
      <p>{message}</p>
      <div class="flex gap mt justify-end">
        <Button variant="secondary" onClick={onClose}>Avbryt</Button>
        <Button variant="danger" onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Dialog>
  )
}

export function Settings() {
  const guest = useIsGuest()
  const [importing, setImporting] = useState(false)
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [clearConfirmText, setClearConfirmText] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [unsyncedDialogOpen, setUnsyncedDialogOpen] = useState(false)
  // Kroppsvikt: datum förvalt i dag, kilo som text så decimalkomma fungerar i alla tangentbord
  const [bodyWeights, setBodyWeights] = useState<BodyWeight[]>([])
  const [bwDate, setBwDate] = useState(() => todayISO())
  useNewDay((from, to) => setBwDate(d => d === from ? to : d))
  const [bwKg, setBwKg] = useState('')
  const bwKgRef = useRef<HTMLInputElement>(null)
  const authUser = useAuthUser()
  // Latmask-mejlet: null tills servern svarat
  const [reminders, setReminders] = useState<boolean | null>(null)
  // Tidigare versioner på kontot: hämtas först när användaren ber om dem
  const [versions, setVersions] = useState<CloudRevision[] | null>(null)
  const [workoutDialogOpen, setWorkoutDialogOpen] = useState(false)
  const [versionsBusy, setVersionsBusy] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<CloudRevision | null>(null)
  const [alarmDuration, setAlarmDuration] = useState<RestTimerAlarmDuration>(DEFAULT_REST_TIMER_ALARM_DURATION)
  const [alarmSeconds, setAlarmSeconds] = useState(String(DEFAULT_REST_TIMER_ALARM_DURATION))
  const [alarmSaving, setAlarmSaving] = useState(false)
  const [logSettings, setLogSettings] = useState<LogSettings>(DEFAULT_LOG_SETTINGS)

  useEffect(() => {
    loadLogSettings().then(setLogSettings).catch(err => console.error('Fel vid läsning av valen för Logga pass:', err))
  }, [])

  function toggleLogSetting(key: keyof LogSettings, on: boolean) {
    const next = { ...logSettings, [key]: on }
    setLogSettings(next)
    saveLogSettings(next).catch(err => {
      console.error('Fel vid sparning av valen för Logga pass:', err)
      setError('Kunde inte spara valet. Försök igen.')
    })
  }

  useEffect(() => {
    if (!authUser) return
    getReminderEnabled().then(setReminders).catch(err => {
      console.error('Fel vid läsning av påminnelsen:', err)
      // Inte setError: utan nät byttes hela sidan, med backup och export, mot felrutan
      setToastMessage('Inställningen för mejl kunde inte läsas.')
    })
  }, [authUser])

  async function loadVersions() {
    setVersionsBusy(true)
    try {
      setVersions(await listCloudRevisions())
    } catch (err) {
      console.error('Fel vid läsning av versionerna:', err)
      setError('Kunde inte läsa tidigare versioner. Försök igen.')
    } finally {
      setVersionsBusy(false)
    }
  }

  async function handleRestoreVersion(target: CloudRevision) {
    setVersionsBusy(true)
    try {
      await restoreCloudVersion(target.revision)
      setRestoreTarget(null)
      setToastMessage(`Versionen från ${formatDateTime(target.createdAt)} är återställd`)
      await Promise.all([loadData(), loadVersions()])
    } catch (err) {
      console.error('Fel vid återställning:', err)
      setError(err instanceof Error ? err.message : 'Kunde inte återställa versionen. Försök igen.')
    } finally {
      setVersionsBusy(false)
    }
  }

  async function handleReminders(enabled: boolean) {
    setReminders(enabled)
    try {
      await setReminderEnabled(enabled)
      setToastMessage(enabled ? 'Latmask-mejlet är på' : 'Latmask-mejlet är av')
    } catch (err) {
      console.error('Fel vid sparande av påminnelsen:', err)
      setReminders(!enabled)
      setError('Kunde inte spara inställningen för mejl. Försök igen.')
    }
  }

  async function loadData() {
    try {
      setLoading(true)
      setError(null)
      const [ts, bws, backupAt, savedAlarmDuration] = await Promise.all([
        getAllTemplates(),
        getBodyWeights(),
        findLastBackupAt(),
        loadRestTimerAlarmDuration()
      ])
      setTemplates(ts)
      setBodyWeights(bws)
      setLastBackupAt(backupAt)
      setAlarmDuration(savedAlarmDuration)
      if (savedAlarmDuration !== null) setAlarmSeconds(String(savedAlarmDuration))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Okänt fel')
      console.error('Fel vid laddning av inställningar:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  async function handleSaveAlarmDuration() {
    const seconds = parseAlarmSeconds(alarmSeconds)
    if (seconds === null) return
    try {
      setAlarmSaving(true)
      await saveRestTimerAlarmDuration(seconds)
      setAlarmDuration(seconds)
      window.dispatchEvent(new CustomEvent<RestTimerAlarmDuration>(REST_TIMER_ALARM_DURATION_CHANGED_EVENT, { detail: seconds }))
      setToastMessage(`Alarmet ljuder i ${seconds} sekunder`)
    } catch (err) {
      console.error('Fel vid sparande av alarmtid:', err)
      setError('Kunde inte spara alarmtiden. Försök igen.')
    } finally {
      setAlarmSaving(false)
    }
  }

  async function handleAlarmUntilStopped(enabled: boolean) {
    const nextDuration = enabled
      ? null
      : (parseAlarmSeconds(alarmSeconds) ?? DEFAULT_REST_TIMER_ALARM_DURATION)
    try {
      setAlarmSaving(true)
      await saveRestTimerAlarmDuration(nextDuration)
      setAlarmDuration(nextDuration)
      window.dispatchEvent(new CustomEvent<RestTimerAlarmDuration>(REST_TIMER_ALARM_DURATION_CHANGED_EVENT, { detail: nextDuration }))
      if (nextDuration !== null) setAlarmSeconds(String(nextDuration))
      setToastMessage(enabled ? 'Alarmet ljuder tills du tystar det' : `Alarmet ljuder i ${nextDuration} sekunder`)
    } catch (err) {
      console.error('Fel vid sparande av alarmtid:', err)
      setError('Kunde inte spara alarmtiden. Försök igen.')
    } finally {
      setAlarmSaving(false)
    }
  }

  async function handleSaveBodyWeight() {
    const kg = parseKg(bwKg)
    if (!kg || !/^\d{4}-\d{2}-\d{2}$/.test(bwDate)) return
    try {
      await saveBodyWeight(bwDate, kg)
      setBodyWeights(await getBodyWeights())
      setBwKg('')
      bwKgRef.current?.focus() // nästa värde utan att leta upp fältet igen
      setToastMessage('Kroppsvikt sparad')
    } catch (err) {
      console.error('Fel vid sparande av kroppsvikt:', err)
      setError('Kunde inte spara kroppsvikten. Försök igen.')
    }
  }

  // Egen kroppsviktsdata, ett värde: ingen bekräftelsedialog
  async function handleDeleteBodyWeight(date: string) {
    try {
      await deleteBodyWeight(date)
      setBodyWeights(await getBodyWeights())
    } catch (err) {
      console.error('Fel vid borttagning av kroppsvikt:', err)
      setError('Kunde inte ta bort kroppsvikten. Försök igen.')
    }
  }

  async function handleExportJSON() {
    try {
      const json = await exportAllData()
      downloadFile(json, 'beefcake-backup.json', 'application/json')
    } catch (err) {
      console.error('Fel vid export:', err)
      setError('Kunde inte exportera data. Försök igen.')
    }
  }

  async function handleExportCSV() {
    try {
      const csv = await exportSessionsCSV()
      // BOM: utan den läser Excel filen som ANSI och Övning blir Ã–vning
      downloadFile('\uFEFF' + csv, 'beefcake-sessions.csv', 'text/csv;charset=utf-8')
    } catch (err) {
      console.error('Fel vid export:', err)
      setError('Kunde inte exportera data. Försök igen.')
    }
  }

  async function handleBackup() {
    try {
      const result = await saveBackupToFile()
      if (result.cancelled) return
      if (!result.success) throw new Error(result.error ?? 'Okänt fel')
      setLastBackupAt(await findLastBackupAt())
      setToastMessage('Manuell backup sparad')
    } catch (err) {
      console.error('Fel vid backup:', err)
      setError('Kunde inte spara backup. Försök igen.')
    }
  }

  function downloadFile(content: string, filename: string, type: string) {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  function handleFileImport(e: Event) {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    // Tömt så att samma fil kan väljas igen efter ett misslyckat försök, annars kommer inget change
    target.value = ''
    if (file) {
      setImportFile(file)
      setImportDialogOpen(true)
    }
  }

  function dismissImportDialog() {
    setImportDialogOpen(false)
    setImportFile(null)
  }

  async function confirmImport() {
    if (!importFile) return
    setImportDialogOpen(false)
    setImporting(true)
    try {
      const text = await importFile.text()
      await importAllData(text)
      setToastMessage('Importen är klar. Laddar om sidan…')
      setTimeout(() => {
        window.location.reload()
      }, 500)
    } catch (err) {
      console.error(err)
      setToastMessage(err instanceof Error ? `Import misslyckades. ${err.message}` : 'Import misslyckades')
    } finally {
      setImporting(false)
      setImportFile(null)
    }
  }

  function dismissClearDialog() {
    setClearDialogOpen(false)
    setClearConfirmText('')
  }

  async function confirmClearAll() {
    if (clearConfirmText !== 'RADERA') {
      setToastMessage('Bekräftelse misslyckades')
      dismissClearDialog()
      return
    }
    setClearDialogOpen(false)
    setClearConfirmText('')
    try {
      await clearAllData()
    } catch (err) {
      console.error('Kontots data kunde inte raderas:', err)
      setToastMessage('Enheten är tömd, men kontot kunde inte nås. Radera igen när du har nät.')
      return
    }
    setToastMessage('All data raderad. Laddar om…')
    setTimeout(() => {
      window.location.reload()
    }, 500)
  }

  // Utloggningen tömmer enheten: pass som aldrig nådde kontot försvann utan ett ord
  async function handleSignOut(evenIfUnsynced = false, evenIfWorkout = evenIfUnsynced) {
    if (signingOut) return // inte disabled: då tappar knappen fokus och dialogen kan inte lämna tillbaka det
    setUnsyncedDialogOpen(false)
    setWorkoutDialogOpen(false)
    setSigningOut(true)
    try {
      if (!evenIfWorkout && await getResumableWorkout()) { setWorkoutDialogOpen(true); return }
      // Var passet redan sparat och öppnat igen ska det sparade tillbaka till kontot först
      await clearActiveWorkout()
      if (!evenIfUnsynced && await hasUnsyncedChanges()) { setUnsyncedDialogOpen(true); return }
      await signOutAndClear()
    } catch (err) {
      console.error('Kunde inte logga ut:', err)
      setToastMessage('Kunde inte logga ut. Försök igen.')
    } finally {
      setSigningOut(false)
    }
  }

  function handleClearAll() {
    setClearDialogOpen(true)
  }

  function handleClearConfirmChange(e: Event) {
    const target = e.target as HTMLInputElement
    setClearConfirmText(target.value)
  }

  function dismissError() {
    setError(null)
    loadData()
  }

  function dismissToast() {
    setToastMessage(null)
  }

  if (loading) {
    // Egen nyckel: Preact återanvänder annars skelettets noder för innehållet och flyttar dem, vilket räknas som layoutskift
    return (
      <div key="skeleton">
        <h1 class="page-title">Inställningar</h1>
        <Card class="skeleton skeleton-card"></Card>
        <Card class="skeleton skeleton-card"></Card>
        <Card class="skeleton skeleton-card"></Card>
        {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
      </div>
    )
  }

  if (error) {
    return (
      <div>
        <h1 class="page-title">Inställningar</h1>
        <EmptyState
          title="Något gick fel"
          message={error}
          action={<Button onClick={dismissError}>Försök igen</Button>}
        />
        {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
      </div>
    )
  }

  return (
    <div>
      <h1 class="page-title">Inställningar</h1>

      {templates.length === 0 ? (
        <Card class="mb">
          <EmptyState
            title="Inga program ännu"
            message="Skapa ditt första program för att komma igång."
            action={<Button href="/templates">Skapa program</Button>}
          />
        </Card>
      ) : null}

      <Card title="Kroppsvikt">
        <form class="flex gap-sm items-end flex-wrap" onSubmit={e => { e.preventDefault(); void handleSaveBodyWeight() }}>
          <Field label="Datum" class="m-0">
            <input type="date" value={bwDate} max={todayISO()} onChange={(e: Event) => setBwDate((e.target as HTMLInputElement).value)} />
          </Field>
          <Field label="Kg" class="m-0">
            <input
              type="text"
              inputMode="decimal"
              class="input-short"
              ref={bwKgRef}
              value={bwKg}
              placeholder="82,5"
              aria-label="Kroppsvikt i kilo"
              onInput={(e: Event) => setBwKg((e.target as HTMLInputElement).value)}
            />
          </Field>
          <Button type="submit" disabled={parseKg(bwKg) === null}>Spara</Button>
        </form>
        {bwKg.trim() !== '' && parseKg(bwKg) === null && (
          <p class="text-xs text-danger m-0 mt-sm" role="alert">Skriv vikten i kilo, mellan 0,1 och {MAX_BODY_WEIGHT_KG}, till exempel 82,5.</p>
        )}
        {bodyWeights.length > 0 && (
          <div class="table-wrap mt">
            <table>
              <tbody>
                {bodyWeights.slice(0, 10).map(b => (
                  <tr key={b.date}>
                    <td>{formatDateWithWeekday(b.date)}</td>
                    <td class="tabular-nums font-600">{formatWeight(b.kg)} kg</td>
                    <td class="remove-cell">
                      <button type="button" class="btn-remove" onClick={() => handleDeleteBodyWeight(b.date)} aria-label={`Ta bort kroppsvikt ${b.date}`}>
                        <svg width="20" height="20" viewBox="0 0 19 19"><use href={icon('trash-icon')} /></svg>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p class="text-xs text-muted m-0 mt-sm">Ett värde per dag, samma datum skriver över. De tio senaste visas här, kurvan finns i Statistik.</p>
      </Card>

      <Card title="Logga pass">
        {LOG_EXTRAS.map(({ key, label }) => (
          <label class="toggle-row" key={key}>
            <input type="checkbox" checked={logSettings[key]} onChange={e => toggleLogSetting(key, e.currentTarget.checked)} />
            <span>{label}</span>
          </label>
        ))}
        <p class="text-xs text-muted m-0 mt-sm">Avstängt syns inte när du loggar. Det du redan sparat ligger kvar. Gäller den här enheten.</p>
      </Card>

      <Card title="Vilotimer">
        <label class="toggle-row mb">
          <input
            type="checkbox"
            checked={alarmDuration === null}
            disabled={alarmSaving}
            onChange={(e: Event) => void handleAlarmUntilStopped((e.target as HTMLInputElement).checked)}
          />
          <span>Låt alarmet fortsätta tills jag trycker på Tysta ljudet.</span>
        </label>
        <form class="flex gap-sm items-end flex-wrap" onSubmit={e => { e.preventDefault(); void handleSaveAlarmDuration() }}>
          <Field label="Annars tystnar alarmet efter" class="m-0">
            <div class="flex gap-sm items-center">
              <input
                type="number"
                min="1"
                max="3600"
                step="1"
                class="input-short"
                value={alarmSeconds}
                disabled={alarmDuration === null || alarmSaving}
                onInput={(e: Event) => setAlarmSeconds((e.target as HTMLInputElement).value)}
                aria-label="Alarmtid i sekunder"
              />
              <span>sekunder</span>
            </div>
          </Field>
          <Button variant="secondary" type="submit" disabled={alarmDuration === null || alarmSaving || parseAlarmSeconds(alarmSeconds) === null}>Spara</Button>
        </form>
        <p class="text-xs text-muted m-0 mt-sm">Inställningen sparas på den här enheten.</p>
      </Card>

      <Card title="Export / Import">
        <div class="flex flex-wrap gap mb">
          <Button variant="secondary" onClick={handleExportJSON}>Exportera alla träningsdata</Button>
          <Button variant="secondary" onClick={handleExportCSV}>Exportera passlista</Button>
        </div>
        <div class="flex flex-wrap gap mb">
          <Button variant="secondary" onClick={handleBackup}>Spara manuell backup</Button>
        </div>
        <p class="text-xs text-muted m-0 mt-sm">
          {lastBackupAt ? `Senaste manuella backup: ${formatDateTime(lastBackupAt)}` : 'Ingen manuell backup sparad än'}
        </p>
        <p class="mb text-muted">
          Export och import hjälper dig att spara en egen kopia av dina pass.
        </p>
        <Field label="Importera sparad kopia" class="m-0">
          <label for="import-file" class="btn btn-secondary import-file-button">Välj fil</label>
          <input
            id="import-file"
            type="file"
            class="visually-hidden"
            accept=".json"
            onChange={handleFileImport}
            disabled={importing}
          />
        </Field>
      </Card>

      {guest && (
        <Card title="Konto">
          <p class="mb text-muted">Du kör utan konto: passen finns bara på den här enheten. Med ett konto sparas de i molnet, och det du redan loggat följer med.</p>
          <Button href="/konto">Logga in eller skapa konto</Button>
        </Card>
      )}

      {authUser && (
        <Card title="Konto">
          <p class="mb text-muted">Inloggad som <strong>{authUser.email}</strong>. Dina pass sparas på kontot och på den här enheten.</p>
          <label class="toggle-row mb">
            <input
              type="checkbox"
              checked={reminders === true}
              disabled={reminders === null}
              onChange={(e: Event) => void handleReminders((e.target as HTMLInputElement).checked)}
            />
            <span>Mejla mig varje dag jag inte har tränat, från dag fyra. "Nu har du inte tränat på 4 dagar, din latmask."</span>
          </label>
          <FaceRow onMessage={setToastMessage} />
          <Button variant="secondary" onClick={() => void handleSignOut()}>{signingOut ? 'Loggar ut…' : 'Logga ut'}</Button>
        </Card>
      )}

      {authUser && (
        <Card title="Tidigare versioner">
          <p class="mb text-muted">Kontot sparar de 20 senaste sparningarna och den första varje månad i två år. En återställning skrivs som en ny version, så inget raderas och du kan gå tillbaka igen.</p>
          {versions === null ? (
            <Button variant="secondary" onClick={() => void loadVersions()} disabled={versionsBusy}>{versionsBusy ? 'Hämtar…' : 'Visa tidigare versioner'}</Button>
          ) : versions.length === 0 ? (
            <p class="m-0 text-muted">Inga sparade versioner än.</p>
          ) : (
            <ul class="version-list" aria-label="Tidigare versioner">
              {versions.map((v, i) => (
                <li key={v.revision}>
                  <span class="tabular-nums">{formatDateTime(v.createdAt)}</span>
                  <span class="text-muted tabular-nums">{v.sessions.toLocaleString('sv-SE')} pass</span>
                  {i === 0
                    ? <span class="text-muted">Nuvarande</span>
                    : restoreTarget?.revision === v.revision
                      ? (
                        <span class="version-confirm">
                          <Button size="sm" onClick={() => void handleRestoreVersion(v)} disabled={versionsBusy}>{versionsBusy ? 'Återställer…' : 'Ja, återställ'}</Button>
                          <Button size="sm" variant="secondary" onClick={() => setRestoreTarget(null)} disabled={versionsBusy}>Avbryt</Button>
                        </span>
                      )
                      : <Button size="sm" variant="secondary" onClick={() => setRestoreTarget(v)} disabled={versionsBusy}>Återställ</Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="Data">
        <p class="mb text-muted">
          Dina pass sparas på kontot och på den här enheten. Som gäst sparas de bara här.
        </p>
        <Button variant="danger" onClick={handleClearAll}>Radera all data</Button>
      </Card>

      <Card title="Om">
        <p>Beefcake, träningslogg för styrketräning</p>
        <p class="text-sm text-muted m-0">Logga set, jämför med förra gången och följ dina rekord.</p>
      </Card>

      {/* Import confirmation dialog */}
      <DeleteDialog
        isOpen={importDialogOpen}
        onClose={dismissImportDialog}
        onConfirm={confirmImport}
        title="Importera sparad kopia"
        message="Detta kommer att ersätta ALL data. Är du säker?"
        confirmLabel="Ersätt"
      />

      {/* Clear all data dialog with text confirmation */}
      {clearDialogOpen && (
        <Dialog labelledBy="clear-dialog-title" onClose={dismissClearDialog}>
          <div class="flex justify-between items-center mb">
            <h2 id="clear-dialog-title" class="m-0">Radera all data</h2>
            <button class="banner-dismiss" onClick={dismissClearDialog} aria-label="Stäng">
              <svg width="16" height="16" viewBox="0 0 19 19"><use href={icon('x-icon')} /></svg>
            </button>
          </div>
          <p>Detta raderar alla pass {guest ? 'på den här enheten' : 'på ditt konto och den här enheten'}. Är du säker?</p>
          <p class="mt">Skriv "RADERA" för att bekräfta:</p>
          <div class="input-group mt">
            <input
              type="text"
              value={clearConfirmText}
              onChange={handleClearConfirmChange}
              placeholder="RADERA"
              aria-label="Skriv RADERA för att bekräfta"
            />
          </div>
          <div class="flex gap mt justify-end">
            <Button variant="secondary" onClick={dismissClearDialog}>Avbryt</Button>
            <Button variant="danger" onClick={confirmClearAll}>Radera</Button>
          </div>
        </Dialog>
      )}

      {workoutDialogOpen && (
        <Dialog labelledBy="workout-dialog-title" onClose={() => setWorkoutDialogOpen(false)}>
          <h2 id="workout-dialog-title" class="m-0 mb-sm">Du har ett pågående pass</h2>
          <p>Utloggningen tömmer enheten, och passet är inte sparat på kontot förrän du slutför det.</p>
          <div class="flex flex-wrap gap mt justify-end">
            <Button variant="danger" onClick={() => void handleSignOut(false, true)}>Logga ut och släng passet</Button>
            <Button href="/log">Till passet</Button>
          </div>
        </Dialog>
      )}

      {unsyncedDialogOpen && (
        <Dialog labelledBy="unsynced-dialog-title" onClose={() => setUnsyncedDialogOpen(false)}>
          <h2 id="unsynced-dialog-title" class="m-0 mb-sm">Allt är inte sparat på kontot</h2>
          <p>Den senaste synken misslyckades. Loggar du ut nu töms enheten, och pass som bara finns här försvinner. Vänta tills du har nät, eller spara en kopia först.</p>
          <div class="flex flex-wrap gap mt justify-end">
            <Button variant="secondary" onClick={() => setUnsyncedDialogOpen(false)}>Avbryt</Button>
            <Button variant="secondary" onClick={() => void handleBackup()}>Spara en kopia</Button>
            <Button variant="danger" onClick={() => void handleSignOut(true)}>Logga ut ändå</Button>
          </div>
        </Dialog>
      )}

      {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
    </div>
  )
}
