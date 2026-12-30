import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { encodeHandover, findHandover, type Handover } from './handover'

beforeAll(() => { vi.useFakeTimers({ now: new Date('2026-07-30T12:00:00+02:00') }) })
afterAll(() => { vi.useRealTimers() })

const pass: Handover = {
  date: '2026-07-30', program: 'Bröst, axlar & åtta ödlor',
  exercises: [{ name: 'Marklyft från låda', sets: [{ reps: 10, weight: 40 }, { reps: 8, weight: 42.5 }] }, { name: 'Räck', sets: [{ reps: 5, weight: 0 }] }]
}
const link = (payload: unknown) => '#pass=' + btoa(Array.from(new TextEncoder().encode(JSON.stringify(payload)), b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const good = { v: 1, date: '2026-07-30', program: 'Ben', exercises: [{ name: 'Benböj', sets: [[10, 40]] }] }

describe('passlänken', () => {
  it('går fram och tillbaka med å, ä, ö och olika set, utan tecken som en adress måste koda', () => {
    const hash = encodeHandover(pass)
    expect(hash).toMatch(/^#pass=[\w-]+$/)
    expect(findHandover(hash)).toEqual(pass)
  })

  it('null när adressen inte bär något pass', () => {
    expect(findHandover('')).toBeNull()
    expect(findHandover('#annat')).toBeNull()
  })

  it('släpper bara igenom de fält den känner till', () => {
    expect(findHandover(link({ ...good, templateId: 'x', exercises: [{ ...good.exercises[0], exerciseId: 'y' }] }))).toEqual({
      date: '2026-07-30', program: 'Ben', exercises: [{ name: 'Benböj', sets: [{ reps: 10, weight: 40 }] }]
    })
  })

  const withSet = (...set: unknown[]) => ({ ...good, exercises: [{ name: 'Benböj', sets: [set] }] })
  it.each<[string, unknown]>([
    ['okänd version', { ...good, v: 2 }],
    ['null', null],
    ['datum i framtiden', { ...good, date: '2026-07-31' }],
    ['datum som inte finns', { ...good, date: '2026-02-30' }],
    ['tomt program', { ...good, program: '  ' }],
    ['inga övningar', { ...good, exercises: [] }],
    ['41 övningar', { ...good, exercises: Array(41).fill(good.exercises[0]) }],
    ['övning null', { ...good, exercises: [null] }],
    ['namn på 81 tecken', { ...good, exercises: [{ name: 'x'.repeat(81), sets: [[1, 1]] }] }],
    ['namn som är ett objekt', { ...good, exercises: [{ name: {}, sets: [[1, 1]] }] }],
    ['inga set', { ...good, exercises: [{ name: 'Benböj', sets: [] }] }],
    ['21 set', { ...good, exercises: [{ name: 'Benböj', sets: Array(21).fill([1, 1]) }] }],
    ['0 reps', withSet(0, 40)],
    ['1000 reps', withSet(1000, 40)],
    ['halva reps', withSet(1.5, 40)],
    ['reps som text', withSet('10', 40)],
    ['negativ vikt', withSet(10, -1)],
    ['501 kg', withSet(10, 501)],
    ['vikt null, som NaN blir i JSON', withSet(10, null)],
    ['tre tal i ett set', withSet(10, 40, 1)]
  ])('kastar för %s', (_, payload) => {
    expect(() => findHandover(link(payload))).toThrow()
  })

  it('kastar för trasig kod och för en för lång länk', () => {
    expect(() => findHandover('#pass=')).toThrow()
    expect(() => findHandover('#pass=%%%')).toThrow()
    expect(() => findHandover(link(good).slice(0, -5))).toThrow()
    expect(() => findHandover('#pass=' + 'A'.repeat(8001))).toThrow('för långt')
    expect(() => encodeHandover({ ...pass, exercises: Array(40).fill({ name: 'x'.repeat(80), sets: Array(20).fill({ reps: 100, weight: 102.75 }) }) })).toThrow('för långt')
  })
})
