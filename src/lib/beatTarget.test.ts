import { describe, expect, it } from 'vitest'
import { beatTarget, beatTargetText, bestReps, winOf, type BeatContext } from './beatTarget'

type S = { weight: number; reps: number; completed?: boolean; type?: string; warmup?: boolean; calibration?: boolean }
const set = (weight: number, reps: number, extra: Partial<S> = {}): S => ({ weight, reps, ...extra })
const done = (weight: number, reps: number, extra: Partial<S> = {}) => set(weight, reps, { completed: true, ...extra })
const row = (date: string, ...setEntries: S[]) => ({ date, setEntries })
const ctx = (rows: BeatContext['rows'], extra: Partial<BeatContext> = {}): BeatContext => ({ rows, date: '2026-07-30', ...extra })

const june = ctx([row('2026-06-10', set(60, 10), set(50, 12))])
const text = (s: S, c: BeatContext, today: S[] = [s]) => beatTargetText(beatTarget(s, today, c))

describe('bestReps', () => {
  it('räknar vikten eller tyngre, utan uppvärmning och rader med noll reps', () => {
    const rows = [row('2026-06-01', set(60, 8), set(62.5, 9), set(50, 20), set(70, 30, { warmup: true }), set(80, 0))]
    expect(bestReps(rows, 60, '', '2026-07-01')).toBe(9)
    expect(bestReps(rows, 70, '', '2026-07-01')).toBe(0)
  })
})

describe('beatTarget', () => {
  it('målet är en rep mer än bästa på vikten eller tyngre', () => {
    expect(text(set(60, 10), june)).toBe('11 reps slår ditt bästa på 12 veckor')
    expect(text(set(60, 14), june)).toBe('11 reps slår ditt bästa på 12 veckor')
    expect(beatTargetText(beatTarget(set(60, 10), [], june), true)).toBe('11 reps per sida slår ditt bästa på 12 veckor')
  })
  it('visas från tre reps bort, inte fyra', () => {
    expect(text(set(60, 8), june)).not.toBe('')
    expect(text(set(60, 7), june)).toBe('')
  })
  it('tyngre än allt i fönstret', () => {
    expect(text(set(62.5, 10), june)).toBe('62,5 kg är tyngst på 12 veckor')
  })
  it('fönstret är 84 dagar, och senare pass räknas inte', () => {
    expect(beatTarget(set(60, 10), [], ctx([row('2026-05-07', set(60, 10))])).state).toBe('target')
    expect(beatTarget(set(60, 10), [], ctx([row('2026-05-06', set(60, 10))])).state).toBe('none')
    expect(beatTarget(set(60, 10), [], ctx([row('2026-07-31', set(60, 10))])).state).toBe('none')
    expect(text(set(60, 10), ctx([row('2026-07-20', set(60, 9)), row('2026-07-31', set(60, 12))]))).toMatch(/^10 reps/)
  })
  it('slaget i dag ligger kvar för nästa set utan att målet höjs', () => {
    const won = done(60, 11)
    expect(text(set(60, 10), ctx([...june.rows, row('2024-01-01', set(60, 11))]), [won, set(60, 10)])).toBe('Ditt bästa på 12 veckor: 60 kg × 11')
    expect(text(set(60, 10), june, [won, set(60, 10)])).toBe('Ditt bästa någonsin: 60 kg × 11')
  })
  it('ett tungt set med få reps slår inte målet på en lättare vikt', () => {
    expect(text(set(60, 10), june, [done(62.5, 8), set(60, 10)])).toBe('11 reps slår ditt bästa på 12 veckor')
  })
  it('ett klart set som inte vann har inget mål', () => {
    expect(text(done(60, 10), june)).toBe('')
  })
  it('tiger för uppvärmning, testset, tid, distans, 0 kg och ett lättare pass', () => {
    expect(text(set(60, 10, { type: 'warmup' }), june)).toBe('')
    expect(text(set(60, 10, { calibration: true }), june)).toBe('')
    for (const kind of ['time', 'distance'] as const) expect(text(set(60, 10), { ...june, kind })).toBe('')
    expect(text(set(0, 10), june)).toBe('')
    for (const dayLoad of [0.7, 0.8, 0.9] as const) expect(text(set(60, 10), { ...june, dayLoad })).toBe('')
    for (const dayLoad of [1, 'step'] as const) expect(text(set(60, 10), { ...june, dayLoad })).not.toBe('')
  })
  it('tiger för en vikt långt under allt du kört, men inte för en lätt dag du brukar köra', () => {
    const light = ctx([row('2026-06-10', set(60, 12)), row('2026-06-12', set(40, 15))])
    expect(text(set(20, 13), june)).toBe('')
    expect(winOf(done(20, 13), [], june)).toBeNull()
    expect(text(set(47.5, 12), ctx([row('2026-06-10', set(60, 10))]))).toBe('')
    expect(text(set(48, 10), ctx([row('2026-06-10', set(60, 10))]))).toBe('11 reps slår ditt bästa på 12 veckor')
    expect(text(set(40, 15), light)).toBe('16 reps slår ditt bästa på 12 veckor')
  })
  it('utan historik, utan datum och med bara nollrader finns inget att slå', () => {
    expect(text(set(60, 10), ctx([]))).toBe('')
    expect(text(set(60, 10), { ...june, date: '' })).toBe('')
    expect(text(set(60, 10), ctx([row('2026-07-01', set(60, 0))]))).toBe('')
  })
  it('kroppsvikt räknar 0 kg men säger aldrig någonsin', () => {
    const chins = ctx([row('2026-07-01', set(0, 11))], { kind: 'bodyweight' })
    expect(text(set(0, 10), chins)).toBe('12 reps slår ditt bästa på 12 veckor')
    expect(text(set(0, 10), chins, [done(0, 12), set(0, 10)])).toBe('Ditt bästa på 12 veckor: 12 reps')
  })
})

describe('winOf', () => {
  it('lika många reps är ingen vinst', () => {
    expect(winOf(done(60, 10), [], june)).toBeNull()
    expect(winOf(done(60, 11), [], june)).toEqual({ weight: 60, reps: 11, ever: true })
    expect(winOf(done(62.5, 3), [], june)).toEqual({ weight: 62.5, reps: 3, ever: true })
  })
  it('någonsin gäller också senare pass, när passet loggas i efterhand', () => {
    const late = ctx([...june.rows, row('2026-08-15', set(60, 20))])
    expect(winOf(done(60, 11), [], late)).toEqual({ weight: 60, reps: 11, ever: false })
  })
  it('bara första setet på samma reps vinner, ett bättre vinner igen', () => {
    expect(winOf(done(60, 11), [done(60, 11)], june)).toBeNull()
    expect(winOf(done(60, 12), [done(60, 11)], june)?.reps).toBe(12)
    // Obockat och lättare hindrar inte
    expect(winOf(done(60, 11), [set(60, 12), done(50, 15)], june)?.reps).toBe(11)
  })
})
