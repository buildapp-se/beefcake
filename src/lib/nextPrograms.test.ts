import { describe, expect, it } from 'vitest'
import { findProgram, inCurrentPrograms, nextPrograms } from './nextPrograms'

const s = (templateName: string, date: string) => ({ templateName, date })

describe('inCurrentPrograms', () => {
  it('omdöpt program får sitt nya namn, raderat faller bort, gammalt id hittas på namnet', () => {
    const pass = (templateId: string, templateName: string) => ({ templateId, templateName, date: '2026-12-29' })
    const programs = [{ id: 'p1', name: 'Drag' }, { id: 'p2', name: 'Ben' }]
    expect(inCurrentPrograms([pass('p1', 'Rygg'), pass('borta', 'Bröst'), pass('gammalt', 'ben')], programs).map(s => s.templateName))
      .toEqual(['Drag', 'Ben'])
  })
})

describe('nextPrograms', () => {
  it('det som väntat längst av de tre senaste programmen kommer först', () => {
    const result = nextPrograms([
      s('Ben', '2026-08-01'),
      s('Rygg', '2026-08-03'),
      s('Bröst', '2026-08-05'),
      s('Ben', '2026-08-07'),
      s('Rygg', '2026-08-09')
    ])
    expect(result).toEqual([
      { name: 'Bröst', date: '2026-08-05' },
      { name: 'Ben', date: '2026-08-07' },
      { name: 'Rygg', date: '2026-08-09' }
    ])
  })

  it('bara de tre senast körda programmen räknas, ett fjärde faller bort', () => {
    const result = nextPrograms([
      s('Kondition', '2026-07-01'),
      s('Ben', '2026-08-01'),
      s('Rygg', '2026-08-03'),
      s('Bröst', '2026-08-05')
    ])
    expect(result.map(p => p.name)).toEqual(['Ben', 'Rygg', 'Bröst'])
  })

  it('ordningen på indata spelar ingen roll', () => {
    const shuffled = [s('Rygg', '2026-08-09'), s('Ben', '2026-08-01'), s('Bröst', '2026-08-05'), s('Ben', '2026-08-07')]
    expect(nextPrograms(shuffled).map(p => p.name)).toEqual(['Bröst', 'Ben', 'Rygg'])
  })

  it('utan historik finns inget nästa pass', () => {
    expect(nextPrograms([])).toEqual([])
  })

  it('senaste datumet behålls om ett program förekommer flera gånger innan rotationen är full', () => {
    const result = nextPrograms([
      s('Bröst', '2026-08-02'),
      s('Rygg', '2026-08-03'),
      s('Ben', '2026-08-04'), // Äldre pass för Ben
      s('Ben', '2026-08-05')  // Senaste passet för Ben
    ])
    // Rotation ska innehålla Bröst, Rygg, Ben med deras senaste datum
    expect(result).toEqual([
      { name: 'Bröst', date: '2026-08-02' },
      { name: 'Rygg', date: '2026-08-03' },
      { name: 'Ben', date: '2026-08-05' }
    ])
  })
})

describe('findProgram', () => {
  const programs = [{ id: 'a', name: 'Ben' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'b' }]
  it('id skiljer två program med samma namn, och går före ett namn', () => {
    expect(findProgram(programs, 'b')).toBe(programs[1])
  })
  it('namnet räcker, utan hänsyn till skiftläge', () => {
    expect(findProgram(programs, 'BEN')).toBe(programs[0])
    expect(findProgram(programs, 'Rygg')).toBeUndefined()
  })
})
