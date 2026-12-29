import { describe, it, expect } from 'vitest'
import { formatWeight, parseDecimal, restoreIfEmpty, formatSet, formatSets, formatSetCompact, joinAnd } from './format'

// Non-breaking space: svensk tusentalsavgränsare i Intl är U+00A0, inte mellanslag.
const NBSP = ' '

describe('formatWeight', () => {
  it('använder decimalkomma', () => {
    expect(formatWeight(82.5)).toBe('82,5')
  })

  it('skriver heltal utan decimaler', () => {
    expect(formatWeight(80)).toBe('80')
  })

  it('använder mellanslag som tusentalsavgränsare', () => {
    expect(formatWeight(1897.5)).toBe(`1${NBSP}897,5`)
  })

  it('avrundar till max två decimaler', () => {
    expect(formatWeight(82.125)).toBe('82,13')
  })
})

describe('parseDecimal', () => {
  it('tolkar text med decimalkomma', () => {
    expect(parseDecimal('82,5')).toBe(82.5)
  })

  it('tolkar text med decimalpunkt', () => {
    expect(parseDecimal('82.5')).toBe(82.5)
  })

  it('trimmar blanksteg', () => {
    expect(parseDecimal('  82,5  ')).toBe(82.5)
  })

  it('förstår svensk tusentalsavgränsare, vanligt och hårt mellanslag', () => {
    expect(parseDecimal('1 000,5')).toBe(1000.5)
    expect(parseDecimal(`1${NBSP}000,5`)).toBe(1000.5)
  })

  it('returnerar null för ogiltig text', () => {
    expect(parseDecimal('abc')).toBeNull()
    expect(parseDecimal('')).toBeNull()
  })
})

describe('restoreIfEmpty', () => {
  it('återställer det sparade värdet när fältet lämnas tomt', () => {
    const input = { value: '' }
    restoreIfEmpty(82.5)({ currentTarget: input } as unknown as Event)
    expect(input.value).toBe('82.5')
  })

  it('lämnar ett ifyllt fält orört', () => {
    const input = { value: '90' }
    restoreIfEmpty(82.5)({ currentTarget: input } as unknown as Event)
    expect(input.value).toBe('90')
  })
})

describe('formatSet', () => {
  it('skriver vikt gånger reps', () => {
    expect(formatSet({ weight: 82.5, reps: 8 })).toBe('82,5 kg × 8')
  })

  it('skriver bara reps när vikten är 0', () => {
    expect(formatSet({ weight: 0, reps: 12 })).toBe('12 reps')
  })

  it('lägger RPE sist när det finns', () => {
    expect(formatSet({ weight: 100, reps: 5, rpe: 8.5 })).toBe('100 kg × 5 @8,5')
    expect(formatSet({ weight: 100, reps: 5, rpe: 0 })).toBe('100 kg × 5')
  })
})

describe('formatSets', () => {
  it('separerar med komma och mellanslag', () => {
    expect(formatSets([
      { weight: 82.5, reps: 8 },
      { weight: 82.5, reps: 7 }
    ])).toBe('82,5 kg × 8, 82,5 kg × 7')
  })

  it('skriver en rad med sets: 3 (Excel-passen) som tre set', () => {
    expect(formatSets([
      { weight: 27.5, reps: 10, sets: 2 },
      { weight: 30, reps: 8, sets: 1 }
    ])).toBe('27,5 kg × 10 (2 set), 30 kg × 8')
  })

  it('slår ihop lika set i följd men inte åtskilda', () => {
    expect(formatSets([
      { weight: 70, reps: 10 }, { weight: 70, reps: 10 }, { weight: 70, reps: 10 },
      { weight: 75, reps: 8 }, { weight: 70, reps: 10 }, { weight: 70, reps: 10, rpe: 8 }
    ])).toBe('70 kg × 10 (3 set), 75 kg × 8, 70 kg × 10, 70 kg × 10 @8')
  })

  it('visar en rad med sets: 0 som ett set', () => {
    expect(formatSets([{ weight: 20, reps: 12, sets: 0 }])).toBe('20 kg × 12')
  })
})

describe('formatSetCompact', () => {
  it('skriver vikt gånger reps utan enhet', () => {
    expect(formatSetCompact({ weight: 27.5, reps: 10 })).toBe('27,5×10')
  })

  it('skriver kroppsvikt som reps', () => {
    expect(formatSetCompact({ weight: 0, reps: 12 })).toBe('12 reps')
  })
})

it('räknar upp med komma och ett enda "och"', () => {
  expect(['mars', 'mars maj', 'januari mars maj'].map(s => joinAnd(s.split(' ')))).toEqual(['mars', 'mars och maj', 'januari, mars och maj'])
})
