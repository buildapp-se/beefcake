import { describe, expect, it } from 'vitest'
import { CARDIO_ACTIVITIES, cardioInputProblem, cardioSummary } from './cardio'

describe('cardioSummary', () => {
  it('visar minuter och km med decimalkomma', () => {
    expect(cardioSummary({ minutes: 45, km: 3.2 })).toBe('45 min · 3,2 km')
  })

  it('visar bara minuter utan km eller med 0 km', () => {
    expect(cardioSummary({ minutes: 30 })).toBe('30 min')
    expect(cardioSummary({ minutes: 30, km: 0 })).toBe('30 min')
  })
})

describe('CARDIO_ACTIVITIES', () => {
  it('föreslår de fem aktiviteterna i ordning', () => {
    expect(CARDIO_ACTIVITIES).toEqual(['Promenad', 'Löpning', 'Cykling', 'Simning', 'Annat'])
  })
})

describe('cardioInputProblem', () => {
  it('godtar ett vanligt pass, med och utan km', () => {
    expect(cardioInputProblem('Promenad', '30', '')).toBeNull()
    expect(cardioInputProblem('Löpning', '45', '7,5')).toBeNull()
    expect(cardioInputProblem('Löpning', '45', '0')).toBeNull()
  })

  it('säger varför när aktivitet eller minuter saknas eller är orimliga', () => {
    expect(cardioInputProblem('  ', '30', '')).toBe('Skriv vilken aktivitet du gjorde.')
    for (const m of ['', '0', '-5', '1441', '99999']) {
      expect(cardioInputProblem('Promenad', m, '')).toBe('Skriv tiden i minuter, mellan 1 och 1 440.')
    }
  })

  it('säger varför när km är negativt, text eller orimligt stort', () => {
    for (const k of ['-1', 'abc', '1001', '1e5']) {
      expect(cardioInputProblem('Promenad', '30', k)).toBe('Skriv sträckan i kilometer, mellan 0 och 1 000, till exempel 3,5.')
    }
  })
})
