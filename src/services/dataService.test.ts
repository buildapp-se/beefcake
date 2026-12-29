import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

// En utvecklares .env.local ska inte få testet att synka mot molnet.
vi.mock('./cloudSyncService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cloudSyncService')>()),
  syncSnapshot: async () => {},
}))

import { canReopenSession, reopenSession, getActiveWorkout, backfillExerciseMeta, createCardioSession, createSession, createTemplate, deleteSession, exportSessionsCSV, deleteTemplate, getAllSessions, getAllTemplates, getExerciseHistory, getSession, restoreSession, saveActiveWorkout, clearActiveWorkout, getResumableWorkout, isDraftTakenElsewhere, updateSession, updateTemplate, getEstimated1RM, muscleGroupForName } from './dataService'
import { draftFromOtherTab, writeDraftBackup } from '../lib/draftBackup'
import { getDB } from '../models'
import type { Template } from '../models'

describe('restoreSession', () => {
  it('skriver tillbaka ett raderat pass med samma id, inklusive exerciseHistory', async () => {
    const session = await createSession('2026-10-20', 'tpl-ben', 'Ben', [
      { exerciseId: 'ex-benboj', exerciseName: 'Benböj', setEntries: [{ sets: 3, reps: 5, weight: 100 }] }
    ])

    await deleteSession(session.id)
    expect(await getSession(session.id)).toBeUndefined()
    expect(await getExerciseHistory('ex-benboj')).toHaveLength(0)

    await restoreSession(session)

    const restored = await getSession(session.id)
    expect(restored).toBeDefined()
    expect(restored?.date).toBe('2026-10-20')
    expect(restored?.templateName).toBe('Ben')
    expect(restored?.exercises).toHaveLength(1)
    expect(await getAllSessions()).toHaveLength(1)
    const history = await getExerciseHistory('ex-benboj')
    expect(history).toHaveLength(1)
    expect(history[0].sessionId).toBe(session.id)
    expect(history[0].id).toBe(`${session.id}-0`)
    expect(history[0].volume).toBe(1500)
  })

  it('behåller cardio-fältet på ett återställt cardiopass', async () => {
    const session = await createSession('2026-10-21', 'cardio', 'Löpning', [])
    const cardioSession = { ...session, cardio: { minutes: 30, km: 5 } }

    await deleteSession(session.id)
    await restoreSession(cardioSession)

    const restored = await getSession(session.id)
    expect(restored?.cardio).toEqual({ minutes: 30, km: 5 })
  })
})

describe('exportSessionsCSV (OWASP 2026-11-24, A03)', () => {
  it('neutraliserar formler och dubblar citattecken i textceller', async () => {
    await createSession('2026-10-22', 'tpl-x', '=HYPERLINK("http://x")', [
      { exerciseId: 'ex-x', exerciseName: '+1 "rodd"', setEntries: [{ sets: 1, reps: 1, weight: 10 }] }
    ])
    const line = (await exportSessionsCSV()).split('\n').find(l => l.startsWith('2026-10-22'))
    expect(line).toBe(`2026-10-22;"'=HYPERLINK(""http://x"")";"'+1 ""rodd""";1;1;10;10`)
  })

  it('rör inte ett namn där tecknet står inne i texten', async () => {
    await createSession('2026-10-23', 'tpl-y', 'Ben + rumpa', [
      { exerciseId: 'ex-hip', exerciseName: 'Hip-thrusts', setEntries: [{ sets: 1, reps: 1, weight: 10 }] }
    ])
    const line = (await exportSessionsCSV()).split('\n').find(l => l.startsWith('2026-10-23'))
    expect(line).toBe('2026-10-23;"Ben + rumpa";"Hip-thrusts";1;1;10;10')
  })
})

describe('namnkartan och e1RM, kanter', () => {
  it('muscleGroupForName har grupp för övningar som bara finns i katalogen', () => {
    expect([muscleGroupForName('Triceps övning'), muscleGroupForName('Ab roller'), muscleGroupForName('Axelpress maskin')]).toEqual(['Triceps', 'Mage', 'Axlar'])
  })

  it('getEstimated1RM ger null när inget set går att räkna (över tio reps)', async () => {
    const db = await getDB()
    await db.put('exerciseHistory', { id: 'h-manga', date: '2026-10-24', exerciseId: 'ex-manga', exerciseName: 'Många reps', setEntries: [{ sets: 1, reps: 30, weight: 60 }], volume: 1800, sessionId: 's-manga' })
    expect(await getEstimated1RM('ex-manga')).toBeNull()
  })
})

describe('getResumableWorkout', () => {
  it('returnerar utkastet när minst ett set är loggat', async () => {
    await saveActiveWorkout({
      date: '2026-10-10',
      templateId: 'tpl-ben',
      templateName: 'Ben',
      startTime: '2026-10-10T18:00:00.000Z',
      exercises: [
        { exerciseId: 'ex-benboj', exerciseName: 'Benböj', order: 0, setEntries: [{ sets: 1, reps: 5, weight: 100, completed: true }] },
        { exerciseId: 'ex-utfall', exerciseName: 'Utfall', order: 1, setEntries: [] }
      ]
    })

    // Ett set räcker, övriga övningar får vara tomma
    const active = await getResumableWorkout()
    expect(active?.templateName).toBe('Ben')
    expect(active?.exercises).toHaveLength(2)
  })

  it('returnerar undefined för ett utkast där inget set är loggat än', async () => {
    await saveActiveWorkout({
      date: '2026-10-10',
      templateId: 'tpl-ben',
      templateName: 'Ben',
      startTime: '2026-10-10T18:00:00.000Z',
      exercises: [
        { exerciseId: 'ex-benboj', exerciseName: 'Benböj', order: 0, setEntries: [] }
      ]
    })

    expect(await getResumableWorkout()).toBeUndefined()
  })

  it('returnerar undefined när inget utkast finns', async () => {
    await clearActiveWorkout()
    expect(await getResumableWorkout()).toBeUndefined()
  })
})

describe('backfillExerciseMeta', () => {
  beforeEach(async () => {
    const db = await getDB()
    await db.clear('exercises')
  })

  it('fyller på saknad muscleGroup, equipment och kind utifrån övningens namn', async () => {
    const db = await getDB()
    await db.put('exercises', { id: 'ex-benboj', name: 'Benböj', createdAt: '2026-10-01T00:00:00.000Z' })
    await db.put('exercises', { id: 'ex-marklyft', name: 'Marklyft', muscleGroup: 'Bakre kedjan', createdAt: '2026-10-01T00:00:00.000Z' })
    await db.put('exercises', { id: 'ex-armhavningar', name: 'Armhävningar', muscleGroup: 'Bröst', createdAt: '2026-10-01T00:00:00.000Z' })

    const updated = await backfillExerciseMeta()

    expect(updated).toBe(3)
    const benboj = await db.get('exercises', 'ex-benboj')
    expect(benboj?.muscleGroup).toBe('Ben')
    expect(benboj?.equipment).toBe('skivstång')
    expect(benboj?.kind).toBeUndefined()
    expect(benboj?.createdAt).toBe('2026-10-01T00:00:00.000Z')
    const marklyft = await db.get('exercises', 'ex-marklyft')
    expect(marklyft?.muscleGroup).toBe('Bakre kedjan')
    expect(marklyft?.equipment).toBe('skivstång')
    const armhavningar = await db.get('exercises', 'ex-armhavningar')
    expect(armhavningar?.muscleGroup).toBe('Bröst')
    expect(armhavningar?.kind).toBe('bodyweight')
    expect(armhavningar?.equipment).toBeUndefined()
  })

  it('räknar inte övningar som redan har alla fält eller som saknar mappning', async () => {
    const db = await getDB()
    await db.put('exercises', { id: 'ex-chins', name: 'Chins', muscleGroup: 'Rygg', kind: 'bodyweight', createdAt: '2026-10-01T00:00:00.000Z' })
    await db.put('exercises', { id: 'ex-okand', name: 'Okänd övning', createdAt: '2026-10-01T00:00:00.000Z' })

    expect(await backfillExerciseMeta()).toBe(0)

    expect(await db.get('exercises', 'ex-chins')).toEqual({ id: 'ex-chins', name: 'Chins', muscleGroup: 'Rygg', kind: 'bodyweight', createdAt: '2026-10-01T00:00:00.000Z' })
    const okand = await db.get('exercises', 'ex-okand')
    expect(okand?.muscleGroup).toBeUndefined()
    expect(okand?.equipment).toBeUndefined()
    expect(okand?.kind).toBeUndefined()
  })
})

describe('mallar', () => {
  beforeEach(async () => {
    const db = await getDB()
    await db.clear('templates')
  })

  it('getAllTemplates returnerar alla mallar sorterade efter updatedAt', async () => {
    const db = await getDB()
    const mall = (id: string, updatedAt: string): Template => ({ id, name: `Mall ${id}`, exercises: [], updatedAt })
    await db.put('templates', mall('tpl-a', '2026-01-01T00:00:00.000Z'))
    await db.put('templates', mall('tpl-b', '2026-03-01T00:00:00.000Z'))
    await db.put('templates', mall('tpl-c', '2026-02-01T00:00:00.000Z'))

    const alla = await getAllTemplates()

    expect(alla.map(t => t.id)).toEqual(['tpl-a', 'tpl-c', 'tpl-b'])
  })

  it('createTemplate sparar mallen och sätter order på övningarna', async () => {
    const template = await createTemplate('Benpass', [
      { exerciseId: 'ex-1', defaultSetEntry: { sets: 3, reps: 5, weight: 100 } },
      { exerciseId: 'ex-2', defaultSetEntry: { sets: 4, reps: 8, weight: 20 }, supersetWith: 'ex-1' }
    ])

    expect(template.name).toBe('Benpass')
    expect(template.id).toBeTruthy()
    expect(template.updatedAt).toBeTruthy()
    expect(template.exercises.map(e => e.order)).toEqual([0, 1])
    expect(template.exercises[0].exerciseId).toBe('ex-1')
    expect(template.exercises[0].defaultSetEntry).toEqual({ sets: 3, reps: 5, weight: 100 })
    expect(template.exercises[1].supersetWith).toBe('ex-1')

    const sparad = (await getAllTemplates()).find(t => t.id === template.id)
    expect(sparad?.name).toBe('Benpass')
    expect(sparad?.exercises.map(e => e.order)).toEqual([0, 1])
  })

  it('updateTemplate ändrar namnet och behåller övningarna', async () => {
    const template = await createTemplate('Benpass', [
      { exerciseId: 'ex-1', defaultSetEntry: { sets: 3, reps: 5, weight: 100 } }
    ])

    const updated = await updateTemplate(template.id, { name: 'Benträning' })

    expect(updated.id).toBe(template.id)
    expect(updated.name).toBe('Benträning')
    expect(updated.exercises).toHaveLength(1)
    expect(updated.exercises[0].exerciseId).toBe('ex-1')
    expect(updated.exercises[0].order).toBe(0)
    expect((await getAllTemplates()).find(t => t.id === template.id)?.name).toBe('Benträning')
  })

  it('updateTemplate kastar när mallen inte finns', async () => {
    await expect(updateTemplate('mall-saknas', { name: 'X' })).rejects.toThrow('not found')
  })

  it('deleteTemplate tar bort mallen', async () => {
    const template = await createTemplate('Benpass', [])
    expect(await getAllTemplates()).toHaveLength(1)

    await deleteTemplate(template.id)

    expect(await getAllTemplates()).toHaveLength(0)
  })
})

describe('isDraftTakenElsewhere', () => {
  const draft = (startTime: string) => ({ date: '2026-11-25', templateId: 'tpl-ben', templateName: 'Ben', exercises: [], startTime })

  it('svarar nej när fliken inte äger något utkast', async () => {
    await clearActiveWorkout()
    expect(await isDraftTakenElsewhere(null)).toBe(false)
  })

  it('svarar nej när det sparade utkastet är flikens eget', async () => {
    await saveActiveWorkout(draft('2026-11-25T06:00:00.000Z'))
    expect(await isDraftTakenElsewhere('2026-11-25T06:00:00.000Z')).toBe(false)
  })

  it('svarar nej för ett äldre utkast utan startTime, som loggvyn minns som tom sträng', async () => {
    await saveActiveWorkout(draft(undefined as unknown as string))
    expect(await isDraftTakenElsewhere('')).toBe(false)
  })

  it('svarar ja när en annan flik slutfört eller avbrutit passet', async () => {
    await clearActiveWorkout()
    expect(await isDraftTakenElsewhere('2026-11-25T06:00:00.000Z')).toBe(true)
  })

  it('svarar ja när en annan flik startat ett nytt pass', async () => {
    await saveActiveWorkout(draft('2026-11-25T07:00:00.000Z'))
    expect(await isDraftTakenElsewhere('2026-11-25T06:00:00.000Z')).toBe(true)
  })

  it('en flik som inget äger får inte skriva över ett pass som en annan flik påbörjat', async () => {
    const own = '2026-11-25T08:00:00.000Z'
    await saveActiveWorkout(draft('2026-11-25T07:00:00.000Z'))
    expect(await isDraftTakenElsewhere(null, own)).toBe(false) // utan set finns inget att förlora
    await saveActiveWorkout({ ...draft('2026-11-25T07:00:00.000Z'), exercises: [{ exerciseId: 'e1', exerciseName: 'Bänk', order: 0, setEntries: [{ sets: 1, reps: 10, weight: 50, completed: true }] }] })
    expect(await isDraftTakenElsewhere(null, own)).toBe(true)
    expect(await isDraftTakenElsewhere(null, '2026-11-25T07:00:00.000Z')).toBe(false)
  })
})

describe('createSession', () => {
  it('sparar passets längd, och lämnar den borta när den är okänd', async () => {
    expect((await getSession((await createSession('2026-12-20', '', 'Fritt pass', [], 45)).id))?.durationMinutes).toBe(45)
    expect(await getSession((await createSession('2026-12-20', '', 'Fritt pass', [])).id)).not.toHaveProperty('durationMinutes')
  })

  it('en kroppsviktsövnings testset blir inte programmets förval', async () => {
    const db = await getDB()
    await db.put('exercises', { id: 'chins-kv', name: 'Chins kv', kind: 'bodyweight', createdAt: 'x' })
    const program = await createTemplate('Drag', [{ exerciseId: 'chins-kv', defaultSetEntry: { sets: 3, reps: 8, weight: 0 } }])
    await createSession('2026-12-20', program.id, 'Drag', [{ exerciseId: 'chins-kv', exerciseName: 'Chins kv', setEntries: [
      { sets: 1, reps: 15, weight: 0, calibration: true }, { sets: 1, reps: 9, weight: 0 }
    ] }])
    expect((await db.get('templates', program.id))?.exercises[0].defaultSetEntry).toEqual({ sets: 2, reps: 9, weight: 0 })
  })
})

describe('passets datum', () => {
  it('sparar inget pass med tomt eller ogiltigt datum', async () => {
    const before = (await getAllSessions()).length
    await expect(createCardioSession('', 'Promenad', { minutes: 30 })).rejects.toThrow('Ogiltigt datum')
    await expect(createSession('', 'tpl-ben', 'Ben', [])).rejects.toThrow('Ogiltigt datum')
    const session = await createSession('2026-12-09', 'tpl-ben', 'Ben', [])
    await expect(updateSession(session.id, { date: '' })).rejects.toThrow('Ogiltigt datum')
    expect((await getSession(session.id))?.date).toBe('2026-12-09')
    expect(await getAllSessions()).toHaveLength(before + 1)
  })
})

describe('pågående pass som inte får försvinna', () => {
  const draft = (weight: number, startTime = 'start') => ({
    date: '2026-12-28', templateId: 'custom', templateName: 'Fritt pass', startTime,
    exercises: [{ exerciseId: 'e1', exerciseName: 'Bänk', order: 0, setEntries: [{ sets: 1, reps: 10, weight, completed: true }, { sets: 1, reps: 10, weight }] }]
  })
  const stored = new Map<string, string>()
  beforeEach(async () => {
    stored.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) })
    await (await getDB()).clear('activeWorkout')
  })
  afterEach(() => vi.unstubAllGlobals())
  const weight = async () => (await getActiveWorkout())?.exercises[0].setEntries[0].weight

  it('en ändring som inte hann till databasen läses ur kopian, en äldre kopia gör det inte', async () => {
    await saveActiveWorkout({ ...draft(50), updatedAt: '2026-12-28T10:00:00.000Z' })
    writeDraftBackup({ ...draft(60), id: 'current', updatedAt: '2026-12-28T10:00:01.000Z' })
    expect(await weight()).toBe(60)
    writeDraftBackup({ ...draft(70), id: 'current', updatedAt: '2026-12-28T09:59:59.000Z' })
    expect(await weight()).toBe(50)
  })

  it('kopian väcker aldrig ett slutfört pass eller ersätter ett annat', async () => {
    writeDraftBackup({ ...draft(60), id: 'current', updatedAt: '2999-01-01T00:00:00.000Z' })
    expect(await getActiveWorkout()).toBeUndefined()
    await saveActiveWorkout(draft(50, 'ett annat'))
    expect(await weight()).toBe(50)
    await clearActiveWorkout()
    expect(stored.size).toBe(0)
  })

  it('ett pass slutfört av misstag blir pågående igen, med de obockade seten, och loggas en gång', async () => {
    await saveActiveWorkout(draft(50))
    const session = await createSession('2026-12-28', 'custom', 'Fritt pass', [{ exerciseId: 'e1', exerciseName: 'Bänk', setEntries: [{ sets: 1, reps: 10, weight: 50 }] }])
    expect(await getActiveWorkout()).toBeUndefined()
    expect(await canReopenSession(session.id)).toBe(true)
    await reopenSession(session.id)
    expect((await getActiveWorkout())?.exercises[0].setEntries).toHaveLength(2)
    expect(await getSession(session.id)).toBeUndefined()
    expect((await getExerciseHistory('e1')).filter(h => h.sessionId === session.id)).toEqual([])
    await expect(reopenSession(session.id)).rejects.toThrow()
  })

  it('avbryts ett pass som öppnats igen ligger det sparade kvar, och går att öppna en gång till', async () => {
    const other = await createSession('2026-12-01', 'custom', 'Annat pass', [])
    await saveActiveWorkout(draft(50))
    const session = await createSession('2026-12-28', 'custom', 'Fritt pass', [{ exerciseId: 'e1', exerciseName: 'Bänk', setEntries: [{ sets: 1, reps: 10, weight: 50 }] }])
    await reopenSession(session.id)
    await updateSession(other.id, { templateName: 'Rättat' })
    await saveActiveWorkout(draft(70))
    await clearActiveWorkout()
    expect(await getSession(session.id)).toEqual(session)
    expect((await getExerciseHistory('e1')).filter(h => h.sessionId === session.id)).toHaveLength(1)
    expect(await canReopenSession(session.id)).toBe(true)
  })

  it('en annan fliks ändring tas bara emot för samma pass', () => {
    const value = JSON.stringify({ ...draft(60), id: 'current', updatedAt: 'x' })
    expect(draftFromOtherTab({ key: 'beefcake-active-workout', newValue: value }, 'start')?.exercises[0].setEntries[0].weight).toBe(60)
    expect(draftFromOtherTab({ key: 'beefcake-active-workout', newValue: value }, 'ett annat')).toBeNull()
    expect(draftFromOtherTab({ key: 'beefcake-active-workout', newValue: value }, null)).toBeNull()
    expect(draftFromOtherTab({ key: 'beefcake-active-workout', newValue: null }, 'start')).toBeNull()
    expect(draftFromOtherTab({ key: 'beefcake-active-workout', newValue: '{trasig' }, 'start')).toBeNull()
    expect(draftFromOtherTab({ key: 'annat', newValue: value }, 'start')).toBeNull()
  })

  it('ett redigerat pass, eller ett nytt pass på gång, går inte att öppna igen', async () => {
    const done = async () => { await saveActiveWorkout(draft(50)); return createSession('2026-12-28', 'custom', 'Fritt pass', [{ exerciseId: 'e1', exerciseName: 'Bänk', setEntries: [{ sets: 1, reps: 10, weight: 50 }] }]) }
    const edited = await done()
    await updateSession(edited.id, { templateName: 'Annat' })
    expect(await canReopenSession(edited.id)).toBe(false)
    const busy = await done()
    await saveActiveWorkout(draft(60, 'nytt'))
    expect(await canReopenSession(busy.id)).toBe(false)
    await expect(reopenSession(busy.id)).rejects.toThrow()
    expect(await getSession(busy.id)).toBeDefined()
  })
})

describe('snabbloggning', () => {
  it('rör inte ett pågående pass', async () => {
    const sets = [{ sets: 1, reps: 5, weight: 100 }]
    await saveActiveWorkout({ date: '2026-12-29', templateId: 'custom', templateName: 'Pågår', startTime: '2026-12-29T10:00:00.000Z', exercises: [{ exerciseId: 'ex-p', exerciseName: 'P', setEntries: sets, order: 0 }] })
    const session = await createSession('2026-12-27', 'custom', 'Fritt pass', [{ exerciseId: 'ex-q', exerciseName: 'Q', setEntries: sets }], undefined, undefined, true)
    expect((await getActiveWorkout())?.templateName).toBe('Pågår')
    expect((await getSession(session.id))?.date).toBe('2026-12-27')
    await clearActiveWorkout()
  })
})
