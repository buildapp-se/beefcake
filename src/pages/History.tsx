import { useState, useEffect, useCallback } from 'preact/hooks'
import { Link, useLocation } from 'wouter'
import { getAllSessions, getAllTemplates, getPerSideIds, deleteSession, restoreSession } from '../services/dataService'
import { icon } from '../icons'
import { formatDateShort, formatDateCompact, formatDateFull, getMonthKey, monthNames, todayISO, parseLocalDate, localDateISO, isoWeek } from '../lib/date'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { exercisesVolume, type PerSideIds } from '../lib/volume'
import { cardioSummary } from '../lib/cardio'
import type { Session, Template } from '../models'

interface FilterState {
  template: string
  period: '30' | '90' | '365' | 'all'
}

const periodLabels: Record<FilterState['period'], string> = {
  '30': 'Senaste 30 dagarna',
  '90': 'Senaste 3 månaderna',
  '365': 'Senaste 12 månaderna',
  'all': 'Alltid'
}

function filterSessions(sessions: Session[], filters: FilterState): Session[] {
  const now = parseLocalDate(todayISO())
  const cutoffDays = filters.period === '30' ? 30 : filters.period === '90' ? 90 : filters.period === '365' ? 365 : null
  
  let cutoffDate: Date | null = null
  if (cutoffDays !== null) {
    cutoffDate = new Date(now)
    cutoffDate.setDate(cutoffDate.getDate() - cutoffDays)
  }

  return sessions.filter(session => {
    if (filters.template !== 'Alla') {
      if (session.templateName !== filters.template) return false
    }
    
    if (cutoffDate) {
      const sessionDate = parseLocalDate(session.date)
      if (sessionDate < cutoffDate) return false
    }
    
    return true
  })
}

function groupSessionsByMonth(sessions: Session[]): Map<string, Session[]> {
  const map = new Map<string, Session[]>()
  for (const session of sessions) {
    const monthKey = getMonthKey(session.date)
    if (!map.has(monthKey)) {
      map.set(monthKey, [])
    }
    map.get(monthKey)!.push(session)
  }
  return map
}

const calendarWeekdays = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön']

function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function shiftDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

function weekStart(date: Date): Date {
  return shiftDays(date, -((date.getDay() + 6) % 7))
}

function weekTitle(start: Date): string {
  const end = shiftDays(start, 6)
  const short = (d: Date) => `${d.getDate()} ${monthNames[d.getMonth()]}`
  return `Vecka ${isoWeek(localDateISO(start))}, ${short(start)} till ${short(end)} ${end.getFullYear()}`
}

function monthTitle(date: Date): string {
  const title = date.toLocaleDateString('sv-SE', { month: 'long', year: 'numeric' })
  return title.charAt(0).toUpperCase() + title.slice(1)
}

function HistoryFilters({
  filters,
  templateOptions,
  onTemplateChange,
  onPeriodChange
}: {
  filters: FilterState
  templateOptions: string[]
  onTemplateChange: (event: Event) => void
  onPeriodChange: (event: Event) => void
}) {
  return (
    <div class="history-filters-inline">
      <Field label="Program" class="m-0">
        <select value={filters.template} onChange={onTemplateChange}>
          {templateOptions.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </Field>
      <Field label="Period" class="m-0">
        <select value={filters.period} onChange={onPeriodChange}>
          {Object.entries(periodLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
    </div>
  )
}

// Custom delete confirmation dialog component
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

// Undo Toast component with action button
function UndoToast({ message, onUndo, onDismiss }: { message: string; onUndo: () => void; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 5000)
    return () => clearTimeout(timer)
  }, [onDismiss])

  return (
    <div class="toast undo-toast">
      <span>{message}</span>
      <Button variant="secondary" size="sm" class="ml" onClick={onUndo}>Ångra</Button>
      <button class="banner-dismiss" onClick={onDismiss} aria-label="Stäng">
        <svg width="16" height="16" viewBox="0 0 19 19"><use href={icon('x-icon')} /></svg>
      </button>
    </div>
  )
}

export function History() {
  const [, navigate] = useLocation()
  const [allSessions, setAllSessions] = useState<Session[]>([])
  const [perSide, setPerSide] = useState<PerSideIds>(new Set())
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filters, setFilters] = useState<FilterState>({
    template: 'Alla',
    period: 'all'
  })
  const [displayCount, setDisplayCount] = useState(50)
  const [deleteDialog, setDeleteDialog] = useState<{ session: Session } | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [deletedSession, setDeletedSession] = useState<Session | null>(null)
  const [showUndoToast, setShowUndoToast] = useState(false)
  // Markören är ett datum: månadsläget visar dess månad, veckoläget dess vecka (mån till sön)
  const [cursor, setCursor] = useState(() => parseLocalDate(todayISO()))
  const [calendarView, setCalendarView] = useState<'month' | 'week'>('month')

  // Load data
  async function load() {
    try {
      setLoading(true)
      setError(null)
      const [sessions, ts, perSideNow] = await Promise.all([
        getAllSessions(),
        getAllTemplates(),
        getPerSideIds()
      ])
      setAllSessions(sessions)
      setTemplates(ts)
      setPerSide(perSideNow)
    } catch (err) {
      setError('Kunde inte ladda historik. Försök igen.')
      console.error('Fel vid laddning av historik:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  // Auto-dismiss undo toast after 5 seconds
  useEffect(() => {
    if (showUndoToast) {
      const timer = setTimeout(() => {
        setShowUndoToast(false)
        setDeletedSession(null)
      }, 5000)
      return () => clearTimeout(timer)
    }
  }, [showUndoToast])

  const filteredSessions = filterSessions(allSessions, filters)
  const groupedSessions = groupSessionsByMonth(filteredSessions)
  
  // Sort map by month key descending (newest first)
  const sortedMonthKeys = Array.from(groupedSessions.keys()).sort((a, b) => {
    const parseMonthKey = (key: string) => {
      const [month, year] = key.split(' ')
      const monthIndex = monthNames.findIndex(m => m === month)
      return { year: parseInt(year), month: monthIndex }
    }
    const aKey = parseMonthKey(a)
    const bKey = parseMonthKey(b)
    if (aKey.year !== bKey.year) return bKey.year - aKey.year
    return bKey.month - aKey.month
  })

  // Load more
  const loadMore = useCallback(() => {
    setDisplayCount(prev => prev + 50)
  }, [])

  // All sessions displayed
  const allDisplayed = displayCount >= filteredSessions.length

  // Delete session
  async function handleDelete(session: Session) {
    setDeleteDialog(null)
    try {
      await deleteSession(session.id)
      setDeletedSession(session)
      setAllSessions(prev => prev.filter(s => s.id !== session.id))
      setShowUndoToast(true)
    } catch (err) {
      console.error('Kunde inte radera pass:', err)
      setToastMessage('Kunde inte radera passet. Försök igen.')
    }
  }

  // Restore deleted session
  async function handleUndoDelete() {
    if (!deletedSession) return
    try {
      const restoredSession: Session = { ...deletedSession, exercises: deletedSession.exercises.map(e => ({ ...e })) }
      await restoreSession(restoredSession)
      setAllSessions(prev => [...prev, restoredSession].sort((a, b) => b.date.localeCompare(a.date)))
      setShowUndoToast(false)
      setDeletedSession(null)
      setToastMessage(`Pass "${restoredSession.templateName}" (${restoredSession.date}) återställt.`)
    } catch (err) {
      console.error('Kunde inte återställa pass:', err)
      setToastMessage('Kunde inte återställa passet. Försök igen.')
    }
  }

  // Navigate to detail
  function goToDetail(sessionId: string) {
    navigate(`/history/${sessionId}`)
  }

  function logSessionOnDate(date: string) {
    navigate(`/log?date=${date}`)
  }

  function handleCalendarDayKey(event: KeyboardEvent, date: string) {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    logSessionOnDate(date)
  }

  // Filter change handlers
  function handleTemplateChange(e: Event) {
    const target = e.target as HTMLSelectElement
    setFilters({ ...filters, template: target.value })
    setDisplayCount(50)
  }

  function handlePeriodChange(e: Event) {
    const target = e.target as HTMLSelectElement
    setFilters({ ...filters, period: target.value as FilterState['period'] })
    setDisplayCount(50)
  }

  // Template options
  // Även Fritt pass, cardio och borttagna program: filtret matchar passets namn, inte programlistan
  const templateOptions = ['Alla', ...[...new Set([...templates.map(t => t.name), ...allSessions.map(s => s.templateName)])].filter(n => n && n !== 'Alla').sort((a, b) => a.localeCompare(b, 'sv'))]
  const today = todayISO()
  const isWeek = calendarView === 'week'
  const calendarStart = isWeek ? weekStart(cursor) : monthStart(cursor)
  const rangeEnd = isWeek ? shiftDays(calendarStart, 7) : new Date(calendarStart.getFullYear(), calendarStart.getMonth() + 1, 1)
  const rangeStartISO = localDateISO(calendarStart)
  const rangeEndISO = localDateISO(rangeEnd)
  const showsToday = today >= rangeStartISO && today < rangeEndISO
  const rangeSessionCount = filteredSessions.filter(s => s.date >= rangeStartISO && s.date < rangeEndISO).length
  const weekDays = Array.from({ length: 7 }, (_, index) => shiftDays(calendarStart, index))
  const firstWeekday = (calendarStart.getDay() + 6) % 7
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(calendarStart)
    day.setDate(index - firstWeekday + 1)
    return day
  })
  const sessionsByDate = new Map<string, Session[]>()
  for (const session of filteredSessions) {
    const onDate = sessionsByDate.get(session.date) || []
    onDate.push(session)
    sessionsByDate.set(session.date, onDate)
  }

  // Dismiss toast
  function dismissToast() {
    setToastMessage(null)
  }

  // Ångra måste synas också när raderingen tömde listan (nattpass 14: det sista passet gick inte att ångra)
  const toasts = (
    <>
      {showUndoToast && deletedSession && (
        <UndoToast
          message={`Pass "${deletedSession.templateName}" (${deletedSession.date}) raderat.`}
          onUndo={handleUndoDelete}
          onDismiss={() => {
            setShowUndoToast(false)
            setDeletedSession(null)
          }}
        />
      )}
      {toastMessage && <Toast message={toastMessage} onDismiss={dismissToast} />}
    </>
  )

  // Render loading state
  if (loading) {
    // Egen nyckel: Preact återanvänder annars skelettets noder för innehållet och flyttar dem, vilket räknas som layoutskift
    return (
      <div key="skeleton">
        <h1 class="page-title">Historik</h1>
        <Card class="skeleton skeleton-card"></Card>
      </div>
    )
  }

  // Render error state
  if (error) {
    return (
      <div>
        <h1 class="page-title">Historik</h1>
        <EmptyState
          title="Fel vid laddning"
          message={error}
          action={<Button onClick={load}>Försök igen</Button>}
        />
      </div>
    )
  }

  // Inga pass alls (ny gäst): filtren hjälper inte, visa vägen till första passet
  if (allSessions.length === 0) {
    return (
      <div>
        <h1 class="page-title">Historik</h1>
        <EmptyState
          title="Inga pass loggade ännu"
          message="Dina pass och cardiopass visas här när du sparat dem."
          action={<Button href="/log">Logga pass</Button>}
        />
        {toasts}
      </div>
    )
  }

  // Render empty state
  if (filteredSessions.length === 0) {
    return (
      <div>
        <h1 class="page-title">Historik</h1>
        
        <Card><HistoryFilters filters={filters} templateOptions={templateOptions} onTemplateChange={handleTemplateChange} onPeriodChange={handlePeriodChange} /></Card>
        
        <EmptyState
          title="Inga pass matchar filtret"
          message="Prova med andra filterinställningar."
        />
        
        {toasts}
      </div>
    )
  }

  return (
    <div>
      <h1 class="page-title">Historik</h1>

      <Card class="history-calendar-card">
        <div class="history-calendar-header">
          <div>
            <h2 class="card-title m-0">{isWeek ? 'Veckovy' : 'Månadsvy'}</h2>
            <p class="text-muted text-sm m-0">Klicka på en träningsdag för att öppna passet.</p>
          </div>
          <div class="history-calendar-view" role="group" aria-label="Vy">
            <Button variant={isWeek ? 'secondary' : 'primary'} size="sm" onClick={() => setCalendarView('month')}>Månad</Button>
            <Button variant={isWeek ? 'primary' : 'secondary'} size="sm" onClick={() => setCalendarView('week')}>Vecka</Button>
          </div>
        </div>
        {/* Idag-rutan och väljaren på en rad, så de hamnar i samma höjd */}
        <div class="history-calendar-header">
          <div class="history-calendar-today">
            <span class="history-calendar-today-kicker">I dag</span>
            <strong>{formatDateFull(today)}</strong>
            {!showsToday && (
              <button type="button" class="history-calendar-today-jump" onClick={() => setCursor(parseLocalDate(today))}>
                Gå till i dag
              </button>
            )}
          </div>
          <div class="history-calendar-nav">
            <Button variant="secondary" size="sm" onClick={() => setCursor(isWeek ? shiftDays(calendarStart, -7) : new Date(calendarStart.getFullYear(), calendarStart.getMonth() - 1, 1))} ariaLabel={isWeek ? 'Föregående vecka' : 'Föregående månad'}>‹</Button>
            <strong>{isWeek ? weekTitle(calendarStart) : monthTitle(calendarStart)} <span class="text-muted">· {rangeSessionCount} pass</span></strong>
            <Button variant="secondary" size="sm" onClick={() => setCursor(isWeek ? shiftDays(calendarStart, 7) : rangeEnd)} ariaLabel={isWeek ? 'Nästa vecka' : 'Nästa månad'}>›</Button>
          </div>
        </div>
        {isWeek ? (
          <div class="history-week">
            {weekDays.map((day, index) => {
              const date = localDateISO(day)
              const daySessions = sessionsByDate.get(date) || []
              return (
                <div
                  class={`history-week-day${daySessions.length ? ' trained' : ''}${daySessions.length && daySessions.every(s => s.cardio) ? ' cardio-only' : ''}${date === today ? ' today' : ''}`}
                  key={date}
                  role="button"
                  tabIndex={0}
                  aria-label={`${calendarWeekdays[index]} ${day.getDate()} ${monthNames[day.getMonth()]}, logga pass`}
                  onClick={() => logSessionOnDate(date)}
                  onKeyDown={event => handleCalendarDayKey(event, date)}
                >
                  <span class="history-week-date">{calendarWeekdays[index]} {day.getDate()} {monthNames[day.getMonth()]}</span>
                  <div class="history-week-sessions">
                    {daySessions.length === 0 && <span class="history-week-rest">Inget pass</span>}
                    {daySessions.map(session => (
                      <button
                        type="button"
                        class={`history-week-session${session.cardio ? ' cardio' : ''}`}
                        key={session.id}
                        onClick={event => {
                          event.stopPropagation()
                          goToDetail(session.id)
                        }}
                      >
                        <span>{session.templateName}</span>
                        <small>{session.cardio ? cardioSummary(session.cardio) : `${session.exercises.length} ${session.exercises.length === 1 ? 'övning' : 'övningar'} · ${exercisesVolume(session.exercises, perSide).toLocaleString('sv-SE')} kg`}</small>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <>
        <div class="history-calendar-weekdays">
          <span class="history-calendar-week-heading">V.</span>
          {calendarWeekdays.map(day => <span key={day}>{day}</span>)}
        </div>
        <div class="history-calendar-grid">
          {calendarDays.flatMap((day, index) => {
            const date = localDateISO(day)
            const daySessions = sessionsByDate.get(date) || []
            const isCurrentMonth = day.getMonth() === calendarStart.getMonth()
            const cells = []
            if (index % 7 === 0) {
              cells.push(
                <span class="history-calendar-week-number" key={`week-${date}`} aria-label={`Vecka ${isoWeek(date)}`}>
                  {isoWeek(date)}
                </span>
              )
            }
            cells.push(
              <div
                class={`history-calendar-day${isCurrentMonth ? '' : ' outside'}${daySessions.length ? ' trained' : ''}${daySessions.length && daySessions.every(s => s.cardio) ? ' cardio-only' : ''}${date === today ? ' today' : ''}`}
                key={date}
                role="button"
                tabIndex={0}
                aria-label={`${day.getDate()} ${monthNames[day.getMonth()]}, logga pass`}
                onClick={() => logSessionOnDate(date)}
                onKeyDown={event => handleCalendarDayKey(event, date)}
              >
                <span class="history-calendar-date">{day.getDate()}</span>
                {daySessions.map(session => (
                  <button
                    type="button"
                    class={`history-calendar-session${session.cardio ? ' cardio' : ''}`}
                    key={session.id}
                    onClick={event => {
                      event.stopPropagation()
                      goToDetail(session.id)
                    }}
                    title={session.templateName}
                  >
                    {session.templateName}
                  </button>
                ))}
              </div>
            )
            return cells
          })}
        </div>
          </>
        )}
      </Card>

      {/* Session list */}
      <Card>
        <div class="history-toolbar mb-sm">
          <span class="text-muted">{filteredSessions.length} pass totalt</span>
          <HistoryFilters filters={filters} templateOptions={templateOptions} onTemplateChange={handleTemplateChange} onPeriodChange={handlePeriodChange} />
          <Button href="/log" size="sm">Logga nytt</Button>
        </div>
        
        <div class="history-list-table table-rows">
          {sortedMonthKeys.map(monthKey => {
            const sessionsInMonth = groupedSessions.get(monthKey)!
            const prevCounts = sortedMonthKeys.slice(0, sortedMonthKeys.indexOf(monthKey))
              .reduce((sum, mk) => sum + (groupedSessions.get(mk)?.length || 0), 0)
            
            const startIdx = prevCounts
            const monthSessions = sessionsInMonth.slice(0, Math.max(0, displayCount - startIdx))
            
            if (monthSessions.length === 0) return null
            
            return (
              <div key={monthKey} class="history-month-group">
                <h3 class="history-month-header">{monthKey}</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Datum</th>
                      <th>Pass</th>
                      <th>Övningar</th>
                      <th>Volym</th>
                      <th><span class="visually-hidden">Åtgärder</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthSessions.map(session => (
                      <tr key={session.id} onClick={(e: MouseEvent) => { if (!(e.target as Element).closest('a')) goToDetail(session.id) }}>
                        <td class="nowrap"><Link href={`/history/${session.id}`} class="exercise-link">{formatDateCompact(session.date)}</Link></td>
                        <td><span class={`badge ${session.cardio ? 'badge-cardio' : 'badge-primary'}`}>{session.templateName}</span></td>
                        <td>{session.cardio ? 'Cardio' : session.exercises.length}</td>
                        <td class="volume-hero">{session.cardio ? cardioSummary(session.cardio) : `${exercisesVolume(session.exercises, perSide).toLocaleString('sv-SE')} kg`}</td>
                        <td class="history-actions">
                          <button 
                            class="btn-remove" 
                            onClick={e => {
                              e.stopPropagation()
                              setDeleteDialog({ session })
                            }}
                            aria-label="Radera"
                          >
                            <svg width="20" height="20" viewBox="0 0 19 19">
                              <use href={icon('trash-icon')} />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          })}
        </div>

        {/* Session list - Mobile: Cards */}
        <div class="history-list-cards">
          {sortedMonthKeys.map(monthKey => {
            const sessionsInMonth = groupedSessions.get(monthKey)!
            const prevCounts = sortedMonthKeys.slice(0, sortedMonthKeys.indexOf(monthKey))
              .reduce((sum, mk) => sum + (groupedSessions.get(mk)?.length || 0), 0)
            
            const startIdx = prevCounts
            const monthSessions = sessionsInMonth.slice(0, Math.max(0, displayCount - startIdx))
            
            if (monthSessions.length === 0) return null
            
            return (
              <div key={monthKey} class="history-month-group-mobile">
                <h3 class="history-month-header">{monthKey}</h3>
                {monthSessions.map(session => (
                  <div key={session.id} class="history-card history-card-linked">
                    <div class="history-card-header">
                      {/* Länken täcker kortet: nås med tangentbord och skärmläsare, inte bara med klick */}
                      <Link href={`/history/${session.id}`} class="history-card-date history-card-link">{formatDateCompact(session.date)}</Link>
                      <span class={`badge ${session.cardio ? 'badge-cardio' : 'badge-primary'}`}>{session.templateName}</span>
                    </div>
                    <div class="history-card-body">
                      <span>{session.cardio ? 'Cardio' : `${session.exercises.length} ${session.exercises.length === 1 ? 'övning' : 'övningar'}`}</span>
                      <span class="history-card-volume tabular-nums">{session.cardio ? cardioSummary(session.cardio) : `${exercisesVolume(session.exercises, perSide).toLocaleString('sv-SE')} kg`}</span>
                    </div>
                  </div>
                ))}
              </div>
            )
          })}
        </div>

        {/* Load more */}
        {!allDisplayed && (
          <div class="mt">
            <Button variant="secondary" class="btn-block" onClick={loadMore}>
              Visa fler ({filteredSessions.length - displayCount} kvar)
            </Button>
          </div>
        )}
      </Card>

      {/* Delete confirmation dialog */}
      <DeleteDialog
        isOpen={deleteDialog !== null}
        onClose={() => setDeleteDialog(null)}
        onConfirm={() => deleteDialog && handleDelete(deleteDialog.session)}
        title="Radera pass"
        message={`Är du säker på att du vill radera pass "${deleteDialog?.session.templateName}" från ${formatDateShort(deleteDialog?.session.date || '')}?`}
      />

      {toasts}
    </div>
  )
}
