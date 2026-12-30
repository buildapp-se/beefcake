import { describe, expect, it } from 'vitest'
import type { Exercise } from '../models'
import { alreadyMet, canHaveGoal, goalProgress, goalsReachedIn, goalSuggestions, groupByExercise, nextGoal, reachedOn, type GoalRow } from './goals'

const TODAY = '2026-07-30'
type S = GoalRow['setEntries'][number]
const set = (weight: number, reps: number, extra: Partial<S> = {}): S => ({ weight, reps, sets: 1, ...extra })
const row = (date: string, ...setEntries: S[]): GoalRow => ({ date, setEntries })
const ex = (id: string, extra: Partial<Exercise> = {}): Exercise => ({ id, name: id, createdAt: '', ...extra })
const goal = { weight: 80, reps: 10, since: '2026-07-01' }
const next = (weight: number, reps = 10, extra: Partial<Exercise> = {}) => nextGoal(ex('A', extra), [row('2026-07-20', set(weight, reps))], TODAY)?.goal

describe('nextGoal', () => {
  it('nästa jämna vikt, högst 15 % tyngre, annars ett mindre steg', () => {
    expect(next(70)).toEqual({ weight: 80, reps: 10 })
    expect(next(60)).toEqual({ weight: 65, reps: 10 })
    expect(next(25)).toEqual({ weight: 27.5, reps: 10 })
    expect(next(18.75, 12)).toEqual({ weight: 20, reps: 12 })
    expect(next(5, 12, { name: 'Axlar sidolyft hantlar' })).toEqual({ weight: 6, reps: 12 })
    expect(next(5, 12, { equipment: 'skivstång' })).toEqual({ weight: 7.5, reps: 12 })
  })
  it('testsetets reps är inte dina vanliga', () => {
    expect(nextGoal(ex('A'), [row('2026-07-20', set(70, 10), set(70, 14, { calibration: true }))], TODAY)?.goal.reps).toBe(10)
    expect(nextGoal(ex('A'), [row('2026-07-20', set(70, 14, { calibration: true }))], TODAY)?.goal.reps).toBe(14)
  })
  it('utan pass på tolv veckor räknas den äldre historiken, utan viktset finns inget', () => {
    expect(nextGoal(ex('A'), [row('2024-01-01', set(70, 10))], TODAY)?.goal.weight).toBe(80)
    expect(nextGoal(ex('A'), [row('2024-01-01', set(100, 10)), row('2026-07-20', set(70, 10))], TODAY)?.goal.weight).toBe(80)
    expect(nextGoal(ex('A'), [row('2026-07-20', set(0, 10), set(70, 5, { warmup: true }))], TODAY)).toBeNull()
  })
})

describe('reachedOn', () => {
  it('kräver både vikt och reps, och ger första dagen', () => {
    expect(reachedOn([row('2026-07-28', set(80, 10)), row('2026-07-20', set(82.5, 10)), row('2026-07-10', set(80, 9), set(75, 12))], goal, TODAY)).toBe('2026-07-20')
  })
  it('räknar inte uppvärmning, framtiden eller ett äldre bästa', () => {
    expect(reachedOn([row('2026-07-20', set(80, 10, { warmup: true })), row('2026-07-31', set(80, 10)), row('2026-04-07', set(80, 10))], goal, TODAY)).toBeNull()
  })
  it('ett pass från i går som loggas efter att målet satts räknas', () => {
    expect(reachedOn([row('2026-06-30', set(80, 10))], goal, TODAY)).toBe('2026-06-30')
  })
  it('utan passet är målet öppet igen', () => {
    const rows = [row('2026-07-10', set(70, 10)), row('2026-07-28', set(80, 10))]
    expect(goalProgress(rows, goal, TODAY)).toMatchObject({ reached: '2026-07-28', percent: 100, left: '' })
    expect(goalProgress(rows.slice(0, 1), goal, TODAY)).toMatchObject({ reached: null, left: '10 kg kvar' })
  })
})

describe('goalProgress', () => {
  const at = (...sets: S[]) => goalProgress([row('2026-07-10', ...sets)], goal, TODAY)
  it('säger vad som saknas: kilo, reps eller båda', () => {
    expect(at(set(70, 10), set(75, 5))).toMatchObject({ best: { weight: 70, reps: 10 }, left: '10 kg kvar' })
    expect(at(set(70, 10), set(82.5, 6))).toMatchObject({ best: { weight: 82.5, reps: 6 }, left: '4 reps kvar på 80 kg' })
    expect(at(set(80, 9)).left).toBe('1 rep kvar på 80 kg')
    expect(at(set(75, 5)).left).toBe('5 kg och 5 reps kvar')
  })
  it('ett lätt set med många reps är inte ditt bästa', () => {
    expect(at(set(20, 12), set(75, 9))).toMatchObject({ best: { weight: 75, reps: 9 }, left: '5 kg och 1 rep kvar' })
    expect(at(set(77.5, 10), set(80, 1))).toMatchObject({ best: { weight: 77.5, reps: 10 }, left: '2,5 kg kvar' })
    expect(goalProgress([row('2026-07-10', set(18, 10), set(18, 12))], { weight: 20, reps: 12, since: '2026-07-01' }, TODAY).left).toBe('2 kg kvar')
  })
  it('stapeln följer styrkan, 12 reps räknas som tio, och når aldrig 100 i förtid', () => {
    expect(at(set(70, 10)).percent).toBeCloseTo(87.5)
    expect(goalProgress([row('2026-07-10', set(18, 12))], { weight: 20, reps: 12, since: '2026-07-01' }, TODAY).percent).toBeCloseTo(90)
    expect(at(set(79, 15)).percent).toBeLessThanOrEqual(99)
    expect(at(set(100, 9)).percent).toBe(99)
  })
  it('startläget ligger fast när tiden går', () => {
    const rows = [row('2026-06-20', set(70, 10))]
    expect(goalProgress(rows, goal, '2027-06-01').percent).toBeCloseTo(87.5)
  })
  it('utan set är stapeln tom', () => {
    expect(goalProgress([], goal, TODAY)).toEqual({ reached: null, best: null, percent: 0, left: '' })
  })
})

describe('goalsReachedIn', () => {
  const session = { date: '2026-07-20', exercises: [{ exerciseId: 'A', setEntries: [set(80, 10)] }, { exerciseId: 'B', setEntries: [set(80, 10)] }] }
  const names = (earlier: (GoalRow & { exerciseId: string })[]) => goalsReachedIn(session, [ex('A', { goal }), ex('B'), ex('C', { goal })], earlier, TODAY).map(g => g.exercise.id)
  it('bara mål som passet är först med', () => {
    expect(names([])).toEqual(['A'])
    expect(names([{ exerciseId: 'A', ...row('2026-07-10', set(80, 10)) }])).toEqual([])
    expect(names([{ exerciseId: 'A', ...row('2026-07-25', set(80, 10)) }])).toEqual(['A'])
  })
})

describe('alreadyMet', () => {
  it('de senaste tolv veckorna, inte äldre', () => {
    expect(alreadyMet([row('2026-05-07', set(80, 10))], { weight: 80, reps: 10 }, TODAY)).toBe('2026-05-07')
    expect(alreadyMet([row('2026-05-06', set(80, 10))], { weight: 80, reps: 10 }, TODAY)).toBeNull()
  })
})

describe('goalSuggestions', () => {
  const days = (n: number, weight: number, extra: Partial<S> = {}) => Array.from({ length: n }, (_, i) => row(`2026-07-${10 + i}`, set(weight, 10, extra)))
  const names = (exercises: Exercise[], rows: Record<string, GoalRow[]>) => goalSuggestions(exercises, new Map(Object.entries(rows)), TODAY).map(s => s.exercise.id)
  it('flest träningsdagar först, sedan tyngst, högst tre', () => {
    expect(names([ex('A'), ex('B'), ex('C'), ex('D')], { A: days(3, 50), B: days(5, 20), C: days(3, 90), D: days(3, 10) })).toEqual(['B', 'C', 'A'])
  })
  it('tre olika dagar på åtta veckor, och inget mål redan', () => {
    expect(names([ex('A'), ex('B'), ex('C')], {
      A: [...days(2, 50), row('2026-07-10', set(50, 10))],
      B: [...days(2, 50), row('2026-06-04', set(50, 10))],
      C: [...days(2, 50), row('2026-06-03', set(50, 10))]
    })).toEqual(['B'])
    expect(names([ex('A', { goal })], { A: days(4, 50) })).toEqual([])
  })
  it('inte kroppsvikt, tid, distans eller det som mest körs på 0 kg', () => {
    const rows = { A: days(4, 70), B: days(4, 70), C: days(4, 70), D: [row('2026-07-01', set(70, 10)), ...days(3, 0)] }
    expect(names([ex('A', { kind: 'bodyweight' }), ex('B', { kind: 'time' }), ex('C', { kind: 'distance' }), ex('D')], rows)).toEqual([])
    expect(canHaveGoal(ex('A', { kind: 'weight' }), [], TODAY)).toBe(true)
  })
})

it('groupByExercise', () => {
  expect(groupByExercise([{ exerciseId: 'A', n: 1 }, { exerciseId: 'B', n: 2 }, { exerciseId: 'A', n: 3 }]).get('A')?.map(r => r.n)).toEqual([1, 3])
})
