import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('./authService', () => ({}))

import { getDB, type TrainingPartner } from '../models'
import { createSession, exportAllData, findPartnerOf, getExerciseHistory, reopenSession, saveActiveWorkout, updateSession } from './dataService'
import { loadRememberedPartner, rememberPartner } from './partnerService'

const set = (weight: number) => ({ sets: 1, reps: 10, weight })
const partner: TrainingPartner = {
  name: 'Julia',
  exercises: [
    { exerciseId: 'squat', exerciseName: 'Benböj', planned: [set(40), set(40)], done: [set(40)] },
    { exerciseId: 'new-1', exerciseName: 'Ny övning', planned: [set(12)], done: [] }
  ]
}

beforeEach(async () => {
  const db = await getDB()
  for (const store of ['settings', 'sessions', 'exerciseHistory', 'activeWorkout'] as const) await db.clear(store)
})

it('minns namn och vikter per övning, bara för samma konto och aldrig i exporten', async () => {
  await rememberPartner(partner, name => name === 'Ny övning' ? 'skapad' : undefined)
  expect(await loadRememberedPartner()).toEqual({ name: 'Julia', last: { squat: { sets: 2, reps: 10, weight: 40 }, skapad: { sets: 1, reps: 10, weight: 12 } } })
  expect(await exportAllData()).not.toContain('Julia')
  // En annan partner ärver inte vikterna
  await rememberPartner({ name: 'Bo', exercises: [partner.exercises[0]] }, () => undefined)
  expect(Object.keys((await loadRememberedPartner())?.last ?? {})).toEqual(['squat'])
  await (await getDB()).put('settings', { key: 'owner-uid', value: 'någon annan' })
  expect(await loadRememberedPartner()).toBeNull()
})

it('partnerns set följer det slutförda utkastet, aldrig passet, historiken eller exporten', async () => {
  const own = [{ exerciseId: 'squat', exerciseName: 'Benböj', setEntries: [set(60)] }]
  await saveActiveWorkout({ date: '2026-07-30', templateId: 'custom', templateName: 'Fritt pass', startTime: 'x', exercises: own.map(e => ({ ...e, order: 0 })), partner })
  const session = await createSession('2026-07-30', 'custom', 'Fritt pass', own)
  expect((await findPartnerOf(session.id))?.exercises.map(e => e.exerciseId)).toEqual(['squat'])
  expect(await findPartnerOf('annat')).toBeNull()
  expect(session).not.toHaveProperty('partner')
  expect((await getExerciseHistory('squat')).flatMap(h => h.setEntries.map(s => s.weight))).toEqual([60])
  expect(await exportAllData()).not.toContain('Julia')
  // Redigeringen stänger "Fortsätt passet", men partnerns set går fortfarande att skicka
  await updateSession(session.id, { date: '2026-07-29' })
  expect((await findPartnerOf(session.id))?.name).toBe('Julia')
})

it('partnern är med när passet öppnas igen', async () => {
  await saveActiveWorkout({ date: '2026-07-30', templateId: 'custom', templateName: 'Fritt pass', startTime: 'x', exercises: [], partner })
  const session = await createSession('2026-07-30', 'custom', 'Fritt pass', [{ exerciseId: 'squat', exerciseName: 'Benböj', setEntries: [set(60)] }])
  await reopenSession(session.id)
  expect((await (await getDB()).get('activeWorkout', 'current'))?.partner?.name).toBe('Julia')
})
