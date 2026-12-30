import { Fragment } from 'preact'
import { useState, useEffect } from 'preact/hooks'
import { Link, useLocation } from 'wouter'
import { getAllExercises, getAllSessions, getAllTemplates, getActiveWorkout, clearActiveWorkout, getAllExerciseHistory, getPRs, getPerSideIds } from '../services/dataService'
import { formatDateWithWeekday, formatDateCompact, daysBetween, daysAgoText, todayISO, mondayISO } from '../lib/date'
import { muscleMap, type MuscleStatus } from '../lib/muscleMap'
import { exercisesVolume, type PerSideIds } from '../lib/volume'
import { inCurrentPrograms, nextPrograms, type NextProgram } from '../lib/nextPrograms'
import { comebackLoad, loadPercent } from '../lib/dayPlan'
import { stopRestTimer } from '../services/timerService'
import { cardioSummary } from '../lib/cardio'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { MuscleMap } from '../components/MuscleMap'
import { GoalCard } from '../components/GoalCard'
import { groupByExercise } from '../lib/goals'
import { useIsGuest } from '../components/LoginGate'
import { isCloudSyncConfigured } from '../services/cloudSyncService'
import { beefcakeStatusText, streakFromSessions } from '../lib/streak'
import { HOME_MIN_SESSIONS, recapYearForHome, seenRecapYear, sessionsInYear, yearTotals, type Totals } from '../lib/yearRecap'
import type { Session, ActiveWorkout, Exercise, ExerciseHistory } from '../models'

export function Home() {
  const guest = useIsGuest()
  const [, navigate] = useLocation()
  const [recentSessions, setRecentSessions] = useState<Session[]>([])
  const [perSide, setPerSide] = useState<PerSideIds>(new Set())
  const [greeting, setGreeting] = useState('')
  // De tre senast körda programmen, det som väntat längst först: det är nästa pass
  const [upcoming, setNextPrograms] = useState<NextProgram[]>([])
  const [totalSessions, setTotalSessions] = useState(0)
  const [activeWorkout, setActiveWorkout] = useState<ActiveWorkout | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  // Veckan från måndag: pass, volym och nya PR (maxvikt eller maxvolym daterade i veckan)
  const [week, setWeek] = useState<{ sessions: number; volume: number; newPRs: number }>({ sessions: 0, volume: 0, newPRs: 0 })
  const [muscles, setMuscles] = useState<MuscleStatus[]>([])
  // Målen: övningarna bär dem, historiken säger hur långt det är kvar
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [history, setHistory] = useState<ReadonlyMap<string, ExerciseHistory[]>>(new Map())
  // Raden till Ditt träningsår kring nyår, tills genomgången öppnats på enheten
  const [recap, setRecap] = useState<(Totals & { year: number }) | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadData()
  }, [])

  async function loadData() {
    try {
      setLoading(true)
      setError(null)
      const monday = mondayISO()
      const [sessions, active, prs, exercises, perSideNow, programs, allHistory] = await Promise.all([
        getAllSessions(),
        getActiveWorkout(),
        getPRs(),
        getAllExercises(),
        getPerSideIds(),
        getAllTemplates(),
        getAllExerciseHistory()
      ])
      const weekSessions = sessions.filter(s => s.date >= monday)
      setWeek({
        sessions: weekSessions.length,
        volume: weekSessions.reduce((sum, s) => sum + exercisesVolume(s.exercises, perSideNow), 0),
        newPRs: prs.reduce((n, pr) => n + (pr.maxWeightDate >= monday ? 1 : 0) + (pr.maxVolumeDate >= monday ? 1 : 0), 0)
      })
      setExercises(exercises)
      setHistory(groupByExercise(allHistory))
      setMuscles(muscleMap(sessions, exercises, todayISO()))
      setPerSide(perSideNow)
      setRecentSessions(sessions.slice(0, 5))
      setGreeting(sessions.length === 0
        ? 'Välkommen till Beefcake\nLogga ditt första pass och se hur du utvecklas.'
        : beefcakeStatusText(streakFromSessions(sessions, todayISO()), todayISO()))
      setTotalSessions(sessions.length)
      const recapYear = recapYearForHome(todayISO())
      const yearSessions = recapYear === null || recapYear === seenRecapYear() ? [] : sessionsInYear(sessions, recapYear, todayISO())
      setRecap(recapYear !== null && yearSessions.length >= HOME_MIN_SESSIONS ? { year: recapYear, ...yearTotals(yearSessions, perSideNow) } : null)
      if (active && active.exercises.length > 0) {
        setActiveWorkout(active)
      } else {
        setActiveWorkout(null)
      }
      if (sessions.length > 0) {
        setNextPrograms(nextPrograms(inCurrentPrograms(sessions.filter(s => !s.cardio && s.templateId !== 'custom'), programs)))
      }
    } catch (err) {
      setError('Kunde inte ladda data. Försök igen.')
      console.error('Fel vid laddning:', err)
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    // Egen nyckel: Preact återanvänder annars skelettets noder för innehållet och flyttar dem, vilket räknas som layoutskift
    return (
      <div key="skeleton">
        <Card class="skeleton skeleton-card mb"></Card>
        <div class="grid grid-3 mb">
          <Card class="skeleton skeleton-card"></Card>
          <Card class="skeleton skeleton-card"></Card>
          <Card class="skeleton skeleton-card"></Card>
        </div>
        <Card class="skeleton skeleton-card"></Card>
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
      {(guest || !isCloudSyncConfigured()) && <div class="home-greeting">
        <h1>{greeting.split('\n')[0]}</h1>
        <p>{greeting.split('\n').slice(1).join(' ')}</p>
      </div>}
      {activeWorkout && (
        <Card class="mb active-workout-card">
          <div class="flex justify-between items-center flex-wrap gap-sm">
            <div>
              <span class="active-workout-label">Pågående pass</span>
              <h3 class="m-0">{activeWorkout.templateName}</h3>
              <p class="text-xs text-muted m-0 mt-1">
                {activeWorkout.exercises.length} {activeWorkout.exercises.length === 1 ? 'övning påbörjad' : 'övningar påbörjade'} · Startat {formatDateCompact(activeWorkout.date)}
              </p>
            </div>
            <div class="flex gap-sm">
              <Button variant="secondary" size="lg" class="text-danger" onClick={() => setCancelOpen(true)}>Avbryt</Button>
              <Button
                variant="primary"
                size="lg"
                onClick={() => navigate('/log')}
              >
                Fortsätt passet
              </Button>
            </div>
          </div>
        </Card>
      )}
      {cancelOpen && (
        <Dialog labelledBy="cancel-dialog-title" onClose={() => setCancelOpen(false)}>
          <h2 id="cancel-dialog-title" class="m-0 mb-sm">Avbryt träningspass?</h2>
          <p>Om du avbryter rensas ditt påbörjade pass och ändringarna försvinner.</p>
          <div class="flex gap mt justify-end">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>Fortsätt träna</Button>
            <Button variant="danger" onClick={async () => { await clearActiveWorkout(); stopRestTimer(); setCancelOpen(false); setActiveWorkout(null) }}>Avbryt pass</Button>
          </div>
        </Dialog>
      )}

      {recap && !activeWorkout && (
        <Link href="/aret" class="recap-home-row">
          <span><strong>Ditt träningsår {recap.year}</strong><small>{recap.workouts} pass{recap.volume > 0 && ` · ${recap.volume.toLocaleString('sv-SE', { maximumFractionDigits: 0 })} kg`}</small></span>
          <span aria-hidden="true">›</span>
        </Link>
      )}

      {/* Utan mallar har kortet inget innehåll: tomma kortet ersätts av CTA:n i "Senaste pass". */}
      {upcoming.length > 0 && (
      <Card class="next-programs-card">
        <h2 class="m-0 mb-sm">Nästa pass</h2>
        {upcoming.map((p, i) => {
          const gap = daysBetween(p.date, todayISO())
          const lighter = i === 0 ? comebackLoad(gap) : null
          return <Fragment key={p.name}>
          <button type="button" class={`next-program-row${i === 0 ? ' next-program-first' : ''}`} onClick={() => navigate(`/log?template=${encodeURIComponent(p.name)}`)}>
            <span><strong>{p.name}</strong><small>{i === 0 && <span class="next-program-tag">På tur</span>}{i === 0 && ' '}{daysAgoText(gap)}</small></span>
            <span aria-hidden="true">›</span>
          </button>
          {lighter !== null && <Button variant="secondary" class="btn-block next-program-lighter" onClick={() => navigate(`/log?template=${encodeURIComponent(p.name)}&load=${lighter}`)}>Starta {loadPercent(lighter)} % lättare</Button>}
          </Fragment>
        })}
        {/* Alla sätt att börja ett pass på ett ställe; Senaste pass är historik */}
        <div class="next-program-more">
          <Button href="/templates" variant="secondary" size="sm">Alla program</Button>
          <Button href="/log" variant="secondary" size="sm">Fritt pass</Button>
          <Button href="/snabb" variant="secondary" size="sm">Snabblogga</Button>
          <Button href="/cardio" variant="secondary" size="sm">Cardio</Button>
        </div>
      </Card>
      )}

      {guest && recentSessions.length === 0 && (
        <Card class="demo-card">
          <p class="m-0 mb-sm">Så här visas ett sparat pass. Dina egna pass som gäst sparas på den här enheten.</p>
          <div class="session-summary-row"><span><strong>Exempel: Helkropp</strong><small>3 övningar · 8 set</small></span><strong>1 840 kg</strong></div>
          <Button href="/templates" variant="secondary" size="sm">Välj ett program</Button>
        </Card>
      )}

      <GoalCard exercises={exercises} history={history} onSaved={saved => setExercises(list => list.map(e => e.id === saved.id ? saved : e))} />

      <section class="home-week-summary" aria-label="Denna vecka">
        <span>Denna vecka</span>
        <strong>{week.sessions} pass · {totalSessions} totalt</strong>
        {week.sessions > 0 && <p>{week.volume.toLocaleString('sv-SE')} kg · {week.newPRs === 1 ? '1 nytt PR' : `${week.newPRs} nya PR`}</p>}
      </section>

      {muscles.length > 0 && <MuscleMap groups={muscles} />}

      <Card padding="none">
        <div class="flex flex-wrap justify-between items-center gap-sm mb-sm home-recent-header">
          <h2 class="m-0">Senaste pass</h2>
          {upcoming.length === 0 && <div class="flex flex-wrap gap-sm">
            <Button href="/cardio" variant="secondary" size="sm">Cardio</Button>
            <Button href="/log" variant="secondary" size="sm">Logga nytt</Button>
          </div>}
        </div>

        {recentSessions.length === 0 ? (
          <EmptyState
            title="Inga pass loggade ännu"
            message="Börja med att skapa ett program och logga ditt första pass."
            action={<Button href="/templates">Skapa program</Button>}
          />
        ) : (
          <>
          <div class="home-session-list">
            {recentSessions.map(session => (
              <button type="button" class="session-summary-row" key={session.id} onClick={() => navigate(`/history/${session.id}`)}>
                <span><strong>{session.templateName}</strong><small>{formatDateCompact(session.date)} · {session.cardio ? 'Cardio' : `${session.exercises.length} ${session.exercises.length === 1 ? 'övning' : 'övningar'}`}</small></span>
                <strong>{session.cardio ? cardioSummary(session.cardio) : `${exercisesVolume(session.exercises, perSide).toLocaleString('sv-SE')} kg`}</strong>
              </button>
            ))}
          </div>
          <div class="table-wrap table-rows home-session-table" style="padding: 0 var(--space-6) var(--space-6) var(--space-6)">
            <table>
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Pass</th>
                  <th>Övningar</th>
                  <th>Total volym</th>
                </tr>
              </thead>
              <tbody>
                {recentSessions.map((session) => {
                  const sessionVolume = exercisesVolume(session.exercises, perSide)
                  return (
                    <tr
                      key={session.id}
                      onClick={(e: MouseEvent) => { if (!(e.target as Element).closest('a')) navigate(`/history/${session.id}`) }}
                    >
                      <td><Link href={`/history/${session.id}`} class="exercise-link">{formatDateWithWeekday(session.date)}</Link></td>
                      <td><span class={`badge ${session.cardio ? 'badge-cardio' : 'badge-primary'}`}>{session.templateName}</span></td>
                      <td>{session.cardio ? 'Cardio' : session.exercises.length}</td>
                      <td class="volume-hero">{session.cardio ? cardioSummary(session.cardio) : `${sessionVolume.toLocaleString('sv-SE')} kg`}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>
    </div>
  )
}
