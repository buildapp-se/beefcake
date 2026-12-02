import 'fake-indexeddb/auto'
import { describe, it, expect, vi } from 'vitest'

vi.mock('./cloudSyncService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cloudSyncService')>()),
  syncSnapshot: async () => {},
}))

import { exportAllData, getAllExercises, getExercise, getOrCreateExercise, saveExerciseSettings } from './dataService'
import { validateSnapshot } from '../lib/importValidation'

// 2026-11-24: en tom övningsrad i programredigeraren eller loggvyn skapade en övning med
// tomt namn. validateSnapshot avvisar den, så Workern svarade 400 på varje synk efteråt.
describe('getOrCreateExercise', () => {
  it('vägrar ett tomt namn och lämnar snapshoten giltig', async () => {
    await expect(getOrCreateExercise('')).rejects.toThrow('Övningen saknar namn')
    await expect(getOrCreateExercise('   ')).rejects.toThrow('Övningen saknar namn')
    const snapshot = JSON.parse(await exportAllData())
    expect(() => validateSnapshot(snapshot)).not.toThrow()
  })

  it('trimmar namnet så att "Bänkpress " blir samma övning som "Bänkpress"', async () => {
    const a = await getOrCreateExercise('Bänkpress')
    const b = await getOrCreateExercise('  Bänkpress ')
    expect(b.id).toBe(a.id)
    expect((await getAllExercises()).filter(e => e.name.startsWith('Bänkpress'))).toHaveLength(1)
  })
})

// 2026-12-02: egna val per övning (stångvikt, vilotid) ligger på övningen och följer med snapshoten
describe('saveExerciseSettings', () => {
  it('sätter ett val, lämnar de andra och tar bort ett som är undefined', async () => {
    const ex = await getOrCreateExercise('Marklyft trap bar')
    await saveExerciseSettings(ex.id, { barWeight: 25 })
    await saveExerciseSettings(ex.id, { restSeconds: 120 })
    expect(await getExercise(ex.id)).toMatchObject({ barWeight: 25, restSeconds: 120 })
    await saveExerciseSettings(ex.id, { barWeight: undefined })
    const saved = await getExercise(ex.id)
    expect(saved).not.toHaveProperty('barWeight')
    expect(saved?.restSeconds).toBe(120)
    const snapshot = JSON.parse(await exportAllData())
    expect(() => validateSnapshot(snapshot)).not.toThrow()
  })

  it('snapshoten avvisar en vilotid eller stångvikt som inte är ett tal', async () => {
    const snapshot = JSON.parse(await exportAllData())
    snapshot.exercises[0].restSeconds = 'två minuter'
    expect(() => validateSnapshot(snapshot)).toThrow('exercises')
    snapshot.exercises[0].restSeconds = 120
    snapshot.exercises[0].barWeight = -5
    expect(() => validateSnapshot(snapshot)).toThrow('exercises')
  })
})
