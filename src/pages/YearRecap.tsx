import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link, useLocation, useSearch } from 'wouter'
import { getAllExercises, getAllSessions } from '../services/dataService'
import { isCloudSyncConfigured } from '../services/cloudSyncService'
import { chooseRecapYear, elephants, markRecapSeen, recapYearForHome, recapYears, seenRecapYear, yearRecap, type Growth, type LiftSet } from '../lib/yearRecap'
import { monthNames, parseLocalDate, todayISO } from '../lib/date'
import { formatSet, joinAnd } from '../lib/format'
import { beefcakeImage } from '../components/BeefcakeBadge'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Celebration } from '../components/Celebration'
import { EmptyState } from '../components/EmptyState'
import { useIsGuest } from '../components/LoginGate'
import { Stat } from '../components/Stat'
import type { Exercise, Session } from '../models'

const MONTHS = ['Januari', 'Februari', 'Mars', 'April', 'Maj', 'Juni', 'Juli', 'Augusti', 'September', 'Oktober', 'November', 'December']

const whole = (n: number) => n.toLocaleString('sv-SE', { maximumFractionDigits: 0 })
const oneDecimal = (n: number) => n.toLocaleString('sv-SE', { maximumFractionDigits: 1 })

/** "9 jan": året står redan i rubriken. */
function dayMonth(iso: string): string {
  const d = parseLocalDate(iso)
  return `${d.getDate()} ${monthNames[d.getMonth()]}`
}

export function YearRecap() {
  const [data, setData] = useState<{ sessions: Session[]; exercises: Exercise[] } | null>(null)
  const [error, setError] = useState(false)
  const [celebrate, setCelebrate] = useState(false)
  const requested = new URLSearchParams(useSearch()).get('ar')
  const [, navigate] = useLocation()
  const showCartman = !useIsGuest() && isCloudSyncConfigured()
  const today = todayISO()

  async function loadData() {
    try {
      setError(false)
      const [sessions, exercises] = await Promise.all([getAllSessions(), getAllExercises()])
      setData({ sessions, exercises })
    } catch (err) {
      setError(true)
      console.error('Fel vid laddning av träningsåret:', err)
    }
  }
  useEffect(() => { void loadData() }, [])

  const years = useMemo(() => data ? recapYears(data.sessions, today) : [], [data, today])
  const year = chooseRecapYear(requested, years, today)
  const recap = useMemo(() => data && year !== null ? yearRecap(year, data.sessions, data.exercises, today) : null, [data, year, today])

  // Första gången årets genomgång öppnas: konfetti, och raden på Hem har gjort sitt
  useEffect(() => {
    if (year === null || year !== recapYearForHome(todayISO()) || seenRecapYear() === year) return
    markRecapSeen(year)
    setCelebrate(true)
  }, [year])

  if (error) {
    return (
      <EmptyState
        title="Fel vid laddning"
        message="Kunde inte ladda ditt träningsår. Försök igen."
        action={<Button onClick={loadData}>Försök igen</Button>}
      />
    )
  }

  if (!data) {
    return (
      <div key="skeleton">
        <h1 class="page-title">Ditt träningsår</h1>
        <Card class="skeleton skeleton-chart mb"></Card>
        <Card class="skeleton skeleton-card"></Card>
      </div>
    )
  }

  if (!recap) {
    return (
      <div>
        <h1 class="page-title">Ditt träningsår</h1>
        <EmptyState title="Inga pass loggade ännu" message="Här samlas ditt år när du har loggat ditt första pass." action={<Button href="/log">Logga pass</Button>} />
      </div>
    )
  }

  const { chain, cardio, groups, previous } = recap
  const herd = elephants(recap.volume)
  const busiest = Math.max(...recap.months)
  const bestMonths = MONTHS.filter((_, i) => recap.months[i] === busiest)

  return (
    <div class="recap">
      {celebrate && <Celebration image={null} onDone={() => setCelebrate(false)} />}
      <h1 class="page-title">Ditt träningsår {recap.year}</h1>
      {recap.ongoing && <p class="recap-ongoing">Så här långt, till och med {dayMonth(today)}</p>}
      {years.length > 1 && (
        <div class="recap-years" role="group" aria-label="Välj år">
          {years.map(y => (
            <button type="button" key={y} aria-pressed={y === recap.year} onClick={() => navigate(`/aret?ar=${y}`, { replace: true })}>{y}</button>
          ))}
        </div>
      )}

      {recap.volume > 0 && (
        <section class="recap-hero" aria-labelledby="recap-volume">
          <h2 id="recap-volume">Du lyfte <strong>{whole(recap.volume)} kg</strong></h2>
          {herd !== null && <>
            <Herd count={herd} />
            <p class="recap-herd-text">Som {oneDecimal(herd)} {herd === 1 ? 'afrikansk elefanttjur' : 'afrikanska elefanttjurar'}</p>
            <p class="recap-source">En fullvuxen savannelefanttjur väger i snitt 6,0 ton (Larramendi 2016, via <a href="https://en.wikipedia.org/wiki/African_bush_elephant" target="_blank" rel="noopener noreferrer">Wikipedia</a>).</p>
          </>}
        </section>
      )}

      <section class="recap-figures" aria-label="Året i siffror">
        <Stat label="Pass" value={whole(recap.workouts)} />
        <Stat label="Träningsdagar" value={whole(recap.days)} />
        {recap.sets > 0 && <Stat label="Set" value={whole(recap.sets)} />}
        {recap.reps > 0 && <Stat label="Reps" value={whole(recap.reps)} />}
        {cardio && <Stat label="Cardio" value={whole(cardio.workouts)} sub={`${whole(cardio.minutes)} min${cardio.km > 0 ? `, ${oneDecimal(cardio.km)} km` : ''}`} />}
      </section>

      <div class="recap-grid">
        {chain && (
          <Card title="Längsta kedjan" class="recap-chain">
            {showCartman && <img src={beefcakeImage(chain.level)} alt={`Cartman på nivå ${chain.level}`} width="320" height="320" />}
            <p class="recap-big"><strong>{chain.streak}</strong> {cardio ? 'styrke' : 'tränings'}{chain.streak === 1 ? 'dag' : 'dagar'}</p>
            <p class="recap-note">{chain.startDate === chain.endDate ? dayMonth(chain.startDate) : `${dayMonth(chain.startDate)} till ${dayMonth(chain.endDate)}, aldrig mer än tre dagar mellan passen`}</p>
          </Card>
        )}

        <Card title="Årets månader">
          <div class="recap-months" role="list" aria-label="Pass per månad">
            {recap.months.map((count, i) => (
              <div role="listitem" key={i} aria-label={`${MONTHS[i]}, ${count} pass`} class={count === busiest ? 'recap-month-best' : undefined}>
                <span class="recap-month-count">{count || ''}</span>
                <span class="recap-month-bar" style={{ height: `${(count / busiest) * 100}px` }} />
                <span class="recap-month-name">{MONTHS[i][0]}</span>
              </div>
            ))}
          </div>
          <p class="recap-note">{bestMonths.length === 1 ? 'Bästa månaden var' : 'Bästa månaderna var'} {joinAnd(bestMonths).toLowerCase()} med {busiest} pass.</p>
        </Card>

        {recap.growth.length > 0 && (
          <Card title="Så växte dina lyft" class="recap-wide">
            <ul class="recap-list">
              {recap.growth.map(g => <GrowthRow key={g.id} lift={g} />)}
            </ul>
            <p class="recap-note">Bästa setet årets första gång mot årets bästa set, enligt estimerat 1RM.</p>
          </Card>
        )}

        {recap.mostTrained.length > 0 && (
          <Card title="Mest tränat">
            <ol class="recap-list">
              {recap.mostTrained.map(e => (
                <li key={e.id}>
                  <ExerciseName {...e} />
                  <span class="recap-days">{e.days} {e.days === 1 ? 'dag' : 'dagar'}</span>
                </li>
              ))}
            </ol>
          </Card>
        )}

        {groups && (
          <Card title="Muskelgrupper">
            <p class="recap-group">Mest: <strong>{groups.most.name}</strong>, {whole(groups.most.sets)} set</p>
            <p class="recap-group">Minst: <strong>{groups.least.name}</strong>, {whole(groups.least.sets)} set</p>
            <p class="recap-note">Räknat i set, bland muskelgrupperna du tränade under året.</p>
          </Card>
        )}

        {previous && (
          <Card title={`Mot ${recap.year - 1}`} class="recap-wide">
            <table class="recap-compare">
              <thead><tr><td></td><th scope="col">{recap.year - 1}</th><th scope="col">{recap.year}</th></tr></thead>
              <tbody>
                <tr><th scope="row">Pass</th><td>{whole(previous.workouts)}</td><td>{whole(recap.workouts)}</td></tr>
                <tr><th scope="row">Vikt, kg</th><td>{whole(previous.volume)}</td><td>{whole(recap.volume)}</td></tr>
                <tr><th scope="row">Träningsdagar</th><td>{whole(previous.days)}</td><td>{whole(recap.days)}</td></tr>
              </tbody>
            </table>
            {recap.ongoing && <p class="recap-note">Båda åren till och med {dayMonth(today)}.</p>}
          </Card>
        )}
      </div>

      <Button href="/stats" variant="secondary" size="lg">Till Statistik</Button>
    </div>
  )
}

function ExerciseName({ id, name, linked }: { id: string; name: string; linked: boolean }) {
  return linked ? <Link href={`/exercises/${id}`} class="recap-exercise">{name}</Link> : <span class="recap-exercise">{name}</span>
}

function GrowthRow({ lift }: { lift: Growth }) {
  return (
    <li>
      <ExerciseName {...lift} />
      <span class="recap-lift"><Lift set={lift.from} /> <span class="recap-nowrap">till <Lift set={lift.to} /></span></span>
    </li>
  )
}

function Lift({ set }: { set: LiftSet }) {
  return <span class="recap-lift-set recap-nowrap"><strong>{formatSet(set)}</strong> <small>{dayMonth(set.date)}</small></span>
}

// shortcut: högst så många elefanter ritas (1 800 ton), texten har rätt antal ändå
const MAX_DRAWN = 300

/** En elefant per sex ton, den sista avklippt vid decimaler. Bara bild: texten under säger samma sak. */
function Herd({ count }: { count: number }) {
  const drawn = Math.min(Math.ceil(count), MAX_DRAWN)
  const rest = count % 1
  return (
    <div class={`recap-herd ${drawn > 60 ? 'recap-herd-many' : drawn > 12 ? 'recap-herd-some' : ''}`} aria-hidden="true">
      {Array.from({ length: drawn }, (_, i) => (
        <svg key={i} viewBox="0 0 48 36" style={rest > 0 && i === drawn - 1 ? { clipPath: `inset(0 ${(1 - rest) * 100}% 0 0)` } : undefined}>
          <path d="M17 9C22 4 36 4 41 10C45 15 44 24 43 35H36V26C32 28 28 28 25 26V35H18V22Z" />
          <circle cx="13" cy="13" r="8" />
          <path class="recap-elephant-line" d="M7 15C3 20 5 26 4 30Q3 33 1.5 31.5M42 12C46 16 45 21 46 24" />
          <path class="recap-elephant-ear" d="M15 7C22 5 25 12 20 21C15 20 13 13 15 7Z" />
        </svg>
      ))}
    </div>
  )
}
