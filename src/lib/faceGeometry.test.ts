import { describe, expect, it } from 'vitest'
import { bandAt, clampPlacement, faceCircle, figureKey, GRID, headCrop, HEADS, maskPoints, movePlacement, type FigureKey, type Placement } from './faceGeometry'
import type { BeefcakeLevel } from './streak'

const LEVELS: BeefcakeLevel[] = [1, 2, 3, 4, 5, 6, 7]
const KEYS = Object.keys(HEADS) as FigureKey[]

describe('huvudena', () => {
  it('finns för alla 21 bilder', () => {
    expect([...KEYS].sort()).toEqual(LEVELS.flatMap(l => [figureKey(l), figureKey(l, 'celebrate'), figureKey(l, 'plateau')]).sort())
  })

  it.each(KEYS)('%s: cirkeln och beskärningen ligger inne i bilden', key => {
    const { cx, cy, rot } = HEADS[key]
    const c = faceCircle(key)
    const a = rot * Math.PI / 180
    const x = cx + c.x * Math.cos(a) - c.y * Math.sin(a)
    const y = cy + c.x * Math.sin(a) + c.y * Math.cos(a)
    for (const v of [x - c.r, y - c.r]) expect(v).toBeGreaterThanOrEqual(0)
    for (const v of [x + c.r, y + c.r]) expect(v).toBeLessThanOrEqual(GRID)
    const crop = headCrop(key)
    expect(Math.min(crop.x, crop.y)).toBeGreaterThanOrEqual(0)
    expect(Math.max(crop.x, crop.y) + crop.side).toBeLessThanOrEqual(GRID)
  })

  it.each(KEYS)('%s: fotot går aldrig upp på mössan', key => {
    for (const [x, y] of maskPoints(key)) expect(y).toBeGreaterThan(bandAt(key, x))
  })
})

/** Var fotot hamnar i cirkeln: en punkt i fotot (korta sidor från mitten) till skärmen (diametrar från mitten). */
function onScreen(p: Placement, x: number, y: number): [number, number] {
  const a = p.tilt * Math.PI / 180
  const [dx, dy] = [(x - p.x) * p.zoom, (y - p.y) * p.zoom]
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]
}

describe('fotots läge', () => {
  it.each([[300, 400], [400, 300], [100, 100], [2000, 10]])('ett foto på %i × %i täcker alltid cirkeln', (w, h) => {
    const short = Math.min(w, h)
    for (const wild of [{ x: 9, y: -9, zoom: 0, tilt: 90 }, { x: -9, y: 9, zoom: 2.5, tilt: -12 }, { x: 9, y: 9, zoom: 99, tilt: 0 }]) {
      const p = clampPlacement(wild, w, h)
      // Cirkelns radie i fotots enhet får plats åt alla håll
      expect(w / short / 2 - Math.abs(p.x)).toBeGreaterThanOrEqual(0.5 / p.zoom - 1e-9)
      expect(h / short / 2 - Math.abs(p.y)).toBeGreaterThanOrEqual(0.5 / p.zoom - 1e-9)
      expect(p.zoom).toBeGreaterThanOrEqual(1)
      expect(Math.abs(p.tilt)).toBeLessThanOrEqual(30)
    }
  })

  it('följer fingret också när fotot är lutat och inzoomat', () => {
    const before = { x: 0.1, y: -0.2, zoom: 2, tilt: 30 }
    const [x0, y0] = onScreen(before, 0.3, 0.1)
    const [x1, y1] = onScreen(movePlacement(before, 0.25, -0.1), 0.3, 0.1)
    expect(x1 - x0).toBeCloseTo(0.25)
    expect(y1 - y0).toBeCloseTo(-0.1)
  })
})
