import { useState, useEffect, useRef } from 'preact/hooks'
import { useLocation } from 'wouter'
import { createSession, getAllExercises, getAllSessions, getAllTemplates, getExerciseTrainingCounts, getLastPerformanceForExercise, getOrCreateExercise, getResumableWorkout } from '../services/dataService'
import { quickSet, quickSets, quickSummary, savedSet } from '../lib/dayPlan'
import { formatSets } from '../lib/format'
import { findHandover, type Handover } from '../lib/handover'
import { inCurrentPrograms, nextPrograms } from '../lib/nextPrograms'
import { isISODate, mondayISO, todayISO } from '../lib/date'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Field } from '../components/Field'
import { QuickRows, readRow, rowsProblem, toRow, type QuickRow } from '../components/QuickRows'
import { ExercisePicker } from '../components/ExercisePicker'
import { announceGuestSave, useIsGuest } from '../components/LoginGate'
import { useNewDay } from '../components/useNewDay'
import type { ActiveWorkout, Exercise, Session, Template } from '../models'

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** `#pass=` i adressen, från "Skicka till" i träningspartnerns telefon. En trasig länk ger det vanliga formuläret. */
function readLink(): { handover: Handover | null; broken: boolean } {
  try {
    return { handover: findHandover(window.location.hash), broken: false }
  } catch (err) {
    console.warn('Oläsbar passlänk:', err)
    return { handover: null, broken: true }
  }
}

/** Ett pass i efterhand: en rad per övning, ifylld från förra gången eller ur en passlänk. `?date=` förväljer datum. */
export function QuickLog() {
  const [, navigate] = useLocation()
  const guest = useIsGuest()
  const [templates, setTemplates] = useState<Template[]>([])
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [programId, setProgramId] = useState('')
  const [{ handover, broken }] = useState(readLink)
  const [sessions, setSessions] = useState<Session[]>([])
  const [date, setDate] = useState(() => handover?.date || new URLSearchParams(window.location.search).get('date') || todayISO())
  useNewDay((from, to) => { if (!handover) setDate(d => d === from ? to : d) })
  const [rows, setRows] = useState<QuickRow[]>([])
  const [ongoing, setOngoing] = useState<ActiveWorkout | undefined>()
  const [picking, setPicking] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Ett snabbare programbyte får inte skrivas över av det förra svaret
  const requestRef = useRef('')

  useEffect(() => {
    void (async () => {
      const [programs, all, sessions, counts, active] = await Promise.all([getAllTemplates(), getAllExercises(), getAllSessions(), getExerciseTrainingCounts(mondayISO(13)), getResumableWorkout()])
      setOngoing(active)
      setTemplates(programs)
      setSessions(sessions)
      setExercises([...all].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'sv')))
      if (handover) {
        setProgramId(programs.find(p => sameName(p.name, handover.program))?.id ?? '')
        setRows(handover.exercises.map(({ name, sets }) => {
          const known = all.find(e => sameName(e.name, name))
          const lifted = sets.map(s => ({ ...s, sets: 1 }))
          const mixed = lifted.some(s => s.weight !== lifted[0].weight || s.reps !== lifted[0].reps)
          return { ...toRow(known?.name ?? name, quickSummary(lifted), known?.id), lifted, ...(mixed ? { detail: `Seten: ${formatSets(lifted)}` } : {}) }
        }))
        setLoading(false)
        return
      }
      if (broken) { setLoading(false); return }
      const next = nextPrograms(inCurrentPrograms(sessions.filter(s => !s.cardio && s.templateId !== 'custom'), programs))[0]
      await chooseProgram(programs.find(p => p.name === next?.name), all)
      setLoading(false)
    })().catch(err => {
      console.error('Kunde inte ladda snabbloggningen:', err)
      setError('Kunde inte ladda programmen. Ladda om sidan.')
    })
  }, [])

  // En ny länk i samma flik byter bara fragmentet, och då laddar webbläsaren inte om sidan
  useEffect(() => {
    const reload = () => { if (window.location.hash) window.location.reload() }
    window.addEventListener('hashchange', reload)
    return () => window.removeEventListener('hashchange', reload)
  }, [])

  async function chooseProgram(program: Template | undefined, all: Exercise[]) {
    const id = program?.id ?? ''
    requestRef.current = id
    setProgramId(id)
    const filled = await Promise.all((program?.exercises ?? []).map(async te => {
      const exercise = all.find(e => e.id === te.exerciseId)
      const last = await getLastPerformanceForExercise(te.exerciseId, program?.name)
      return exercise ? [toRow(exercise.name, quickSet(last, te.defaultSetEntry, exercise.kind === 'bodyweight'), exercise.id)] : []
    }))
    if (requestRef.current === id) setRows(filled.flat())
  }

  async function addExercise(name: string) {
    setPicking(false)
    const exercise = exercises.find(e => e.name === name)
    const last = exercise ? await getLastPerformanceForExercise(exercise.id) : null
    setRows(prev => [...prev, toRow(name, quickSet(last, undefined, exercise?.kind === 'bodyweight'), exercise?.id)])
  }

  const done = rows.filter(r => r.done)
  const problem = !isISODate(date) ? 'Välj ett datum för att kunna spara passet.' : rowsProblem(rows)

  const programName = templates.find(t => t.id === programId)?.name ?? 'Fritt pass'
  const already = handover && sessions.some(s => s.date === date && sameName(s.templateName, programName))

  async function handleSave(e: Event) {
    e.preventDefault()
    if (problem || done.length === 0 || saving) return
    setSaving(true)
    setError(null)
    try {
      const performed = []
      for (const row of done) {
        const set = readRow(row)
        if (!set) throw new Error(`Oläsbar rad: ${row.name}`)
        performed.push({
          exerciseId: row.exerciseId ?? (await getOrCreateExercise(row.name)).id,
          exerciseName: row.name,
          // Ett set per rad, som loggvyn sparar
          setEntries: row.lifted ? quickSets(row.lifted, set).map(savedSet) : Array.from({ length: set.sets }, () => savedSet({ ...set, sets: 1 }))
        })
      }
      const session = await createSession(date, programId || 'custom', programName, performed, undefined, undefined, true)
      if (guest) announceGuestSave()
      // Tillbaka eller en omladdning får inte bjuda på samma pass igen
      if (window.location.hash) history.replaceState(history.state, '', window.location.pathname)
      navigate(`/history/${session.id}`)
    } catch (err) {
      console.error('Kunde inte snabblogga passet:', err)
      setError('Kunde inte spara passet. Försök igen.')
      setSaving(false)
    }
  }

  return (
    <div>
      <h1 class="page-title">{handover ? 'Pass att spara' : 'Snabblogga pass'}</h1>
      {broken && <Card class="mb"><p class="m-0" role="alert">Länken går inte att läsa. Be om en ny.</p></Card>}
      {ongoing && (
        <Card class="mb">
          <p class="m-0 mb-sm">Du har ett pågående pass: <strong>{ongoing.templateName}</strong>. Raderna nedanför blir ett annat pass.</p>
          <Button href="/log?snabb=1">Snabblogga det pågående</Button>
        </Card>
      )}
      <Card>
        <form class="quick-log" onSubmit={handleSave}>
          {handover
            ? <p class="m-0 mb">Granska och spara. Inget är sparat ännu.{guest && ' Logga in efteråt, så hamnar passet i ditt konto.'}</p>
            : <p class="text-sm text-muted m-0 mb">Ifyllt från förra gången. Bocka ur det du inte körde och ändra det som skiljer.</p>}
          <div class="grid grid-2 gap-sm mb">
            <Field label="Program" class="m-0">
              {/* Passet ur en länk är redan lyft: ett annat program byter bara rubriken, inte raderna */}
              <select value={programId} disabled={loading} onChange={e => handover ? setProgramId(e.currentTarget.value) : void chooseProgram(templates.find(t => t.id === e.currentTarget.value), exercises)}>
                <option value="">Fritt pass</option>
                {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="Datum" class="m-0">
              <input type="date" value={date} max={todayISO()} onInput={e => setDate(e.currentTarget.value)} />
            </Field>
          </div>
          <QuickRows rows={rows} onChange={setRows} />
          <Button variant="secondary" class="mt mb" disabled={loading} onClick={() => setPicking(true)}>+ Lägg till övning</Button>
          {problem && <p class="text-xs text-danger m-0 mb" role="alert">{problem}</p>}
          {already && <p class="text-sm m-0 mb" role="status">Du har redan ett pass den dagen med samma program.</p>}
          {error && <p class="field-error" role="alert">{error}</p>}
          <div class="flex gap-sm justify-end">
            {/* En länk öppnas ofta i en ny flik, där det inte finns något att gå tillbaka till */}
            <Button variant="secondary" onClick={() => handover || broken ? navigate('/', { replace: true }) : history.back()}>Avbryt</Button>
            <Button type="submit" disabled={loading || saving || problem !== null || done.length === 0}>{saving ? 'Sparar…' : 'Spara pass'}</Button>
          </div>
        </form>
      </Card>
      {picking && <ExercisePicker title="Lägg till övning" exercises={exercises.filter(e => !rows.some(r => r.exerciseId === e.id))} onPick={name => void addExercise(name)} onClose={() => setPicking(false)} />}
    </div>
  )
}
