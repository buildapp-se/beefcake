import { describe, expect, it } from 'vitest'
import type { Exercise, Session, SetEntry } from '../models'
import { chooseRecapYear, elephants, recapYearForHome, recapYears, sessionsInYear, yearRecap } from './yearRecap'

const TODAY = '2026-12-29'
let n = 0
const ex = (id: string, extra: Partial<Exercise> = {}): Exercise => ({ id, name: id, muscleGroup: 'Bröst', createdAt: '', ...extra })
const set = (weight: number, reps: number, extra: Partial<SetEntry> = {}): SetEntry => ({ sets: 1, weight, reps, ...extra })
const pass = (date: string, exercises: Record<string, SetEntry[]> = { A: [set(10, 10)] }, extra: Partial<Session> = {}): Session => ({
  id: `s${n++}`, date, templateId: 't', templateName: 'Pass', createdAt: `${date}T10:00:00Z`,
  exercises: Object.entries(exercises).map(([id, setEntries], order) => ({ exerciseId: id, exerciseName: `${id} gammalt namn`, setEntries, order })), ...extra
})
const cardio = (date: string, minutes = 30, km?: number) => pass(date, {}, { templateId: 'cardio', cardio: { minutes, km } })
const recap = (sessions: Session[], exercises = [ex('A'), ex('B')], year = 2026, today = TODAY) => yearRecap(year, sessions, exercises, today)

describe('summor', () => {
  it('räknar sets som flera set och ensidiga övningar dubbelt i volym, inte i reps', () => {
    const r = recap([pass('2026-03-01', { A: [set(20, 12, { sets: 3 })], B: [set(10, 10)] })], [ex('A'), ex('B', { perSide: true })])
    expect(r).toMatchObject({ workouts: 1, days: 1, sets: 4, reps: 46, volume: 720 + 200 })
  })

  it('utelämnar framtida pass och andra år', () => {
    const sessions = [pass('2025-12-31'), pass('2026-01-01'), pass('2026-12-29'), pass('2026-12-30'), pass('2027-01-01')]
    expect(recap(sessions).workouts).toBe(2)
    expect(sessionsInYear(sessions, 2027, TODAY)).toEqual([])
    expect(recapYears(sessions, TODAY)).toEqual([2026, 2025])
  })

  it('bara cardio: minuter och km, inga lyft, ingen kedja', () => {
    const r = recap([cardio('2026-02-01', 45, 3.2), cardio('2026-02-02', 30)])
    expect(r).toMatchObject({ workouts: 2, sets: 0, volume: 0, cardio: { workouts: 2, minutes: 75, km: 3.2 }, chain: null, growth: [], mostTrained: [], groups: null, previous: null })
    expect(recap([pass('2026-02-01')]).cardio).toBeNull()
  })

  it('pass per månad', () => {
    expect(recap([pass('2026-01-31'), pass('2026-03-01'), pass('2026-03-01')]).months).toEqual([1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })
})

describe('längsta kedjan', () => {
  it('klipps vid årsskiftet', () => {
    const r = recap(['2025-12-28', '2025-12-30', '2026-01-01', '2026-01-03'].map(d => pass(d)))
    expect(r.chain).toEqual({ streak: 2, level: 2, startDate: '2026-01-01', endDate: '2026-01-03' })
  })

  it('cardio håller ihop kedjan men räknas inte i längden', () => {
    const r = recap([pass('2026-05-01'), cardio('2026-05-04'), pass('2026-05-07'), pass('2026-06-01')])
    expect(r.chain).toMatchObject({ streak: 2, startDate: '2026-05-01', endDate: '2026-05-07' })
  })

  it('den senaste vid lika, och fyra dagars glapp bryter', () => {
    expect(recap(['2026-05-01', '2026-05-04', '2026-05-08', '2026-05-09'].map(d => pass(d))).chain)
      .toMatchObject({ streak: 2, startDate: '2026-05-08', endDate: '2026-05-09' })
  })
})

describe('så växte dina lyft', () => {
  const three = (sets: SetEntry[][], extra: Partial<Session>[] = []) =>
    sets.map((s, i) => pass(`2026-0${i + 1}-10`, { A: s }, extra[i]))

  it('bästa setet första gången mot årets bästa', () => {
    const [g] = recap(three([[set(50, 8), set(60, 8)], [set(60, 10)], [set(55, 8)]])).growth
    expect(g).toMatchObject({ id: 'A', name: 'A', from: { weight: 60, reps: 8, date: '2026-01-10' }, to: { weight: 60, reps: 10, date: '2026-02-10' }, gain: 0.0526 })
  })

  it('kräver tre olika datum', () => {
    const sessions = three([[set(60, 8)], [set(60, 10)]])
    expect(recap(sessions).growth).toEqual([])
    expect(recap([...sessions, pass('2026-02-10', { A: [set(60, 10)] })]).growth).toEqual([])
  })

  it('hoppar över uppvärmning, över tio reps och utebliven ökning', () => {
    expect(recap(three([[set(20, 8, { warmup: true }), set(60, 8)], [set(60, 8)], [set(90, 1, { warmup: true }), set(60, 15)]])).growth).toEqual([])
  })

  it('ett pass kört lättare är ingen startpunkt', () => {
    const [g] = recap(three([[set(40, 8)], [set(60, 8)], [set(62.5, 8)]], [{ level: 0.7 }])).growth
    expect(g.from).toMatchObject({ weight: 60, date: '2026-02-10' })
  })

  it('utelämnar en övning som mest körs utan vikt', () => {
    expect(recap(three([[set(16, 10), set(0, 10, { sets: 3 })], [set(0, 10)], [set(70, 10)]])).growth).toEqual([])
  })

  it.each(['bodyweight', 'time', 'distance'] as const)('utelämnar %s', kind => {
    expect(recap(three([[set(5, 8)], [set(70, 8)], [set(70, 8)]]), [ex('A', { kind })]).growth).toEqual([])
  })
})

describe('mest tränat och muskelgrupper', () => {
  it('lika antal dagar avgörs av set och sedan namn, och övningen heter som i katalogen', () => {
    const sessions = [pass('2026-01-01', { C: [set(1, 1)], B: [set(1, 1)], A: [set(1, 1)], D: [set(1, 1, { sets: 2 })] })]
    const top = recap(sessions, [ex('A', { name: 'Ö' }), ex('B', { name: 'Å' }), ex('D')]).mostTrained
    expect(top.map(t => [t.name, t.linked])).toEqual([['D', true], ['C gammalt namn', false], ['Å', true]])
  })

  it('mest och minst i set, utan Övrigt och Kondition', () => {
    const sessions = [pass('2026-01-01', { A: [set(1, 1, { sets: 5 })], B: [set(1, 1, { sets: 2 })], C: [set(1, 1)], D: [set(0, 1)] })]
    const catalogue = [ex('A'), ex('B', { muscleGroup: 'Ben' }), ex('C', { muscleGroup: undefined }), ex('D', { muscleGroup: 'Kondition' })]
    expect(recap(sessions, catalogue).groups).toEqual({ most: { name: 'Bröst', sets: 5 }, least: { name: 'Ben', sets: 2 } })
    expect(recap(sessions, [ex('A')]).groups).toBeNull()
  })
})

describe('mot förra året', () => {
  it('pågående år jämförs till och med samma datum, avslutade hela', () => {
    const sessions = [pass('2024-12-31'), pass('2025-06-01'), pass('2025-06-02'), pass('2026-05-01')]
    expect(recap(sessions, undefined, 2026, '2026-06-01').previous?.workouts).toBe(1)
    expect(recap(sessions, undefined, 2025, '2026-06-01').previous?.workouts).toBe(1)
    expect(recap(sessions, undefined, 2026, '2026-05-01').previous).toBeNull()
  })

  it('29 februari', () => {
    const sessions = ['2027-02-28', '2027-03-01', '2028-02-28', '2028-02-29', '2029-02-28'].map(d => pass(d))
    expect(recap(sessions, undefined, 2028, '2028-02-29').previous?.workouts).toBe(1)
    expect(recap(sessions, undefined, 2029, '2029-02-28').previous?.workouts).toBe(1)
  })
})

it('raden på Hem visas 15 december till 31 januari', () => {
  expect(['2026-12-14', '2026-12-15', '2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01'].map(recapYearForHome))
    .toEqual([null, 2026, 2026, 2026, 2026, null])
})

it('valt år, annars förvalet, annars det senaste med pass', () => {
  expect(chooseRecapYear('2025', [2026, 2025], TODAY)).toBe(2025)
  expect(chooseRecapYear('2019', [2026, 2025], TODAY)).toBe(2026)
  expect(chooseRecapYear('abc', [2026, 2025], TODAY)).toBe(2026)
  expect(chooseRecapYear(null, [2027, 2026], '2027-01-10')).toBe(2026)
  expect(chooseRecapYear(null, [2027], '2027-01-10')).toBe(2027)
  expect(chooseRecapYear(null, [2027, 2026], '2027-02-10')).toBe(2027)
  expect(chooseRecapYear(null, [2024], TODAY)).toBe(2024)
  expect(chooseRecapYear(null, [], TODAY)).toBeNull()
})

it('elefanter: en decimal under tio, hela från tio, ingen under sex ton', () => {
  expect([5999, 6000, 15_000, 59_900, 250_465].map(elephants)).toEqual([null, 1, 2.5, 10, 42])
})
