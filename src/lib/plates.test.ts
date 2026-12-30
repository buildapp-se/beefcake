import { describe, expect, it } from 'vitest'
import { barWeightFor, calculatePlates, formatBarLoad, formatPlatesPerSide, pairPlates, plateChange } from './plates'

describe('calculatePlates', () => {
  it('82,5 kg på 20 kg stång är 25 + 5 + 1,25 per sida, tyngsta skivan först', () => {
    expect(calculatePlates(82.5, 20)).toEqual({
      platesPerSide: [{ weight: 25, count: 1 }, { weight: 5, count: 1 }, { weight: 1.25, count: 1 }],
      remainingWeight: 0
    })
  })

  it('vikt som inte går jämnt ut lämnar en rest', () => {
    expect(calculatePlates(21, 20).remainingWeight).toBe(1)
  })

  it('102,75 kg saknar 0,25 kg, inte 0,26', () => {
    expect(calculatePlates(102.75, 20).remainingWeight).toBe(0.25)
  })

  it('vikt under stångens vikt kräver inga skivor och ger ingen rest', () => {
    expect(calculatePlates(10, 20)).toEqual({
      platesPerSide: [],
      remainingWeight: 0
    })
  })
})

describe('formatPlatesPerSide', () => {
  it('skriver skivorna med decimalkomma', () => {
    expect(formatPlatesPerSide(82.5, 20)).toBe('25 + 5 + 1,25 per sida')
  })

  it('upprepar skivor som sitter flera gånger', () => {
    expect(formatPlatesPerSide(120, 20)).toBe('25 + 25 per sida')
  })

  it('bara stången när vikten inte överstiger den', () => {
    expect(formatPlatesPerSide(20, 20)).toBe('bara stången (20 kg)')
  })

  it('säger vad som saknas när skivorna inte räcker', () => {
    expect(formatPlatesPerSide(21, 20)).toBe('bara stången (20 kg), 1 kg saknas')
    expect(formatPlatesPerSide(23.5, 20)).toBe('1,25 per sida, 1 kg saknas')
  })
})

describe('barWeightFor', () => {
  it('övningens egen stång går före utrustningens, också utan känd utrustning', () => {
    expect(barWeightFor('skivstång', 15)).toBe(15)
    expect(barWeightFor(undefined, 25)).toBe(25)
    expect(formatPlatesPerSide(60, barWeightFor('skivstång', 15)!)).toBe('20 + 2,5 per sida')
  })

  it('skivstång 20, ez-stång 10, annat ingen stång', () => {
    expect(barWeightFor('skivstång')).toBe(20)
    expect(barWeightFor('ez-stång')).toBe(10)
    expect(barWeightFor('hantlar')).toBeNull()
    expect(barWeightFor(undefined)).toBeNull()
  })
})

describe('pairPlates: två lyftare på samma stång', () => {
  const plates = (a: number, b: number, bar: number) => pairPlates(a, b, bar).map(l => l.plates)
  it('de inre skivorna sitter kvar och bara skillnaden flyttas', () => {
    expect(plates(40, 60, 20)).toEqual([[10], [10, 10]])
    expect(plates(60, 40, 20)).toEqual([[10, 10], [10]])
    expect(plates(40, 55, 15)).toEqual([[10, 2.5], [10, 2.5, 5, 2.5]])
  })
  it('samma vikt, och en vikt under stången', () => {
    expect(plates(60, 60, 20)).toEqual([[20], [20]])
    expect(plates(15, 40, 20)).toEqual([[], [10]])
    expect(plates(10, 15, 20)).toEqual([[], []])
  })
  it('det som inte går att lasta hos den lättare får inte bli ett fel hos den tyngre', () => {
    const [light, heavy] = pairPlates(41, 61, 20)
    expect(light).toEqual({ plates: [10], missing: 1 })
    expect(heavy).toEqual({ plates: [10, 10], missing: 1 })
    expect(pairPlates(40.5, 42.5, 20)[1]).toEqual({ plates: [10, 1.25], missing: 0 })
    expect(formatBarLoad(light, 20)).toBe('10 per sida, 1 kg saknas')
  })
})

describe('plateChange', () => {
  it('säger bara det som flyttas', () => {
    expect(plateChange([10, 10], [10])).toBe('Ta av 10 per sida')
    expect(plateChange([10], [10, 10])).toBe('Lägg på 10 per sida')
    expect(plateChange([10, 5], [10, 10, 2.5])).toBe('Ta av 5, lägg på 10 + 2,5 per sida')
    expect(plateChange([10, 5], [10, 5])).toBe('Samma skivor, rör inte stången')
  })
})
