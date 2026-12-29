import { describe, expect, it } from 'vitest'
import { durationMinutes, formatDuration, previousSameProgram, sessionRecords, volumeChange, windowRecords } from './sessionSummary'

function session(id: string, date: string, templateName: string, sets: [number, number][], extra: Record<string, unknown> = {}) {
  return {
    id, date, templateId: 't1', templateName, createdAt: `${date}T10:00:00.000Z`,
    exercises: [{ exerciseId: 'squat', exerciseName: 'Benböj', setEntries: sets.map(([weight, reps]) => ({ sets: 1, weight, reps })) }],
    ...extra
  }
}

describe('previousSameProgram', () => {
  const today = session('c', '2026-12-02', 'Ben', [[100, 5]])
  it('tar senaste tidigare passet med samma program, inte ett senare och inte ett annat program', () => {
    const all = [session('a', '2026-11-20', 'Ben', [[90, 5]]), session('b', '2026-11-27', 'ben ', [[95, 5]]), today, session('d', '2026-12-05', 'Ben', [[105, 5]]), session('e', '2026-12-01', 'Rygg', [[60, 8]])]
    expect(previousSameProgram(today, all)?.id).toBe('b')
  })
  it('samma dag avgörs på createdAt', () => {
    const earlier = { ...session('a', '2026-12-02', 'Ben', [[90, 5]]), createdAt: '2026-12-02T07:00:00.000Z' }
    const later = { ...session('z', '2026-12-02', 'Ben', [[90, 5]]), createdAt: '2026-12-02T19:00:00.000Z' }
    expect(previousSameProgram(today, [later, earlier, today])?.id).toBe('a')
  })
  it('inget tidigare pass, fritt pass och cardio ger null', () => {
    expect(previousSameProgram(today, [today])).toBeNull()
    expect(previousSameProgram({ ...today, templateId: 'custom' }, [session('a', '2026-11-20', 'Ben', [[90, 5]]), today])).toBeNull()
    expect(previousSameProgram(today, [session('a', '2026-11-20', 'Ben', [], { cardio: { minutes: 30 } }), today])).toBeNull()
  })
})

describe('volumeChange', () => {
  it('är dagens volym minus förra gångens', () => {
    expect(volumeChange(session('c', '2026-12-02', 'Ben', [[100, 5], [100, 5]]), session('a', '2026-11-20', 'Ben', [[90, 5], [90, 5]]), new Set())).toBe(100)
    expect(volumeChange(session('c', '2026-12-02', 'Ben', [[80, 5]]), session('a', '2026-11-20', 'Ben', [[90, 5]]), new Set())).toBe(-50)
  })
})

describe('sessionRecords', () => {
  const earlier = [{ exerciseId: 'squat', setEntries: [{ weight: 100, reps: 5 }, { weight: 90, reps: 8 }] }]
  it('tyngre set är ett rekord, och det tyngsta rekordsetet visas', () => {
    expect(sessionRecords(session('c', '2026-12-02', 'Ben', [[100, 5], [102.5, 3], [102.5, 4]]), earlier))
      .toEqual([{ exerciseId: 'squat', exerciseName: 'Benböj', weight: 102.5, reps: 4 }])
  })
  it('fler reps på samma vikt är ett rekord genom e1RM', () => {
    expect(sessionRecords(session('c', '2026-12-02', 'Ben', [[100, 6]]), earlier)).toHaveLength(1)
  })
  it('samma som förut, kroppsvikt (0 kg) och en övning utan historik är inga rekord', () => {
    expect(sessionRecords(session('c', '2026-12-02', 'Ben', [[100, 5], [0, 20]]), earlier)).toEqual([])
    expect(sessionRecords(session('c', '2026-12-02', 'Ben', [[200, 5]]), [])).toEqual([])
  })
})

describe('windowRecords', () => {
  const none = () => undefined
  const earlier = [
    { exerciseId: 'squat', date: '2026-11-20', setEntries: [{ weight: 100, reps: 10 }] },
    { exerciseId: 'squat', date: '2025-01-01', setEntries: [{ weight: 110, reps: 12 }] }
  ]
  it('bästa på tolv veckor, med det tyngsta setet som vann', () => {
    expect(windowRecords(session('c', '2026-12-02', 'Ben', [[100, 11], [102.5, 6], [90, 10]]), earlier, [], none))
      .toEqual([{ exerciseId: 'squat', exerciseName: 'Benböj', weight: 102.5, reps: 6 }])
  })
  it('lika bra, redan rekord och ett lättare pass ger ingen rad', () => {
    expect(windowRecords(session('c', '2026-12-02', 'Ben', [[100, 10]]), earlier, [], none)).toEqual([])
    const won = session('c', '2026-12-02', 'Ben', [[100, 11]])
    expect(windowRecords(won, earlier, [{ exerciseId: 'squat', exerciseName: 'Benböj', weight: 100, reps: 11 }], none)).toEqual([])
    expect(windowRecords({ ...won, level: 0.8 }, earlier, [], none)).toEqual([])
  })
})

describe('durationMinutes', () => {
  const start = '2026-12-02T17:00:00.000Z'
  const end = (min: number) => Date.parse(start) + min * 60_000
  it('hela minuter från start till slut', () => {
    expect(durationMinutes(start, end(52.4), '2026-12-02', '2026-12-02')).toBe(52)
    expect(durationMinutes(start, end(1), '2026-12-02', '2026-12-02')).toBe(1)
    expect(durationMinutes(start, end(360), '2026-12-02', '2026-12-02')).toBe(360)
  })
  it('ett pass över midnatt, daterat dagen det startade, får sin längd', () => {
    const late = new Date(2026, 11, 31, 23, 20).toISOString()
    expect(durationMinutes(late, new Date(2027, 0, 1, 0, 30).getTime(), '2026-12-31', '2027-01-01')).toBe(70)
  })
  it('sparas inte för ett pass loggat i efterhand, under en minut, över sex timmar eller med trasig starttid', () => {
    expect(durationMinutes(start, end(52), '2026-11-30', '2026-12-02')).toBeUndefined()
    expect(durationMinutes(start, end(0.2), '2026-12-02', '2026-12-02')).toBeUndefined()
    expect(durationMinutes(start, end(361), '2026-12-02', '2026-12-02')).toBeUndefined()
    expect(durationMinutes('', end(30), '2026-12-02', '2026-12-02')).toBeUndefined()
  })
})

describe('formatDuration', () => {
  it('minuter, hela timmar och timmar med minuter', () => {
    expect(formatDuration(52)).toBe('52 min')
    expect(formatDuration(60)).toBe('1 h')
    expect(formatDuration(65)).toBe('1 h 5 min')
  })
})
