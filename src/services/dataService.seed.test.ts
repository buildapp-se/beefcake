import 'fake-indexeddb/auto'
import { describe, it, expect, vi } from 'vitest'

// En utvecklares .env.local ska inte få testet att synka mot molnet.
vi.mock('./cloudSyncService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cloudSyncService')>()),
  syncSnapshot: async () => {},
}))

// En liten seed med det den riktiga inte har i dag: samma övning och samma program i olika
// skiftläge och med blanksteg (AGENTS.md: "Hantelrodd" och "hantelrodd" måste bli en övning,
// annars splittras historiken). Formatet är seedens gamla, ett set per rad.
const AT = '2026-08-08T15:00:00.000Z'
vi.mock('../db/seedData', () => ({
  seedExercises: [
    { id: 'seed-ex-0', name: 'Hantelrodd', createdAt: AT },
    { id: 'seed-ex-1', name: ' hantelrodd ', createdAt: AT },
    { id: 'seed-ex-2', name: 'Chins', createdAt: AT }
  ],
  seedTemplates: [
    {
      id: 'seed-t-rygg', name: 'Rygg', updatedAt: AT, exercises: [
        { exerciseId: 'seed-ex-1', defaultSets: 3, defaultReps: 10, defaultWeight: 20, order: 0 },
        { exerciseId: 'utan-katalograd', defaultSets: 1, defaultReps: 5, defaultWeight: 0, order: 1 }
      ]
    },
    { id: 'seed-t-rygg-igen', name: ' rygg', updatedAt: AT, exercises: [] }
  ],
  seedSessions: [
    {
      id: 'seed-s-0', date: '2026-01-01', templateId: 'seed-t-rygg-igen', templateName: 'RYGG', createdAt: AT, exercises: [
        { exerciseId: 'seed-ex-1', exerciseName: 'HANTELRODD', sets: 3, reps: 10, weight: 20, order: 0 },
        { exerciseId: 'eget-id', exerciseName: 'Finns inte i katalogen', sets: 1, reps: 5, weight: 10, order: 1 }
      ]
    }
  ]
}))

import { getAllExercises, getAllSessions, getAllTemplates, getExerciseHistory, syncSeed } from './dataService'

describe('syncSeed, namn i olika skiftläge', () => {
  it('slår ihop övningar och program på namn utan hänsyn till skiftläge och blanksteg', async () => {
    const result = await syncSeed(true)
    expect(result).toEqual({ sessionsAdded: 1, exercisesAdded: 2, replaced: false })

    // Den första stavningen vinner, den andra blir ingen egen övning
    expect((await getAllExercises()).map(e => [e.id, e.name])).toEqual([['seed-ex-2', 'Chins'], ['seed-ex-0', 'Hantelrodd']])

    const templates = await getAllTemplates()
    expect(templates.map(t => t.id)).toEqual(['seed-t-rygg'])
    // Programmets övning pekar om till den sammanslagna; ett id utan katalograd lämnas som det är
    expect(templates[0].exercises.map(e => e.exerciseId)).toEqual(['seed-ex-0', 'utan-katalograd'])
    expect(templates[0].exercises[0].defaultSetEntry).toEqual({ sets: 3, reps: 10, weight: 20 })

    // Passet hamnar på det sammanslagna programmet och den sammanslagna övningen
    const [session] = await getAllSessions()
    expect(session.templateId).toBe('seed-t-rygg')
    expect(session.exercises.map(e => e.exerciseId)).toEqual(['seed-ex-0', 'eget-id'])
    expect(await getExerciseHistory('seed-ex-1')).toEqual([])
    expect(await getExerciseHistory('seed-ex-0')).toEqual([
      { id: 'seed-s-0-0', date: '2026-01-01', exerciseId: 'seed-ex-0', exerciseName: 'HANTELRODD', setEntries: [{ sets: 3, reps: 10, weight: 20 }], volume: 600, sessionId: 'seed-s-0' }
    ])
    expect((await getExerciseHistory('eget-id')).map(h => h.id)).toEqual(['seed-s-0-1'])
  })
})
