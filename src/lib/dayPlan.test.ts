import { describe, expect, it } from 'vitest'
import type { ActiveSetEntry } from '../models'
import { applyDayLoad, changeSets, comebackLoad, flattened, loadRules, plannedSets, programGap, programSet, quickSet, quickSets, savedSet, stepLoad } from './dayPlan'

const open = (weight: number, reps = 8): ActiveSetEntry => ({ sets: 1, reps, weight, completed: false, type: 'normal', base: { weight, reps } })
const done = (weight: number): ActiveSetEntry => ({ ...open(weight), completed: true })
const bar = loadRules(2.5, { equipment: 'skivstång' })
const weights = (sets: ActiveSetEntry[]) => sets.map(s => s.weight)

describe('quickSet', () => {
  it('förra gången som en rad, med lägsta antalet reps', () => {
    const sets = [{ sets: 1, reps: 10, weight: 60 }, { sets: 1, reps: 8, weight: 60 }, { sets: 1, reps: 9, weight: 60 }]
    expect(quickSet({ date: '2026-12-01', setEntries: sets, sameProgram: true })).toEqual({ sets: 3, reps: 8, weight: 60 })
  })
  it('uppvärmning räknas inte', () => {
    const sets = [{ sets: 1, reps: 5, weight: 20, warmup: true }, { sets: 3, reps: 5, weight: 100 }]
    expect(quickSet({ date: '2026-12-01', setEntries: sets })).toEqual({ sets: 3, reps: 5, weight: 100 })
  })
  it('utan historik gäller programmet, annars 3 × 10', () => {
    expect(quickSet(null, { sets: 4, reps: 6, weight: 40 })).toEqual({ sets: 4, reps: 6, weight: 40 })
    expect(quickSet(null)).toEqual({ sets: 3, reps: 10, weight: 0 })
  })
})

describe('quickSets', () => {
  const warm: ActiveSetEntry = { ...open(20), type: 'warmup' }
  const sets = [warm, { ...open(60, 10), rpe: 8 }, open(60, 8), open(60, 8)]
  it('en orörd rad lämnar seten som de är', () => {
    expect(quickSets(sets, { sets: 3, reps: 8, weight: 60 })).toEqual(sets)
  })
  it('bara det ändrade talet skrivs, uppvärmningen rörs inte', () => {
    expect(quickSets(sets, { sets: 3, reps: 8, weight: 65 }).map(s => [s.weight, s.reps])).toEqual([[20, 8], [65, 10], [65, 8], [65, 8]])
  })
  it('färre set tar bort sist, fler upprepar det sista utan dess RPE', () => {
    expect(quickSets(sets, { sets: 1, reps: 8, weight: 60 })).toEqual([warm, sets[1]])
    expect(quickSets([sets[1]], { sets: 2, reps: 10, weight: 60 })).toEqual([sets[1], { sets: 1, reps: 10, weight: 60 }])
  })
  it('en övning utan set får radens tal', () => {
    expect(quickSets([], { sets: 2, reps: 5, weight: 40 })).toEqual([{ sets: 1, reps: 5, weight: 40 }, { sets: 1, reps: 5, weight: 40 }])
  })
})

describe('changeSets', () => {
  it('toppsetet ändrar alla kvarvarande set, även dem som hade ett annat värde', () => {
    expect(weights(changeSets([open(80), open(80), open(75)], 0, { weight: 60 }, true))).toEqual([60, 60, 60])
  })
  it('rör aldrig klara set, uppvärmning eller testset', () => {
    const sets = [done(80), { ...open(40), type: 'warmup' as const }, { ...open(80), calibration: true }, open(80), open(80)]
    expect(weights(changeSets(sets, 3, { weight: 60 }, true))).toEqual([80, 40, 80, 60, 60])
  })
  it('ett klart set rättas ensamt, liksom allt när valet är av', () => {
    expect(weights(changeSets([done(80), open(80)], 0, { weight: 60 }, true))).toEqual([60, 80])
    expect(weights(changeSets([open(80), open(80)], 0, { weight: 60 }, false))).toEqual([60, 80])
  })
  it('en vikt satt för hand ligger kvar när Vikter i dag ändras, ändrade reps också', () => {
    expect(applyDayLoad(changeSets([open(80)], 0, { weight: 62 }, true)[0], 0.8, bar).weight).toBe(62)
    expect(applyDayLoad(changeSets([open(80)], 0, { reps: 5 }, true)[0], 0.8, bar)).toMatchObject({ weight: 65, reps: 5 })
  })
  it('ändrade reps blir setets nya grund, vikten i grunden rörs inte', () => {
    expect(changeSets([open(80)], 0, { reps: 5 }, true)[0].base).toEqual({ weight: 80, reps: 5 })
  })
  it('flattened säger till bara när olika värden blev lika', () => {
    const pyramid = [open(60), open(70)]
    expect(flattened(pyramid, changeSets(pyramid, 0, { weight: 65 }, true), 'weight')).toBe(true)
    const same = [open(60), open(60)]
    expect(flattened(same, changeSets(same, 0, { weight: 65 }, true), 'weight')).toBe(false)
  })
})

describe('applyDayLoad', () => {
  it('räknar från grundvikten, till en vikt som går att lasta, och tillbaka', () => {
    const lighter = applyDayLoad(open(82.5), 0.8, bar)
    expect(lighter.weight).toBe(65)
    expect(applyDayLoad(lighter, 0.9, bar).weight).toBe(75)
    expect(applyDayLoad(lighter, 1, bar).weight).toBe(82.5)
    expect(applyDayLoad(lighter, 'step', bar).weight).toBe(85)
  })
  it('går aldrig under tom stång och aldrig över grundvikten', () => {
    expect(applyDayLoad(open(22.5), 0.7, bar).weight).toBe(20)
    expect(applyDayLoad(open(10), 0.9, bar).weight).toBe(10)
  })
  it('egen stång har sitt eget raster', () => {
    expect(applyDayLoad(open(47), 0.8, loadRules(2.5, { equipment: 'skivstång', barWeight: 7 })).weight).toBe(37)
  })
  it('hantlar går ett kilo, bara kroppen en rep, tid rörs inte', () => {
    expect(applyDayLoad(open(18.75), 'step', loadRules(1)).weight).toBe(19.75)
    expect(applyDayLoad(open(0), 'step', loadRules(2.5, { kind: 'bodyweight' }))).toMatchObject({ weight: 0, reps: 9 })
    expect(applyDayLoad(open(0, 60), 'step', loadRules(2.5, { kind: 'time' })).reps).toBe(60)
  })
  it('tyngre än vanligt går upp, aldrig under grundvikten', () => {
    expect(applyDayLoad(open(80), 1.05, bar).weight).toBe(85)
    expect(applyDayLoad(open(21), 1.05, bar).weight).toBe(22.5)
    expect(applyDayLoad(open(23), 1.05, loadRules(10)).weight).toBe(23)
  })
  it('stepLoad går i hela procent, tillbaka till exakt vanligt, och stannar vid gränserna', () => {
    expect([-5, -10, 15].reduce(stepLoad, 1)).toBe(1)
    expect(stepLoad(0.85, -5)).toBe(0.8)
    expect([stepLoad(0.5, -10), stepLoad(1.15, 10), stepLoad('step', 5)]).toEqual([0.5, 1.2, 1.05])
  })
  it('klara set ligger kvar', () => {
    expect(applyDayLoad(done(80), 0.7, bar).weight).toBe(80)
  })
})

describe('plannedSets', () => {
  const heavy = { date: '2026-12-01', setEntries: [{ sets: 3, reps: 5, weight: 100 }] }
  it('förra gången i samma program, en rad per set', () => {
    expect(weights(plannedSets({ ...heavy, sameProgram: true }, { sets: 2, reps: 10, weight: 40 }))).toEqual([100, 100, 100])
  })
  it('ett nytt lättare program får sina egna vikter, inte ett annat programs', () => {
    expect(weights(plannedSets(heavy, { sets: 2, reps: 10, weight: 40 }))).toEqual([40, 40])
    expect(weights(plannedSets(heavy, { sets: 2, reps: 10, weight: 0 }))).toEqual([100, 100, 100])
  })
  it('efter ett lättare pass finns de vanliga vikterna kvar ett tryck bort', () => {
    const [set] = plannedSets({ date: '2026-12-20', sameProgram: true, setEntries: [{ sets: 1, reps: 5, weight: 80 }], usual: heavy.setEntries })
    expect(set.weight).toBe(80)
    expect(applyDayLoad(set, 1, bar).weight).toBe(100)
  })
  it('programmets reps följer med, tio när de saknas', () => {
    expect(plannedSets(null, { sets: 1, reps: 5, weight: 40 })[0].reps).toBe(5)
    expect(plannedSets(null, { sets: 1, reps: 0, weight: 40 })[0].reps).toBe(10)
  })
  it('utan historik och program blir det inga set', () => {
    expect(plannedSets(null)).toEqual([])
  })
  it('uppvärmningen sparas märkt och blir varken arbetsset nästa pass eller programmets förval', () => {
    const saved = [{ ...done(40), type: 'warmup' as const }, { ...done(60), type: 'warmup' as const }, done(80), done(80)].map(savedSet)
    expect(saved[0]).toEqual({ sets: 1, reps: 8, weight: 40, warmup: true })
    expect(saved[2]).toEqual({ sets: 1, reps: 8, weight: 80 })
    expect(weights(plannedSets({ date: '2026-12-20', sameProgram: true, setEntries: saved }))).toEqual([80, 80])
    expect(programSet(saved)).toEqual({ sets: 2, reps: 8, weight: 80 })
  })
  it('ett pass med bara uppvärmning ändrar inte programmet, och nästa pass får programmets set', () => {
    const only = [savedSet({ ...done(40), type: 'warmup' })]
    expect(programSet(only)).toBeUndefined()
    expect(weights(plannedSets({ date: '2026-12-20', sameProgram: true, setEntries: only }, { sets: 2, reps: 5, weight: 80 }))).toEqual([80, 80])
  })
  it('testsetet, RPE och tomma tal sparas som förut', () => {
    expect(savedSet({ sets: 1, reps: 12, weight: 80, rpe: 9, calibration: true, type: 'failure', completed: true })).toEqual({ sets: 1, reps: 12, weight: 80, rpe: 9, calibration: true })
    expect(savedSet({ sets: 0, reps: 0, weight: 0 })).toEqual({ sets: 1, reps: 10, weight: 0 })
  })
})

describe('uppehåll', () => {
  it('räknas per program och bortser från cardio', () => {
    const sessions = [
      { templateName: 'Ben', date: '2026-11-20' }, { templateName: 'Rygg', date: '2026-12-20' }, { templateName: 'Ben', date: '2026-12-21', cardio: {} }
    ]
    expect(programGap(sessions, 'ben', '2026-12-22')).toBe(32)
    expect(programGap(sessions, 'Bröst', '2026-12-22')).toBeNull()
  })
  it('gränserna', () => {
    expect([null, 13, 14, 27, 28, 55, 56].map(comebackLoad)).toEqual([null, null, 0.9, 0.9, 0.8, 0.8, 0.7])
  })
})
