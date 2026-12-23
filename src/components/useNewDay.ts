import { useEffect, useRef } from 'preact/hooks'
import { todayISO } from '../lib/date'

/**
 * Appen ligger öppen i dagar på telefonen. Ett datumfält som förvaldes i går stod kvar när den togs fram,
 * och passet eller vikten hamnade på fel dag. Anropas när appen tas fram en ny dag.
 */
export function useNewDay(onNewDay: (from: string, to: string) => void): void {
  const seen = useRef(todayISO())
  useEffect(() => {
    const check = () => {
      const from = seen.current
      const to = todayISO()
      if (from === to) return
      seen.current = to
      onNewDay(from, to)
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  })
}
