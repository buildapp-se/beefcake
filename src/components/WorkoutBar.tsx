import { useEffect, useState } from 'preact/hooks'
import { Link } from 'wouter'
import { getResumableWorkout } from '../services/dataService'
import { loadRestDeadline, loadRestPaused } from '../services/timerService'
import type { ActiveWorkout } from '../models'

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

function restText(): string | null {
  const paused = loadRestPaused()
  if (paused !== null) return `Pausad ${clock(paused)}`
  const deadline = loadRestDeadline()
  if (deadline === null) return null
  const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  return left === 0 ? 'Vilan är slut' : `Vila ${clock(left)}`
}

/** Ett pågående pass syns på varje sida utom loggvyn, och Hem som har sitt eget kort: ett tryck tillbaka. */
export function WorkoutBar() {
  const [workout, setWorkout] = useState<ActiveWorkout | undefined>()
  const [rest, setRest] = useState(restText)
  useEffect(() => { getResumableWorkout().then(setWorkout).catch(() => undefined) }, [])
  useEffect(() => {
    const interval = window.setInterval(() => setRest(restText()), 500)
    return () => window.clearInterval(interval)
  }, [])
  if (!workout) return null
  const sets = workout.exercises.flatMap(e => e.setEntries)
  return (
    <Link href="/log" class="workout-bar">
      <span class="workout-bar-name"><strong>{workout.templateName}</strong> <span>{sets.filter(s => s.completed).length} av {sets.length} set klara</span></span>
      {rest && <span class="workout-bar-rest">{rest}</span>}
      <span class="workout-bar-go">Fortsätt</span>
    </Link>
  )
}
