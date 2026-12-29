import { useState, useEffect, useRef } from 'preact/hooks'
import { useLocation } from 'wouter'
import { createSession, getAllExercises, getAllSessions, getAllTemplates, getExerciseTrainingCounts, getLastPerformanceForExercise, getOrCreateExercise } from '../services/dataService'
import { quickSet, savedSet } from '../lib/dayPlan'
import { inCurrentPrograms, nextPrograms } from '../lib/nextPrograms'
import { formatWeight, parseDecimal } from '../lib/format'
import { isISODate, mondayISO, todayISO } from '../lib/date'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Field } from '../components/Field'
import { ExercisePicker } from '../components/ExercisePicker'
import { announceGuestSave, useIsGuest } from '../components/LoginGate'
import { useNewDay } from '../components/useNewDay'
import type { Exercise, SetEntry, Template } from '../models'

interface QuickRow { exerciseId?: string; name: string; done: boolean; sets: string; reps: string; weight: string }

const toRow = (name: string, set: SetEntry, exerciseId?: string): QuickRow =>
  ({ exerciseId, name, done: true, sets: String(set.sets), reps: String(set.reps), weight: formatWeight(set.weight) })

const wholeNumber = (text: string, max: number): number | null => /^\d+$/.test(text.trim()) && +text >= 1 && +text <= max ? +text : null

/** Radens set, eller null när något av talen inte går att läsa. Tom vikt är bara kroppen. */
function readRow(row: QuickRow): SetEntry | null {
  const sets = wholeNumber(row.sets, 20)
  const reps = wholeNumber(row.reps, 999)
  const weight = row.weight.trim() === '' ? 0 : parseDecimal(row.weight)
  return sets === null || reps === null || weight === null || weight < 0 || weight > 500 ? null : { sets, reps, weight }
}

/** Ett pass i efterhand: en rad per övning, ifylld från förra gången. `?date=` förväljer datum. */
export function QuickLog() {
  const [, navigate] = useLocation()
  const guest = useIsGuest()
  const [templates, setTemplates] = useState<Template[]>([])
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [programId, setProgramId] = useState('')
  const [date, setDate] = useState(() => new URLSearchParams(window.location.search).get('date') || todayISO())
  useNewDay((from, to) => setDate(d => d === from ? to : d))
  const [rows, setRows] = useState<QuickRow[]>([])
  const [picking, setPicking] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Ett snabbare programbyte får inte skrivas över av det förra svaret
  const requestRef = useRef('')

  useEffect(() => {
    void (async () => {
      const [programs, all, sessions, counts] = await Promise.all([getAllTemplates(), getAllExercises(), getAllSessions(), getExerciseTrainingCounts(mondayISO(13))])
      setTemplates(programs)
      setExercises([...all].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'sv')))
      const next = nextPrograms(inCurrentPrograms(sessions.filter(s => !s.cardio && s.templateId !== 'custom'), programs))[0]
      await chooseProgram(programs.find(p => p.name === next?.name), all)
      setLoading(false)
    })().catch(err => {
      console.error('Kunde inte ladda snabbloggningen:', err)
      setError('Kunde inte ladda programmen. Ladda om sidan.')
    })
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

  const update = (idx: number, patch: Partial<QuickRow>) => setRows(prev => prev.map((r, i) => i === idx ? { ...r, ...patch } : r))

  const done = rows.filter(r => r.done)
  const unreadable = done.find(r => readRow(r) === null)
  const problem = !isISODate(date) ? 'Välj ett datum för att kunna spara passet.'
    : unreadable ? `Kontrollera talen för ${unreadable.name}: 1 till 20 set, minst 1 rep, högst 500 kg.`
    : null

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
          setEntries: Array.from({ length: set.sets }, () => savedSet({ ...set, sets: 1 }))
        })
      }
      const program = templates.find(t => t.id === programId)
      const session = await createSession(date, program?.id ?? 'custom', program?.name ?? 'Fritt pass', performed, undefined, undefined, true)
      if (guest) announceGuestSave()
      navigate(`/history/${session.id}`)
    } catch (err) {
      console.error('Kunde inte snabblogga passet:', err)
      setError('Kunde inte spara passet. Försök igen.')
      setSaving(false)
    }
  }

  return (
    <div>
      <h1 class="page-title">Snabblogga pass</h1>
      <Card>
        <form class="quick-log" onSubmit={handleSave}>
          <p class="text-sm text-muted m-0 mb">Ifyllt från förra gången. Bocka ur det du inte körde och ändra det som skiljer.</p>
          <div class="grid grid-2 gap-sm mb">
            <Field label="Program" class="m-0">
              <select value={programId} disabled={loading} onChange={e => void chooseProgram(templates.find(t => t.id === e.currentTarget.value), exercises)}>
                <option value="">Fritt pass</option>
                {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="Datum" class="m-0">
              <input type="date" value={date} max={todayISO()} onInput={e => setDate(e.currentTarget.value)} />
            </Field>
          </div>
          {rows.length > 0 && <div class="quick-row quick-head" aria-hidden="true"><span>Övning</span><span>Set</span><span>Reps</span><span>Kg</span></div>}
          {rows.map((row, idx) => (
            <div class="quick-row" key={idx} role="group" aria-label={row.name}>
              <label><input type="checkbox" checked={row.done} onChange={e => update(idx, { done: e.currentTarget.checked })} />{row.name}</label>
              <input type="text" inputMode="numeric" aria-label={`Set, ${row.name}`} value={row.sets} disabled={!row.done} onFocus={e => e.currentTarget.select()} onInput={e => update(idx, { sets: e.currentTarget.value })} />
              <input type="text" inputMode="numeric" aria-label={`Reps, ${row.name}`} value={row.reps} disabled={!row.done} onFocus={e => e.currentTarget.select()} onInput={e => update(idx, { reps: e.currentTarget.value })} />
              <input type="text" inputMode="decimal" aria-label={`Kg, ${row.name}`} value={row.weight} disabled={!row.done} onFocus={e => e.currentTarget.select()} onInput={e => update(idx, { weight: e.currentTarget.value })} />
            </div>
          ))}
          <Button variant="secondary" class="mt mb" disabled={loading} onClick={() => setPicking(true)}>+ Lägg till övning</Button>
          {problem && <p class="text-xs text-danger m-0 mb" role="alert">{problem}</p>}
          {error && <p class="field-error" role="alert">{error}</p>}
          <div class="flex gap-sm justify-end">
            <Button variant="secondary" onClick={() => history.back()}>Avbryt</Button>
            <Button type="submit" disabled={loading || saving || problem !== null || done.length === 0}>{saving ? 'Sparar…' : 'Spara pass'}</Button>
          </div>
        </form>
      </Card>
      {picking && <ExercisePicker title="Lägg till övning" exercises={exercises.filter(e => !rows.some(r => r.exerciseId === e.id))} onPick={name => void addExercise(name)} onClose={() => setPicking(false)} />}
    </div>
  )
}
