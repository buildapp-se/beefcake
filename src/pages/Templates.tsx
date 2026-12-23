import { useState, useEffect, useRef } from 'preact/hooks'
import { getAllTemplates, getAllExercises, getAllSessions, createTemplate, updateTemplate, deleteTemplate, getOrCreateExercise } from '../services/dataService'
import { formatDateCompact } from '../lib/date'
import { formatWeight, parseDecimal, restoreIfEmpty } from '../lib/format'
import { icon } from '../icons'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { ExerciseAnimation, useDbId } from '../components/ExerciseAnimation'
import { Link, useLocation } from 'wouter'
import { STARTER_PROGRAMS, type StarterProgram } from '../data/starterPrograms'
import type { Template, Exercise, SetEntry } from '../models'

/** Förhandsvisning ur övningsdatabasen när namnet finns där, annars tom plats så kolumnerna står still */
function ExerciseThumb({ name }: { name: string }) {
  const dbId = useDbId(name)
  return (
    <div class="exdb-thumb-slot">
      {dbId && (
        <Link href={`/ovningar/${dbId}`} class="exdb-thumb-link" aria-label={`Visa ${name} i övningsdatabasen`}>
          <ExerciseAnimation key={dbId} id={dbId} name="" class="exdb-anim-thumb" still />
        </Link>
      )}
    </div>
  )
}

interface FormExercise {
  exerciseId: string
  exerciseName: string
  defaultSetEntry: SetEntry
}

// Osparat i redigeraren, samma mönster som cardio: överlever omladdning och sidbyte, dör med fliken
const DRAFT_KEY = 'beefcake-program-draft'
type ProgramDraft = { editingId: string | null; formName: string; formExercises: FormExercise[] }

function readDraft(): ProgramDraft | null {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null') as ProgramDraft | null } catch { return null }
}

function writeDraft(draft: string | null): void {
  try {
    if (draft) sessionStorage.setItem(DRAFT_KEY, draft)
    else sessionStorage.removeItem(DRAFT_KEY)
  } catch { /* Utan sessionStorage finns inget utkast, redigeraren fungerar som förut */ }
}

// Delete confirmation dialog
function DeleteDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message
}: {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
}) {
  if (!isOpen) return null

  return (
    <Dialog labelledBy="delete-dialog-title" onClose={onClose}>
      <div class="flex justify-between items-center mb">
        <h2 id="delete-dialog-title" class="m-0">{title}</h2>
        <button class="banner-dismiss" onClick={onClose} aria-label="Stäng">
          <svg width="16" height="16" viewBox="0 0 19 19"><use href={icon('x-icon')} /></svg>
        </button>
      </div>
      <p>{message}</p>
      <div class="flex gap mt justify-end">
        <Button variant="secondary" onClick={onClose}>Avbryt</Button>
        <Button variant="danger" onClick={onConfirm}>Radera</Button>
      </div>
    </Dialog>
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

export function Templates() {
  const [templates, setTemplates] = useState<Template[]>([])
  const [allExercises, setAllExercises] = useState<Exercise[]>([])
  const [, navigate] = useLocation()
  const startProgram = (id: string) => navigate(`/log?template=${encodeURIComponent(id)}`)
  const [lastRuns, setLastRuns] = useState<Record<string, string>>({})
  const [draft] = useState(readDraft)
  const [editingId, setEditingId] = useState<string | null>(draft?.editingId ?? null)
  const [formName, setFormName] = useState(draft?.formName ?? '')
  const [formExercises, setFormExercises] = useState<FormExercise[]>(draft?.formExercises ?? [])
  const [showForm, setShowForm] = useState(draft !== null)
  // Formuläret som det öppnades: bara en ändring blir ett utkast, ett oändrat program öppnas inte igen nästa besök
  const openedAs = useRef('')
  useEffect(() => {
    const now = JSON.stringify({ editingId, formName, formExercises } satisfies ProgramDraft)
    writeDraft(showForm && now !== openedAs.current ? now : null)
  }, [showForm, editingId, formName, formExercises])
  const [showStarters, setShowStarters] = useState(false)
  // Redigeraren öppnas överst på sidan: utan skroll gav ett tryck längre ned inget synligt svar på telefon
  useEffect(() => {
    if (showForm) document.getElementById('template-form')?.scrollIntoView({ block: 'start' })
  }, [showForm, editingId])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deleteDialog, setDeleteDialog] = useState<{ id: string; name: string } | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  // Sparningen väntar in synken: ett andra tryck under tiden gav programmet två gånger
  const [saving, setSaving] = useState(false)
  // Vikt som fritext medan man skriver, nyckel radens index. Samma mönster som kg i Logga pass:
  // `<input type="number">` följer webbläsarens/OS-lokal för decimaltecken och godkänner bara
  // komma ELLER punkt, aldrig båda, och ett kontrollerat fält nollar ett nyss skrivet kommatecken.
  const [weightDrafts, setWeightDrafts] = useState<Record<number, string>>({})

  useEffect(() => {
    loadData()
  }, [])

  async function loadData() {
    try {
      setLoading(true)
      setError(null)
      const [ts, es, sessions] = await Promise.all([getAllTemplates(), getAllExercises(), getAllSessions()])
      setTemplates(ts)
      setAllExercises(es)
      // Utkastets program kan vara raderat på en annan enhet: då finns inget att spara till
      if (editingId && !ts.some(t => t.id === editingId)) cancelEdit()
      const latest: Record<string, string> = {}
      for (const session of sessions) {
        const key = session.templateName.trim().toLocaleLowerCase('sv-SE')
        if (!latest[key] || latest[key] < session.date) latest[key] = session.date
      }
      setLastRuns(latest)
    } catch (err) {
      setError('Kunde inte ladda program. Försök igen.')
      console.error('Fel vid laddning av mallar:', err)
    } finally {
      setLoading(false)
    }
  }

  function startEdit(template: Template) {
    setEditingId(template.id)
    setWeightDrafts({})
    setFormName(template.name)
    const exercises: FormExercise[] = template.exercises.map(te => {
      const ex = allExercises.find(e => e.id === te.exerciseId)
      return {
        exerciseId: te.exerciseId,
        exerciseName: ex?.name || '',
        defaultSetEntry: te.defaultSetEntry
      }
    })
    openedAs.current = JSON.stringify({ editingId: template.id, formName: template.name, formExercises: exercises } satisfies ProgramDraft)
    setFormExercises(exercises)
    setShowForm(true)
  }

  function startCreate() {
    setEditingId(null)
    setWeightDrafts({})
    setFormName('')
    const empty: FormExercise[] = [{ exerciseId: '', exerciseName: '', defaultSetEntry: { sets: 3, reps: 10, weight: 0 } }]
    openedAs.current = JSON.stringify({ editingId: null, formName: '', formExercises: empty } satisfies ProgramDraft)
    setFormExercises(empty)
    setShowForm(true)
  }

  function cancelEdit() {
    setEditingId(null)
    setShowForm(false)
  }

  async function handleSave() {
    // En tom övningsrad är ingen övning: sparad gav den en namnlös övning som stoppade synken
    const named = formExercises.filter(fe => fe.exerciseName.trim())
    if (!formName.trim() || named.length === 0) return

    const validExercises = await Promise.all(
      named.map(async (fe, i) => {
        let exerciseId = fe.exerciseId
        // Nytt namn, eller ett utkast vars övning bytt id sedan dess (gästens blir kontots vid inloggning)
        if (!allExercises.some(e => e.id === exerciseId)) {
          const ex = await getOrCreateExercise(fe.exerciseName)
          exerciseId = ex.id
        }
        // Supersetkopplingen sätts i loggvyn och ska överleva en redigering här
        const supersetWith = templates.find(t => t.id === editingId)?.exercises.find(te => te.exerciseId === exerciseId)?.supersetWith
        return {
          exerciseId,
          defaultSetEntry: fe.defaultSetEntry,
          order: i,
          ...(supersetWith ? { supersetWith } : {})
        }
      })
    )

    if (editingId) {
      await updateTemplate(editingId, { name: formName, exercises: validExercises })
    } else {
      await createTemplate(formName, validExercises)
    }
    await loadData()
    cancelEdit()
  }

  // Spara gjorde förut ingenting utan namn eller övning, och ett fel i sparningen syntes inte
  const missingForSave = !formName.trim() ? 'Ge programmet ett namn för att kunna spara.'
    : !formExercises.some(fe => fe.exerciseName.trim()) ? 'Lägg till minst en övning för att kunna spara.'
    : null

  async function trySave() {
    setSaving(true)
    // Före sparningen, som väntar in synken: lämnar du sidan under tiden kom det sparade programmet
    // annars tillbaka som osparat, och Spara gav det två gånger
    writeDraft(null)
    try {
      await handleSave()
    } catch (err) {
      console.error('Kunde inte spara program:', err)
      writeDraft(JSON.stringify({ editingId, formName, formExercises } satisfies ProgramDraft))
      setToastMessage('Kunde inte spara programmet. Försök igen.')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    const template = templates.find(t => t.id === id)
    if (template) {
      setDeleteDialog({ id, name: template.name })
    }
  }

  async function confirmDelete() {
    if (!deleteDialog) return
    setDeleteDialog(null)
    try {
      await deleteTemplate(deleteDialog.id)
      setToastMessage(`Programmet "${deleteDialog.name}" raderat.`)
      await loadData()
    } catch (err) {
      console.error('Kunde inte radera mall:', err)
      setToastMessage('Kunde inte radera programmet. Försök igen.')
    }
  }

  function dismissDeleteDialog() {
    setDeleteDialog(null)
  }

  function updateFormExercise(idx: number, field: keyof FormExercise, value: string | number | SetEntry) {
    const newExercises = [...formExercises]
    newExercises[idx] = { ...newExercises[idx], [field]: value }
    setFormExercises(newExercises)
  }

  function addFormExercise() {
    setFormExercises([...formExercises, { exerciseId: `new-${Date.now()}`, exerciseName: '', defaultSetEntry: { sets: 3, reps: 10, weight: 0 } }])
  }

  function removeFormExercise(idx: number) {
    setFormExercises(formExercises.filter((_, i) => i !== idx))
    setWeightDrafts({}) // indexen skiftar när en rad tas bort, en kvarvarande draft skulle hamna på fel rad
  }

  function handleInputChange(e: Event, idx: number, field: keyof FormExercise, nestedField?: keyof SetEntry) {
    const target = e.target as HTMLInputElement
    // Ett tömt sifferfält sparas inte: annars skrevs 0 in direkt och 7 blev "07". restoreIfEmpty sätter tillbaka värdet.
    if (target.type === 'number' && target.value === '') return
    // Set och reps är hela tal från 1: -2 reps gjorde snapshoten ogiltig, och Workern avvisade varje synk därefter
    const value = target.type === 'number' ? Math.max(1, Math.round(parseFloat(target.value) || 1)) : target.value

    if (nestedField && field === 'defaultSetEntry') {
      updateFormExercise(idx, field, { ...formExercises[idx].defaultSetEntry, [nestedField]: value })
    } else if (field === 'exerciseName') {
      // Nytt namn är en annan övning: behölls id:t sparades programmet med den gamla och namnbytet försvann
      const name = String(value)
      const matched = allExercises.find(e => e.name.trim().toLowerCase() === name.trim().toLowerCase())
      const newExercises = [...formExercises]
      newExercises[idx] = { ...newExercises[idx], exerciseName: name, exerciseId: matched ? matched.id : `new-${Date.now()}` }
      setFormExercises(newExercises)
    } else {
      updateFormExercise(idx, field, value)
    }
  }

  function handleNameChange(e: Event) {
    const target = e.target as HTMLInputElement
    setFormName(target.value)
  }

  function dismissToast() {
    setToastMessage(null)
  }

  // Ett startprogram blir vanliga program i katalogen: samma createTemplate som formuläret,
  // övningarna hämtas eller skapas på namn. Pass som redan finns med samma namn hoppas över.
  async function addStarterProgram(p: StarterProgram) {
    setSaving(true)
    try {
      const existing = new Set(templates.map(t => t.name))
      let added = 0
      for (const t of p.templates) {
        if (existing.has(t.name)) continue
        const exercises = []
        for (const e of t.exercises) {
          const ex = await getOrCreateExercise(e.name)
          exercises.push({ exerciseId: ex.id, defaultSetEntry: { sets: e.sets, reps: e.reps, weight: 0 } })
        }
        await createTemplate(t.name, exercises)
        added++
      }
      await loadData()
      setToastMessage(added === 0 ? `${p.name}: passen finns redan.` : `${added} pass tillagda från ${p.name}.`)
    } catch (err) {
      console.error('Kunde inte lägga till startprogram:', err)
      setToastMessage('Kunde inte lägga till programmet. Försök igen.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    // Egen nyckel: Preact återanvänder annars skelettets noder för innehållet och flyttar dem, vilket räknas som layoutskift
    return (
      <div key="skeleton">
        <div class="flex justify-between items-center mb">
          <h1 class="page-title m-0">Program</h1>
          <Button disabled>+ Nytt program</Button>
        </div>
        <Card class="skeleton skeleton-card"></Card>
        {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
      </div>
    )
  }

  if (error) {
    return (
      <EmptyState
        title="Fel vid laddning"
        message={error}
        action={<Button onClick={loadData}>Försök igen</Button>}
      />
    )
  }

  return (
    <div>
      <div class="flex justify-between items-center mb">
        <h1 class="page-title m-0">Program</h1>
        <Button onClick={startCreate}>+ Nytt program</Button>
      </div>

      {showForm && (
        <Card id="template-form">
          <h3 class="mb">{editingId ? 'Redigera program' : 'Nytt program'}</h3>

          <Field label="Programnamn" class="mb">
            <input type="text" value={formName} onChange={handleNameChange} placeholder="T.ex. Bröst, axlar & biceps" />
          </Field>

          <h4 class="mb-sm">Övningar</h4>
          {/* Ett id per dokument: datalisten renderas en gång, inte per rad */}
          <datalist id="template-exercise-suggestions">
            {allExercises.map(e => <option key={e.id} value={e.name} />)}
          </datalist>
          {formExercises.map((fe, idx) => {
            return (
            <div key={idx} class="template-exercise-row mb">
              <ExerciseThumb name={fe.exerciseName} />
              <Field label="Övning" class="m-0 template-exercise-name">
                <input
                  type="text"
                  value={fe.exerciseName}
                  onChange={e => handleInputChange(e, idx, 'exerciseName')}
                  placeholder="Skriv övningsnamn…"
                  list="template-exercise-suggestions"
                />
              </Field>
              <Field label="Set" class="m-0">
                <input type="number" min="1" max="20" value={fe.defaultSetEntry.sets} onChange={e => handleInputChange(e, idx, 'defaultSetEntry', 'sets')} onBlur={restoreIfEmpty(fe.defaultSetEntry.sets)} />
              </Field>
              <Field label="Reps" class="m-0">
                <input type="number" min="1" max="50" value={fe.defaultSetEntry.reps} onChange={e => handleInputChange(e, idx, 'defaultSetEntry', 'reps')} onBlur={restoreIfEmpty(fe.defaultSetEntry.reps)} />
              </Field>
              <Field label="Vikt (kg)" class="m-0">
                <input
                  type="text"
                  inputMode="decimal"
                  value={weightDrafts[idx] ?? formatWeight(fe.defaultSetEntry.weight)}
                  onInput={e => {
                    const text = (e.target as HTMLInputElement).value
                    setWeightDrafts(prev => ({ ...prev, [idx]: text }))
                    const parsed = parseDecimal(text)
                    updateFormExercise(idx, 'defaultSetEntry', { ...fe.defaultSetEntry, weight: parsed !== null ? Math.max(0, Math.min(500, parsed)) : 0 })
                  }}
                  onBlur={() => setWeightDrafts(prev => {
                    if (!(idx in prev)) return prev
                    const next = { ...prev }
                    delete next[idx]
                    return next
                  })}
                />
              </Field>
              <div class="m-0">
                <button
                  type="button"
                  class="btn-remove"
                  onClick={() => removeFormExercise(idx)}
                  aria-label={`Ta bort övning ${idx + 1}`}
                >
                  <svg width="20" height="20" viewBox="0 0 19 19">
                    <use href={icon('trash-icon')} />
                  </svg>
                </button>
              </div>
            </div>
            )
          })}

          <Button variant="secondary" class="mb" onClick={addFormExercise}>+ Lägg till övning</Button>

          <div class="flex gap">
            <Button onClick={trySave} disabled={missingForSave !== null || saving}>{saving ? 'Sparar…' : 'Spara'}</Button>
            <Button variant="secondary" onClick={cancelEdit}>Avbryt</Button>
          </div>
          {missingForSave && <p class="text-xs text-muted mt-1 m-0">{missingForSave}</p>}
          {editingId && <button type="button" class="template-delete-link" onClick={() => handleDelete(editingId)}>Radera program</button>}
        </Card>
      )}

      <Card padding="none">
        {templates.length === 0 ? (
          <EmptyState
            title="Inga program ännu"
            message="Skapa ditt första program för att komma igång."
            action={<Button onClick={startCreate}>+ Nytt program</Button>}
          />
        ) : (
          <>
          {/* Telefon: ett kort per program. Tabellen krävde sidled-scroll och bröt namnen på tre rader. */}
          <div class="history-list-cards" style="padding: var(--space-4)">
            {templates.map(t => (
              <div key={t.id} class="history-card template-card">
                <div class="history-card-header">
                  <span class="history-card-date">{t.name}</span>
                </div>
                <div class="history-card-body">
                  <span>{t.exercises.length} {t.exercises.length === 1 ? 'övning' : 'övningar'}</span>
                  <span class="tabular-nums">{lastRuns[t.name.trim().toLocaleLowerCase('sv-SE')] ? `Senast kört ${formatDateCompact(lastRuns[t.name.trim().toLocaleLowerCase('sv-SE')])}` : 'Inte kört än'}</span>
                </div>
                {/* Programsidan startar passet också, inte bara redigerar: Nästa pass på Hem visar bara tre */}
                <div class="template-card-actions">
                  <Button size="sm" onClick={() => startProgram(t.id)} ariaLabel={`Starta ${t.name}`}>Starta</Button>
                  <Button size="sm" variant="secondary" onClick={() => startEdit(t)} ariaLabel={`Redigera ${t.name}`}>Redigera</Button>
                </div>
              </div>
            ))}
          </div>
          <div class="history-list-table table-wrap table-rows" style="padding: var(--space-6) var(--space-6) var(--space-6) var(--space-6)">
            <table>
              <thead>
                <tr>
                  <th>Namn</th>
                  <th>Övningar</th>
                  <th>Senast kört</th>
                  <th><span class="visually-hidden">Åtgärder</span></th>
                </tr>
              </thead>
              <tbody>
                {templates.map(t => (
                  <tr
                    key={t.id}
                    class="template-row-clickable"
                    onClick={() => startEdit(t)}
                  >
                    <td><strong>{t.name}</strong></td>
                    <td>{t.exercises.length} {t.exercises.length === 1 ? 'övning' : 'övningar'}</td>
                    <td>{lastRuns[t.name.trim().toLocaleLowerCase('sv-SE')] ? formatDateCompact(lastRuns[t.name.trim().toLocaleLowerCase('sv-SE')]) : 'Inte kört än'}</td>
                    <td class="text-right"><div class="flex gap-sm justify-end">
                      <Button size="sm" onClick={e => { e.stopPropagation(); startProgram(t.id) }} ariaLabel={`Starta ${t.name}`}>Starta</Button>
                      <Button size="sm" variant="secondary" onClick={e => { e.stopPropagation(); startEdit(t) }} ariaLabel={`Redigera ${t.name}`}>Redigera</Button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {/* Startprogram: etablerade upplägg med källa, blir vanliga program med ett tryck */}
      <Card title="Startprogram" class="mt">
        <p class="text-sm text-muted m-0 mb">Appen föreslår inte vikter, du lägger på själv. Vikten är 0 tills du sätter den, sedan visas förra passets vikt.</p>
        {/* Med egna program är listan uppslag, inte startpunkt: den tog 3 500 px på telefon */}
        {templates.length > 0 && <Button variant="secondary" class="mb" onClick={() => setShowStarters(v => !v)}>
          {showStarters ? 'Dölj startprogram' : `Visa ${STARTER_PROGRAMS.length} startprogram`}
        </Button>}
        {(templates.length === 0 || showStarters) && <>
        <div class="starter-list" role="list" aria-label="Startprogram">
          {STARTER_PROGRAMS.map(p => (
            <div key={p.id} class="starter-item" role="listitem">
              <div class="starter-text">
                <h3 class="m-0">{p.name}</h3>
                <p class="text-sm m-0 mt-1">{p.description}</p>
                <details class="starter-progression"><summary>Så ökar du över tid</summary><p class="text-sm text-muted m-0 mt-1">{p.progression}</p></details>
                <p class="text-xs text-muted m-0 mt-1">
                  {p.author} · <a href={p.source.url} target="_blank" rel="noopener noreferrer" class="exercise-link">{p.source.label}</a>
                  {' · '}{p.templates.map(t => t.name).join(', ')}
                </p>
              </div>
              <Button variant="secondary" disabled={saving} onClick={() => addStarterProgram(p)}>Lägg till ({p.templates.length} pass)</Button>
            </div>
          ))}
        </div>
        </>}
      </Card>

      {/* Delete dialog */}
      <DeleteDialog
        isOpen={deleteDialog !== null}
        onClose={dismissDeleteDialog}
        onConfirm={confirmDelete}
        title="Radera program"
        message={`Är du säker på att du vill radera programmet "${deleteDialog?.name}"? Det går inte att ångra.`}
      />

      {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
    </div>
  )
}
