import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./authService', () => ({}))

import { getDB } from '../models'
import { exportAllData } from './dataService'
import { loadOwnFace, OWN_FACE_CHANGED_EVENT, removeOwnFace, saveOwnFace } from './faceService'

const changed = vi.fn()

beforeEach(async () => {
  const db = await getDB()
  await db.clear('settings')
  await db.put('settings', { key: 'owner-uid', value: 'patrik' })
  changed.mockClear()
  const target = new EventTarget()
  target.addEventListener(OWN_FACE_CHANGED_EVENT, changed)
  vi.stubGlobal('window', target)
})
afterEach(() => vi.unstubAllGlobals())

describe('eget ansikte', () => {
  it('sparas, läses och tas bort, och säger till varje gång', async () => {
    expect(await loadOwnFace()).toBeNull()
    await saveOwnFace('data:a')
    expect(await loadOwnFace()).toBe('data:a')
    await removeOwnFace()
    expect(await loadOwnFace()).toBeNull()
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('visas inte för ett annat konto på samma enhet', async () => {
    await saveOwnFace('data:a')
    await (await getDB()).put('settings', { key: 'owner-uid', value: 'julia' })
    expect(await loadOwnFace()).toBeNull()
  })

  it('kastar utan konto i stället för att spara ett ansikte som ingen äger', async () => {
    await (await getDB()).delete('settings', 'owner-uid')
    await expect(saveOwnFace('data:a')).rejects.toThrow('inget konto')
    expect(changed).not.toHaveBeenCalled()
  })

  it('följer inte med i exporten', async () => {
    const before = await exportAllData()
    await saveOwnFace('data:a')
    expect(await exportAllData()).toBe(before)
  })
})
