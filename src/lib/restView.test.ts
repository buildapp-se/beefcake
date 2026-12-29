import { describe, expect, it } from 'vitest'
import type { ActiveSetEntry } from '../models'
import { changeSets } from './dayPlan'
import { correctable, justCompleted, nextUp, shapeKey } from './restView'
import { setCompletedInSuperset, type SupersetExercise } from './superset'

type Ex = SupersetExercise & { exerciseId: string }
const set = (completed = false, extra: Partial<ActiveSetEntry> = {}): ActiveSetEntry => ({ sets: 1, reps: 10, weight: 60, completed, type: 'normal', ...extra })
const ex = (exerciseId: string, setEntries: ActiveSetEntry[], supersetWithNext = false): Ex => ({ exerciseId, setEntries, supersetWithNext })

describe('justCompleted', () => {
  it('ger bara setet som bockades nu, inte det som var klart förut', () => {
    const before = [ex('a', [set(true), set(), set()]), ex('b', [set()])]
    expect(justCompleted(before, setCompletedInSuperset(before, 0, 1, true), 0)).toEqual([{ exIdx: 0, setIdx: 1 }])
  })
  it('superset: partnerns set är med, den tryckta övningens först', () => {
    const before = [ex('a', [set(false, { type: 'warmup' }), set()], true), ex('b', [set()])]
    expect(justCompleted(before, setCompletedInSuperset(before, 1, 0, true), 1)).toEqual([{ exIdx: 1, setIdx: 0 }, { exIdx: 0, setIdx: 1 }])
  })
})

describe('correctable', () => {
  const list = [ex('a', [set(true), set()]), ex('b', [set()])]
  const done = { sets: [{ exIdx: 0, setIdx: 0 }], shape: shapeKey(list) }
  it('det klara setet går att rätta, även efter att nästa set fått ny vikt', () => {
    expect(correctable(done, [ex('a', [set(true), set(false, { weight: 70 })]), ex('b', [set()])])).toEqual(done.sets)
  })
  it('inget efter flytt, byte, borttagning eller nytt set', () => {
    expect(correctable(done, [list[1], list[0]])).toEqual([])
    expect(correctable(done, [ex('c', list[0].setEntries), list[1]])).toEqual([])
    expect(correctable(done, [ex('a', [set()]), list[1]])).toEqual([])
    expect(correctable(done, [ex('a', [set(true), set(), set()]), list[1]])).toEqual([])
    expect(correctable(done, [])).toEqual([])
  })
  it('inget när setet bockats av igen, för ett testset eller utan minne av något set', () => {
    expect(correctable(done, [ex('a', [set(), set()]), list[1]])).toEqual([])
    expect(correctable(done, [ex('a', [set(true, { calibration: true }), set()]), list[1]])).toEqual([])
    expect(correctable(null, list)).toEqual([])
  })
  it('"Ändra alla set" på: rättningen ändrar bara det klara setet', () => {
    const sets = [set(true), set(), set()]
    expect(changeSets(sets, 0, { reps: 9 }, true).map(s => s.reps)).toEqual([9, 10, 10])
  })
})

describe('nextUp', () => {
  it('panelens set när det är öppet, även om ett tidigare hoppats över', () => {
    expect(nextUp([ex('a', [set(), set(true), set()])], { exIdx: 0, setIdx: 2 })).toEqual([{ exIdx: 0, setIdx: 2 }])
  })
  it('panelens set klart eller borta: passets första öppna', () => {
    const list = [ex('a', [set(true)]), ex('b', []), ex('c', [set(true), set()])]
    expect(nextUp(list, { exIdx: 0, setIdx: 0 })).toEqual([{ exIdx: 2, setIdx: 1 }])
  })
  it('övningen på tur saknar set: inget, för Klar är avstängd tills ett läggs till', () => {
    const list = [ex('a', [set(true)]), ex('b', []), ex('c', [set()])]
    expect(nextUp(list, { exIdx: 1, setIdx: -1 })).toEqual([])
  })
  it('superset: en rad per övning som har set kvar', () => {
    const list = [ex('a', [set(true), set()], true), ex('b', [set(true)], true), ex('c', [set(true), set()]), ex('d', [set()])]
    expect(nextUp(list, { exIdx: 0, setIdx: 1 })).toEqual([{ exIdx: 0, setIdx: 1 }, { exIdx: 2, setIdx: 1 }])
  })
  it('inget kvar i passet', () => {
    expect(nextUp([ex('a', [set(true)])], { exIdx: 0, setIdx: 0 })).toEqual([])
  })
})
