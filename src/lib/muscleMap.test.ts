import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { Exercise, Session, SetEntry } from '../models'
import { BODY_FIGURE } from '../data/bodyFigure'
import { getDB } from '../db/schema'
import { getWeeklyHardSetsPerMuscleGroup, muscleGroupForName } from '../services/dataService'
import { daysBackISO } from './date'
import { FIGURE_GROUPS, longestWait, muscleMap } from './muscleMap'

const TODAY = '2026-12-29'
let n = 0
const ex = (id: string, muscleGroup?: string): Exercise => ({ id, name: id, muscleGroup, createdAt: '' })
const sets = (count: number, extra: Partial<SetEntry> = {}): SetEntry[] => Array.from({ length: count }, () => ({ sets: 1, reps: 10, weight: 20, ...extra }))
const pass = (daysAgo: number, done: [string, SetEntry[]][], extra: Partial<Session> = {}): Session => ({
  id: `s${n++}`, date: daysBackISO(TODAY, daysAgo), templateId: 't', templateName: 'Pass', createdAt: '',
  exercises: done.map(([exerciseId, setEntries], order) => ({ exerciseId, exerciseName: `${exerciseId} då`, setEntries, order })), ...extra
})
const CATALOGUE = [ex('Bänk', 'Bröst'), ex('Snedbänk', 'Bröst'), ex('Curl', 'Biceps'), ex('Chins', 'Rygg'), ex('Hopprep', 'Kondition'), ex('Okänd')]
const map = (...sessions: Session[]) => muscleMap(sessions, CATALOGUE, TODAY)

describe('muscleMap', () => {
  it('sex dagar sedan räknas, sju gör det inte', () => {
    expect(map(pass(6, [['Bänk', sets(3)]]))).toMatchObject([{ muscleGroup: 'Bröst', sets: 3, daysSince: 6 }])
    expect(map(pass(7, [['Bänk', sets(3)]]))).toEqual([{ muscleGroup: 'Bröst', sets: 0, daysSince: 7, exercises: [] }])
  })

  it('pass i framtiden räknas inte alls', () => {
    expect(map(pass(-1, [['Bänk', sets(3)]]))).toEqual([])
    expect(map(pass(-1, [['Bänk', sets(3)]]), pass(9, [['Bänk', sets(1)]]))[0]).toMatchObject({ sets: 0, daysSince: 9 })
  })

  it('en rad per övning med summan, flest set först, och dagens namn på övningen', () => {
    const [chest] = map(
      pass(5, [['Bänk', sets(2)], ['Snedbänk', sets(3)], ['Bänk', sets(1)]]),
      pass(0, [['Bänk', sets(1, { sets: 3 })]])
    )
    expect(chest).toEqual({
      muscleGroup: 'Bröst', sets: 9, daysSince: 0,
      exercises: [{ id: 'Bänk', name: 'Bänk', sets: 6, linked: true }, { id: 'Snedbänk', name: 'Snedbänk', sets: 3, linked: true }]
    })
  })

  it('utan grupp eller borta ur katalogen blir Övrigt, som liksom Kondition bara finns med set', () => {
    expect(map(pass(1, [['Okänd', sets(1)], ['Raderad', sets(2)]]))).toEqual([{
      muscleGroup: 'Övrigt', sets: 3, daysSince: 1,
      exercises: [{ id: 'Raderad', name: 'Raderad då', sets: 2, linked: false }, { id: 'Okänd', name: 'Okänd', sets: 1, linked: true }]
    }])
    expect(map(pass(8, [['Okänd', sets(1)], ['Hopprep', sets(1)]]))).toEqual([])
  })

  it('flest set först, sedan längst väntan', () => {
    const groups = map(pass(9, [['Curl', sets(3)]]), pass(20, [['Chins', sets(3)]]), pass(1, [['Bänk', sets(1)]]))
    expect(groups.map(g => g.muscleGroup)).toEqual(['Bröst', 'Rygg', 'Biceps'])
  })

  it('tomt utan pass, med bara cardio och utan utförda set', () => {
    expect(map()).toEqual([])
    expect(map(pass(1, [], { templateId: 'cardio', cardio: { minutes: 30 } }), pass(1, [['Bänk', []]]))).toEqual([])
  })

  it('ger samma antal set som Statistik för samma sju dagar', async () => {
    const sessions = [0, 3, 6, 7, -1].map(d => pass(d, [['Bänk', sets(2, { sets: 2 })], ['Curl', sets(1, { warmup: true })], ['Okänd', sets(1)], ['Hopprep', sets(d + 2)]]))
    const db = await getDB()
    for (const e of CATALOGUE) await db.put('exercises', e)
    for (const s of sessions) await db.put('sessions', s)
    const byName = (list: { muscleGroup: string; sets: number }[]) => Object.fromEntries(list.map(g => [g.muscleGroup, g.sets]))
    expect(byName(map(...sessions))).toEqual(byName(await getWeeklyHardSetsPerMuscleGroup(daysBackISO(TODAY, 6))))
  })
})

describe('longestWait', () => {
  it('7 till 56 dagar, aldrig Övrigt', () => {
    expect(longestWait(map(pass(6, [['Bänk', sets(1)]]), pass(57, [['Curl', sets(1)]])))).toBeNull()
    expect(longestWait(map(pass(7, [['Bänk', sets(1)]]), pass(56, [['Curl', sets(1)]]), pass(57, [['Chins', sets(1)]])))?.muscleGroup).toBe('Biceps')
  })
})

describe('figuren', () => {
  it('varje muskel i kartan finns på figuren', () => {
    const slugs = new Set([...BODY_FIGURE.front, ...BODY_FIGURE.back].map(([slug]) => slug))
    expect(Object.keys(FIGURE_GROUPS).filter(slug => !slugs.has(slug))).toEqual([])
  })

  it('varje grupp i kartan är en av appens grupper', () => {
    const examples = ['Bänk', 'Militärpress', 'Bicepscurl hantel', 'Triceps pushdown', 'Handledscurl', 'Situps', 'Chins', 'Benböj', 'Marklyft']
    expect(new Set(Object.values(FIGURE_GROUPS))).toEqual(new Set(examples.map(muscleGroupForName)))
  })
})
