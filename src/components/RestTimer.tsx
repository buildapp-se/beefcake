import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  DEFAULT_REST_TIMER_ALARM_DURATION,
  loadRestTimerAlarmDuration,
  loadRestTimerPresets,
  REST_TIMER_ALARM_DURATION_CHANGED_EVENT,
  loadRestDeadline,
  loadRestPaused,
  requestRestTimerNotifications,
  saveRestDeadline,
  saveRestPaused,
  saveRestTimerPresets,
  showRestTimerNotification,
  type RestTimerAlarmDuration
} from '../services/timerService'
import { formatWeight, parseDecimal } from '../lib/format'

type TimerStatus = 'idle' | 'running' | 'paused' | 'finished'

function formatTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function secondsLeft(deadline: number): number {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
}

let activeSoundContext: AudioContext | null = null
let activeSoundRepeatTimer: number | null = null
let activeSoundStopTimer: number | null = null

function stopTimerSound(): void {
  if (activeSoundRepeatTimer !== null) window.clearInterval(activeSoundRepeatTimer)
  if (activeSoundStopTimer !== null) window.clearTimeout(activeSoundStopTimer)
  activeSoundRepeatTimer = null
  activeSoundStopTimer = null
  if (activeSoundContext) void activeSoundContext.close()
  activeSoundContext = null
}

function playChime(context: AudioContext): void {
  const frequencies = [440, 659, 880]
  frequencies.forEach((frequency, note) => {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const start = context.currentTime + note * 0.14
    oscillator.type = 'triangle'
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.025)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.48)
  })
}

function playTimerSound(duration: RestTimerAlarmDuration): void {
  try {
    stopTimerSound()
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    activeSoundContext = context

    playChime(context)
    activeSoundRepeatTimer = window.setInterval(() => playChime(context), 1500)
    // Signalen ska höras genom en hörlur mitt i ett set, inte bara i tystnad.
    if (duration !== null) {
      activeSoundStopTimer = window.setTimeout(stopTimerSound, duration * 1000)
    }
  } catch {
    // Some browsers block audio until the next user gesture.
  }
}

/**
 * En timer, två storlekar. `big` visar den stora vilan över loggvyn med `children` under klockan.
 * `onBig` finns bara där den går att öppna, och anropas också när en vila börjar eller tar slut.
 */
export function RestTimer({ big = false, canBig = false, onBig, waiting = false, children }: {
  big?: boolean
  canBig?: boolean
  onBig?: (open: boolean) => void
  /** Någon annan är på tur vid stången: vilan kan vara slut utan att det är dags att köra */
  waiting?: boolean
  children?: ComponentChildren
}) {
  const [presets, setPresets] = useState([3, 5, 8])
  const [selectedPreset, setSelectedPreset] = useState(0)
  // Det som skrivs i snabbvalsfältet, null när fältet visar det sparade värdet
  const [presetDraft, setPresetDraft] = useState<string | null>(null)
  // En vila som pågick när appen startades om (iOS, omladdning) eller sidan byttes fortsätter där klockan står
  const [restoredDeadline] = useState(loadRestDeadline)
  const [restoredPaused] = useState(loadRestPaused)
  const restoredSeconds = restoredDeadline !== null ? secondsLeft(restoredDeadline) : restoredPaused
  const [remaining, setRemaining] = useState(restoredSeconds ?? 180)
  const [status, setStatus] = useState<TimerStatus>(restoredDeadline !== null ? (restoredSeconds === 0 ? 'finished' : 'running') : restoredPaused !== null ? 'paused' : 'idle')
  // Vilan gick ut medan appen var borta: inget ljuder, så inget finns att tysta
  const [alarmed, setAlarmed] = useState(false)
  const [alarmDuration, setAlarmDuration] = useState<RestTimerAlarmDuration>(DEFAULT_REST_TIMER_ALARM_DURATION)
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    'Notification' in window ? Notification.permission : 'unsupported'
  )
  const deadlineRef = useRef<number | null>(restoredDeadline)
  function setDeadline(deadline: number | null) {
    deadlineRef.current = deadline
    saveRestDeadline(deadline)
  }

  useEffect(() => {
    Promise.all([loadRestTimerPresets(), loadRestTimerAlarmDuration()]).then(([loadedPresets, loadedAlarmDuration]) => {
      setPresets(loadedPresets)
      if (deadlineRef.current === null && restoredPaused === null) setRemaining(loadedPresets[0] * 60)
      setAlarmDuration(loadedAlarmDuration)
    }).catch(() => undefined)
  }, [])

  useEffect(() => stopTimerSound, [])

  useEffect(() => {
    const handleAlarmDurationChange = (event: Event) => {
      setAlarmDuration((event as CustomEvent<RestTimerAlarmDuration>).detail)
    }
    window.addEventListener(REST_TIMER_ALARM_DURATION_CHANGED_EVENT, handleAlarmDurationChange)
    return () => window.removeEventListener(REST_TIMER_ALARM_DURATION_CHANGED_EVENT, handleAlarmDurationChange)
  }, [])

  useEffect(() => {
    if (status !== 'running') return

    const tick = () => {
      const deadline = deadlineRef.current
      if (!deadline) return
      const nextRemaining = secondsLeft(deadline)
      setRemaining(nextRemaining)
      if (nextRemaining === 0) {
        // Sluttiden ligger kvar tills raden stängs: gick vilan ut på en annan sida ska loggvyn säga det
        setStatus('finished')
        setAlarmed(true)
        playTimerSound(alarmDuration)
        void showRestTimerNotification()
      }
    }

    tick()
    const interval = window.setInterval(tick, 250)
    return () => window.clearInterval(interval)
  }, [status, alarmDuration])

  // Håll skärmen tänd medan timern går: iOS söver sidans JS vid låst skärm, och då uteblir både ljud och notis.
  // ponytail: bara under 'running', inte 'finished', så en glömd telefon inte lyser för evigt.
  // Räcker inte det (annan app i förgrunden, låst skärm) är nästa steg riktig webb-push.
  useEffect(() => {
    if (status !== 'running' || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    // Webbläsaren släpper låset själv när appen döljs, så det begärs om varje gång den syns igen.
    const acquire = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then(sentinel => {
        if (cancelled) void sentinel.release()
        else lock = sentinel
      }).catch(() => undefined) // Nekas t.ex. i strömsparläge; timern fungerar som förut.
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release()
    }
  }, [status])

  useEffect(() => {
    const handleStart = (event: Event) => {
      const customEvent = event as CustomEvent<{ seconds?: number }>
      const seconds = customEvent.detail?.seconds ?? (presets[selectedPreset] * 60)
      // Förra vilans larm: tystas här, för knappen Tysta ljudet finns bara när vilan är slut
      stopTimerSound()
      setRemaining(seconds)
      setDeadline(Date.now() + seconds * 1000)
      setStatus('running')
      onBig?.(true)
    }

    window.addEventListener('beefcake-start-timer', handleStart)
    return () => window.removeEventListener('beefcake-start-timer', handleStart)
  }, [presets, selectedPreset])

  function adjustTime(deltaSeconds: number) {
    if (deadlineRef.current) {
      setDeadline(deadlineRef.current + deltaSeconds * 1000)
    }
    const next = Math.max(0, remaining + deltaSeconds)
    setRemaining(next)
    if (status === 'paused') saveRestPaused(next)
  }

  function choosePreset(index: number) {
    setSelectedPreset(index)
    setPresetDraft(null)
    if (status !== 'running') {
      setDeadline(null)
      setRemaining(presets[index] * 60)
      setStatus('idle')
    }
  }

  // Komma eller punkt, halva minuter. Utanför 1 till 60 sparas inget och fältet säger nej (presetInvalid).
  function updatePreset(value: string) {
    setPresetDraft(value)
    const parsed = parseDecimal(value)
    if (parsed === null || parsed < 1 || parsed > 60) return
    const minutes = Math.round(parsed * 2) / 2
    const nextPresets = presets.map((preset, index) => index === selectedPreset ? minutes : preset)
    setPresets(nextPresets)
    void saveRestTimerPresets(nextPresets)
    if (status !== 'running') setRemaining(minutes * 60)
  }

  function startOrResume() {
    stopTimerSound()
    // Efter en färdig vila är remaining 0: "Kör igen" måste räkna från snabbvalet, inte från klockan
    const seconds = status === 'paused' ? remaining : presets[selectedPreset] * 60
    setRemaining(seconds)
    setDeadline(Date.now() + seconds * 1000)
    setStatus('running')
    if (status !== 'paused') onBig?.(true)
  }

  function pause() {
    const seconds = deadlineRef.current ? secondsLeft(deadlineRef.current) : remaining
    setRemaining(seconds)
    setDeadline(null)
    saveRestPaused(seconds)
    setStatus('paused')
  }

  function reset() {
    stopTimerSound()
    setDeadline(null)
    setRemaining(presets[selectedPreset] * 60)
    setStatus('idle')
  }

  // Utan beroenden: reset läser snabbvalet, så lyssnaren byts vid varje rendering
  useEffect(() => {
    window.addEventListener('beefcake-stop-timer', reset)
    return () => window.removeEventListener('beefcake-stop-timer', reset)
  })

  // En vila som pågick före omladdningen eller sidbytet öppnas stor igen, en som redan gått ut gör det inte
  useLayoutEffect(() => { if (status === 'running' || status === 'paused') onBig?.(true) }, [])
  useEffect(() => { if (status === 'idle') onBig?.(false) }, [status])

  // Knappen du tryckte på försvinner när storleken byts: fokus följer med till det som tog över
  const viewRef = useRef<HTMLElement>(null)
  const clockRef = useRef<HTMLButtonElement>(null)
  const switchedRef = useRef(false)
  function switchSize(open: boolean) {
    switchedRef.current = true
    onBig?.(open)
  }
  useLayoutEffect(() => {
    if (switchedRef.current) (big ? viewRef : clockRef).current?.focus()
    switchedRef.current = false
  }, [big])

  async function enableNotifications() {
    const permission = await requestRestTimerNotifications()
    setNotificationPermission(permission)
  }

  const draftMinutes = presetDraft === null ? null : parseDecimal(presetDraft)
  const presetInvalid = presetDraft !== null && (draftMinutes === null || draftMinutes < 1 || draftMinutes > 60)
  const isActive = status === 'running' || status === 'paused'
  const statusLabel = status === 'finished' ? 'Klar' : status === 'paused' ? 'Pausad' : status === 'running' ? 'Pågår' : 'Redo'

  return (<>
    <section
      class={`rest-timer ${isActive || status === 'finished' ? 'rest-timer-active' : ''} ${status === 'finished' ? 'rest-timer-finished' : ''}`}
      aria-label="Vilotimer"
    >
      <div class="rest-timer-header">
        <div>
          <span class="rest-timer-kicker">Mellan set</span>
          <h2>Vilotimer</h2>
        </div>
        <span class="rest-timer-status">{statusLabel}</span>
      </div>

      {!big && <div class="rest-timer-display" aria-live="polite">
        <span class="rest-timer-mobile-label">Vila</span>
        {canBig && status !== 'idle'
          ? <button type="button" ref={clockRef} class="rest-timer-open" aria-label={`${formatTime(remaining)}, visa vilan stort`} onClick={() => switchSize(true)}>{formatTime(remaining)}</button>
          : <span>{formatTime(remaining)}</span>}
        {isActive && (
          <div class="rest-timer-adjust-group flex gap-sm justify-center mt-1">
            <button type="button" class="btn btn-sm btn-secondary" onClick={() => adjustTime(-15)} aria-label="-15s, minska vilan">-15s</button>
            <button type="button" class="btn btn-sm btn-secondary" onClick={() => adjustTime(30)} aria-label="+30s, öka vilan">+30s</button>
          </div>
        )}
      </div>}
      {(isActive || status === 'finished') && (
        <div class="rest-timer-mobile-actions">
          {/* Paus och play som symbol, samma som alla spelare; text bara där symbolen inte räcker */}
          {isActive && (
            <button type="button" class="rest-timer-mobile-icon" onClick={status === 'running' ? pause : startOrResume} aria-label={status === 'running' ? 'Pausa vilan' : 'Fortsätt vilan'}>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={status === 'running' ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'm8 5 11 7-11 7z'} /></svg>
            </button>
          )}
          {isActive && <button type="button" onClick={() => adjustTime(30)}>+30 s</button>}
          {/* "Hoppa över" lät som att hoppa över ett set. När tiden är ute finns inget kvar att avsluta: då stänger knappen raden och tystar ljudet */}
          <button type="button" onClick={reset}>{status === 'finished' ? 'Stäng' : 'Avsluta vila'}</button>
        </div>
      )}

      <div class="rest-timer-presets" role="group" aria-label="Snabbval för vilotid">
        {presets.map((preset, index) => (
          <button
            type="button"
            class={selectedPreset === index ? 'rest-timer-preset selected' : 'rest-timer-preset'}
            onClick={() => choosePreset(index)}
            aria-pressed={selectedPreset === index}
          >
            {formatWeight(preset)} min
          </button>
        ))}
      </div>

      <label class="rest-timer-edit">
        <span>
          Ändra valt snabbval
          {presetInvalid && <span class="rest-timer-edit-error" id="rest-timer-edit-error">Skriv 1 till 60 minuter</span>}
        </span>
        <div class="rest-timer-input-wrap">
          <input
            type="text"
            inputMode="decimal"
            value={presetDraft ?? formatWeight(presets[selectedPreset])}
            onInput={event => updatePreset((event.target as HTMLInputElement).value)}
            onBlur={() => setPresetDraft(null)}
            aria-label="Vald vilotid i minuter"
            aria-invalid={presetInvalid}
            aria-describedby={presetInvalid ? 'rest-timer-edit-error' : undefined}
          />
          <span>min</span>
        </div>
      </label>

      <div class="rest-timer-actions">
        <button type="button" class="btn btn-primary rest-timer-main-action" onClick={status === 'running' ? pause : startOrResume}>
          {status === 'running' ? (
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 5h3v14H7zM14 5h3v14h-3z" /></svg>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m8 5 11 7-11 7z" /></svg>
          )}
          {status === 'running' ? 'Pausa' : isActive ? 'Fortsätt' : status === 'finished' ? 'Kör igen' : 'Starta'}
        </button>
        <button type="button" class="btn btn-secondary rest-timer-reset" onClick={reset}>Återställ</button>
      </div>

      {notificationPermission === 'default' && (
        <button type="button" class="rest-timer-notification" onClick={enableNotifications}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M6.5 10.5a5.5 5.5 0 0 1 11 0c0 6 2.5 6 2.5 7h-16c0-1 2.5-1 2.5-7Zm4 10h3" /></svg>
          Tillåt notis när tiden är slut
        </button>
      )}
      {notificationPermission === 'granted' && <span class="rest-timer-notification-ready">Notiser är aktiverade</span>}
      {notificationPermission === 'denied' && <span class="rest-timer-notification-muted">Notiser är blockerade i webbläsaren</span>}
      {status === 'finished' && alarmed && <button type="button" class="rest-timer-stop-sound" onClick={stopTimerSound}>Tysta ljudet</button>}
    </section>
    {big && status !== 'idle' && (
      <section ref={viewRef} tabIndex={-1} class={`rest-view${status === 'finished' && !waiting ? ' rest-view-over' : ''}`} aria-label="Vila">
        <div class="rest-view-top">
          <h1>{status === 'finished' ? 'Vilan är slut' : status === 'paused' ? 'Pausad' : 'Vila'}</h1>
          <button type="button" onClick={() => switchSize(false)}>Visa listan</button>
        </div>
        {/* role="timer" läses inte upp varje sekund, statusraden under säger till en gång */}
        <p class="rest-view-clock" role="timer">{status === 'finished' && !waiting ? 'Kör!' : formatTime(remaining)}</p>
        <span class="visually-hidden" role="status">{status === 'finished' ? 'Vilan är slut' : ''}</span>
        {children}
      </section>
    )}
  </>)
}
