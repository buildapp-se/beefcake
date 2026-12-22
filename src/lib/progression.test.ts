import { describe, expect, it } from 'vitest'
import { nudgeText, calibratedWeight, calibrationTarget, isPlateau, nextStep, plateauCheckedKey, plateauLength, reachedTarget, shouldRunPlateauCheck, stepFor, topSet, workSets } from './progression'

const pass = (...sets: [number, number][]) => ({ setEntries: sets.map(([weight, reps]) => ({ weight, reps })) })

describe('topSet', () => {
  it('tar tyngsta vikten och flest reps på den', () => {
    expect(topSet(pass([40, 8], [60, 8], [60, 9], [50, 12]).setEntries)).toEqual({ weight: 60, reps: 9 })
  })
  it('väljer setet med flest reps när samma vikt förekommer tidigare med fler reps', () => {
    expect(topSet(pass([60, 10], [60, 8]).setEntries)).toEqual({ weight: 60, reps: 10 })
    expect(topSet(pass([60, 10], [40, 8]).setEntries)).toEqual({ weight: 60, reps: 10 })
  })
  it('hoppar över ogiltiga set med 0 reps eller negativ vikt', () => {
    expect(topSet(pass([0, 0]).setEntries, true)).toBeNull()
    expect(topSet(pass([0, -1]).setEntries, true)).toBeNull()
    expect(topSet(pass([-5, 10]).setEntries, true)).toBeNull()
    expect(topSet(pass([-5, 10]).setEntries, false)).toBeNull()
    expect(topSet(pass([0, 0], [0, 8]).setEntries, true)).toEqual({ weight: 0, reps: 8 })
    expect(topSet(pass([-5, 10], [0, 8]).setEntries, true)).toEqual({ weight: 0, reps: 8 })
  })
  it('saknas när allt är kroppsvikt', () => {
    expect(topSet(pass([0, 12]).setEntries)).toBeNull()
  })
})

describe('workSets', () => {
  it('byter testsetet mot passets arbetsset (Chins 2026-10-06: 70 × 13 som test, sedan 72,5 × 10)', () => {
    const sets = [{ sets: 1, weight: 70, reps: 13, calibration: true }, { sets: 1, weight: 72.5, reps: 10 }, { sets: 1, weight: 72.5, reps: 10 }]
    expect(workSets(sets).map(s => [s.weight, s.reps])).toEqual([[72.5, 10], [72.5, 10], [72.5, 10]])
  })
  it('rör inte ett pass utan testset, och inte ett testset utan arbetsset bredvid', () => {
    const plain = [{ sets: 1, weight: 40, reps: 8 }, { sets: 1, weight: 60, reps: 8 }]
    expect(workSets(plain)).toEqual(plain)
    const alone = [{ sets: 1, weight: 70, reps: 13, calibration: true }]
    expect(workSets(alone)).toEqual(alone)
  })
  it('standardvärdet för bodyweight är false: set med vikt 0 räknas inte som arbetsset', () => {
    const withZero = [{ sets: 1, weight: 0, reps: 10 }, { sets: 1, weight: 70, reps: 13, calibration: true }]
    expect(workSets(withZero)).toEqual(withZero)
  })
  it('bara kroppen: testet på 14 reps blir de vanliga repsen', () => {
    const sets = [{ sets: 1, weight: 0, reps: 14, calibration: true }, { sets: 1, weight: 0, reps: 11 }]
    expect(workSets(sets, true).map(s => s.reps)).toEqual([11, 11])
  })
})

describe('platå', () => {
  it('tre pass i rad med samma vikt och reps är platå', () => {
    const history = [pass([60, 8]), pass([60, 8]), pass([60, 8])]
    expect(plateauLength(history)).toBe(3)
    expect(isPlateau(history)).toBe(true)
  })
  it('två pass räcker inte', () => {
    expect(isPlateau([pass([57.5, 8]), pass([60, 8]), pass([60, 8])])).toBe(false)
  })
  it('fler reps på samma vikt är framsteg (dubbel progression)', () => {
    const history = [pass([60, 8]), pass([60, 8]), pass([60, 9]), pass([60, 9])]
    expect(plateauLength(history)).toBe(2)
    expect(isPlateau(history)).toBe(false)
  })
  it('färre reps på samma vikt är ingen höjning', () => {
    expect(isPlateau([pass([60, 10]), pass([60, 8]), pass([60, 8])])).toBe(true)
  })
  it('uppvärmningsset räknas inte: bara toppsetet jämförs', () => {
    expect(isPlateau([pass([20, 8], [60, 8]), pass([30, 5], [60, 8]), pass([40, 10], [60, 8])])).toBe(true)
  })
  it('standardvärdet för bodyweight i plateauLength är false: vikt 0 ger 0 i längd', () => {
    expect(plateauLength([pass([0, 10]), pass([0, 10]), pass([0, 10])])).toBe(0)
  })
  it('pass utan toppset bryter platån utan att krascha', () => {
    expect(plateauLength([pass([0, 10]), pass([60, 8]), pass([60, 8])])).toBe(2)
    expect(plateauLength([pass(), pass([60, 8]), pass([60, 8])])).toBe(2)
    expect(isPlateau([pass([0, 10]), pass([60, 8]), pass([60, 8])])).toBe(false)
  })
  it('olika vikter bryter platålängden', () => {
    expect(plateauLength([pass([50, 8]), pass([60, 8]), pass([60, 8])])).toBe(2)
  })
  it('vikt 0 på en vanlig viktövning, tid och distans undantas', () => {
    const flat = [pass([0, 12]), pass([0, 12]), pass([0, 12])]
    expect(isPlateau(flat)).toBe(false)
    expect(isPlateau(flat, { kind: 'time' })).toBe(false)
    expect(isPlateau([pass([70, 10]), pass([70, 10]), pass([70, 10])], { kind: 'distance' })).toBe(false)
  })
  it('tid med vikt undantas också från platå', () => {
    expect(isPlateau([pass([70, 10]), pass([70, 10]), pass([70, 10])], { kind: 'time' })).toBe(false)
  })
  it('kroppsviktsövning räknas med: bara kroppen tre pass i rad är platå', () => {
    expect(isPlateau([pass([0, 10]), pass([0, 10]), pass([0, 10])], { kind: 'bodyweight' })).toBe(true)
    expect(topSet(pass([0, 8], [0, 10]).setEntries, true)).toEqual({ weight: 0, reps: 10 })
  })
  it('kroppsviktsövning: fler reps eller mer hängvikt bryter platån', () => {
    expect(isPlateau([pass([0, 10]), pass([0, 10]), pass([0, 11])], { kind: 'bodyweight' })).toBe(false)
    expect(isPlateau([pass([0, 10]), pass([0, 10]), pass([2.5, 8])], { kind: 'bodyweight' })).toBe(false)
  })
  it('kroppsviktsövning: Håll vikten fungerar även på 0', () => {
    expect(isPlateau([pass([0, 10]), pass([0, 10]), pass([0, 10])], { kind: 'bodyweight', holdAt: 0 })).toBe(false)
  })
  it('Håll vikten tystar tills toppvikten ändras', () => {
    const history = [pass([60, 8]), pass([60, 8]), pass([60, 8])]
    expect(isPlateau(history, { holdAt: 60 })).toBe(false)
    expect(isPlateau(history, { holdAt: 57.5 })).toBe(true)
  })
  it('tom historik är ingen platå', () => {
    expect(plateauLength([])).toBe(0)
    expect(isPlateau([])).toBe(false)
  })
})

describe('stepFor', () => {
  it('stång går på två av minsta skivan', () => {
    expect(stepFor('skivstång', 'Bänk')).toBe(2.5)
    expect(stepFor('ez-stång', 'Bicepscurl ez stång')).toBe(2.5)
  })
  it('hantlar går på 1 kg', () => {
    expect(stepFor(undefined, 'Bicepscurl hantel')).toBe(1)
    expect(stepFor(undefined, 'Snedbänk hantlar')).toBe(1)
    expect(stepFor(undefined, 'Hantelpress')).toBe(1)
  })
  it('stång har företräde framför övningsnamn som innehåller hantel', () => {
    expect(stepFor('skivstång', 'Hantelpress skivstång')).toBe(2.5)
  })
  it('allt annat går på 2,5 kg', () => {
    expect(stepFor(undefined, 'Triceps pushdown')).toBe(2.5)
    expect(stepFor(undefined, 'Chins')).toBe(2.5)
  })
})

describe('nextStep och reachedTarget', () => {
  it('med vikt: ett steg till på samma reps', () => {
    expect(nextStep({ weight: 60, reps: 10 }, 2.5)).toEqual({ weight: 62.5, reps: 10 })
    expect(nextStep({ weight: 18.75, reps: 12 }, 1)).toEqual({ weight: 19.75, reps: 12 })
  })
  it('bara kroppen: en rep till', () => {
    expect(nextStep({ weight: 0, reps: 10 }, 2.5)).toEqual({ weight: 0, reps: 11 })
  })
  it('förslaget är nått när toppsetet är minst lika bra', () => {
    expect(reachedTarget({ weight: 62.5, reps: 10 }, { weight: 62.5, reps: 10 })).toBe(true)
    expect(reachedTarget({ weight: 65, reps: 6 }, { weight: 62.5, reps: 10 })).toBe(true)
    expect(reachedTarget({ weight: 60, reps: 13 }, { weight: 62.5, reps: 10 })).toBe(false)
    expect(reachedTarget({ weight: 0, reps: 10 }, { weight: 0, reps: 11 })).toBe(false)
  })
})

describe('calibrationTarget', () => {
  it('med vikt: klarat när vikten höjs', () => {
    expect(calibrationTarget(60, 11, 8, 2.5)).toEqual({ weight: 62.5, reps: 8, passed: true })
    expect(calibrationTarget(60, 8, 8, 2.5)).toEqual({ weight: 60, reps: 8, passed: false })
  })
  it('bara kroppen: fler reps än de vanliga ger en rep till', () => {
    expect(calibrationTarget(0, 14, 10, 2.5)).toEqual({ weight: 0, reps: 11, passed: true })
    expect(calibrationTarget(0, 10, 10, 2.5)).toEqual({ weight: 0, reps: 10, passed: false })
  })
})

describe('calibratedWeight', () => {
  it('AMRAP till nästa vikt: 60 kg × 11 med vanliga 8 reps ger 62,5 kg', () => {
    // e1RM 60 × (1 + 10/30) = 80, tillbaka till 8 reps 80 / (1 + 8/30) = 63,2, nedåt till 62,5
    expect(calibratedWeight(60, 11, 8, 2.5)).toBe(62.5)
  })
  it('avrundar nedåt till hela steg, flera steg när setet räcker', () => {
    // 60 × (1 + 10/30) = 80, 80 / (1 + 5/30) = 68,6, nedåt till 67,5
    expect(calibratedWeight(60, 10, 5, 2.5)).toBe(67.5)
  })
  it('reptaket: 20 reps räknas som 10', () => {
    expect(calibratedWeight(60, 20, 8, 2.5)).toBe(calibratedWeight(60, 10, 8, 2.5))
  })
  it('över taket gäller ett steg när du klarar fler reps än de vanliga', () => {
    expect(calibratedWeight(18.75, 15, 12, 1)).toBe(19.75)
    expect(calibratedWeight(18.75, 12, 12, 1)).toBe(18.75)
  })
  it('klarar du bara de vanliga repsen ligger vikten kvar', () => {
    expect(calibratedWeight(60, 8, 8, 2.5)).toBe(60)
    expect(calibratedWeight(60, 6, 8, 2.5)).toBe(60)
  })
  it('hantelsteg från en ojämn vikt stannar på samma raster', () => {
    // 18,75 × (1 + 10/30) = 25, 25 / (1 + 8/30) = 19,74, ett helt steg på 1 kg
    expect(calibratedWeight(18.75, 10, 8, 1)).toBe(19.75)
  })
  it('returnerar vikten oförändrad när e1RM inte kan beräknas (vikt 0)', () => {
    expect(calibratedWeight(0, 10, 8, 2.5)).toBe(0)
  })
  it('träffar exakta steggränser utan att tappa steg på flyttalsavrundning', () => {
    // 20 kg × (1 + 10/30) = 26,67 e1RM, tillbaka till 2 reps: 25 kg. Steg från 20 till 25 med 2,5 är exakt 2 steg
    expect(calibratedWeight(20, 10, 2, 2.5)).toBe(25)
  })
})

describe('plateauCheckedKey och shouldRunPlateauCheck', () => {
  const date = '2026-10-11'
  // utkastets fem övningar (Chins med flera), sedan Bens övningar efter programbytet
  const draftIds = 'ex-chins,ex-rodd,ex-press,ex-curl,ex-knaboj'
  const benIds = 'ex-bank,ex-axelpress,ex-marklyft,ex-rodd2'

  it('programbyte i väljaren kör inte kontrollen igen medan övningarna ännu är de gamla', () => {
    // utkastet laddat: kontrollen har körts och märkt nyckeln
    const checkedKey = plateauCheckedKey(date, draftIds)
    // väljaren byts till Ben: program-id ändras direkt, men övningarna i listan är ännu
    // utkastets, så kontrollen får inte köras på dem (den skulle märka Ben som kontrollerad)
    expect(shouldRunPlateauCheck({ loading: false, date, exerciseIds: draftIds, checkedKey })).toBe(false)
    expect(shouldRunPlateauCheck({ loading: false, date, exerciseIds: draftIds, checkedKey })).toBe(false)
  })
  it('när det nya programmets övningar har laddats körs kontrollen för dem', () => {
    const checkedKey = plateauCheckedKey(date, draftIds)
    expect(shouldRunPlateauCheck({ loading: false, date, exerciseIds: benIds, checkedKey })).toBe(true)
  })
  it('nytt datum ger en ny nyckel', () => {
    const checkedKey = plateauCheckedKey(date, draftIds)
    expect(shouldRunPlateauCheck({ loading: false, date: '2026-10-12', exerciseIds: draftIds, checkedKey })).toBe(true)
  })
  it('laddning eller tom övningslista kör inte kontrollen', () => {
    const checkedKey = plateauCheckedKey(date, draftIds)
    expect(shouldRunPlateauCheck({ loading: true, date, exerciseIds: draftIds, checkedKey })).toBe(false)
    expect(shouldRunPlateauCheck({ loading: false, date, exerciseIds: '', checkedKey })).toBe(false)
  })
})

describe('nudgeText', () => {
  it('säger minsta steget så som det lastas', () => {
    expect(nudgeText({ weight: 80, reps: 8, run: 3, step: 2.5 }, true)).toBe('Jo, kom igen! Nu har du harvat på 80 kg i 3 pass. En liten 1,25:a på varje sida kan du ju lasta på.')
    expect(nudgeText({ weight: 14, reps: 10, run: 4, step: 1 }, false)).toContain('Ynka 1 kg')
    expect(nudgeText({ weight: 0, reps: 9, run: 3, step: 2.5 }, false)).toContain('9 reps i 3 pass. En enda rep')
  })
})
