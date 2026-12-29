import type { BeefcakeLevel } from './streak'

/**
 * Var huvudet sitter på varje Cartman-bild, så att ett eget foto hamnar under mössan.
 * Uppmätt för hand på bilderna i src/assets/beefcake: byts en bild ska raden mätas om.
 * Enheten är 480 delar av bildens sida, oavsett hur stor filen är.
 */
export const GRID = 480

export type FigureKind = 'celebrate' | 'plateau'
export type FigureKey = `${'' | `${FigureKind}-`}${BeefcakeLevel}`

/** Huvudets ellips, lutning medurs i grader, och mössbandets underkant räknad från cy (vid sidorna och mitt fram). bandTilt sänker bandet åt höger och höjer det åt vänster, när huvudet är vridet. */
interface Head { cx: number; cy: number; rx: number; ry: number; rot: number; bandEdge: number; bandMid: number; bandTilt: number }

const head = (cx: number, cy: number, rx: number, ry: number, rot: number, bandEdge: number, bandMid: number, bandTilt = 0): Head =>
  ({ cx, cy, rx, ry, rot, bandEdge, bandMid, bandTilt })

export const HEADS: Record<FigureKey, Head> = {
  '1': head(236, 205, 139, 113, 0, -13, -53),
  '2': head(239, 146, 117, 94, 0, -6, -41),
  '3': head(240, 205, 140, 113, 0, -15, -50),
  '4': head(239, 97, 89, 70, 0, -4, -32),
  '5': head(309, 298, 47, 36, 18, -2, -16),
  '6': head(258, 109, 65, 50, 4, -2, -22),
  '7': head(240, 128, 50, 40, 0, -2, -18),
  'celebrate-1': head(236, 157, 96, 90, 22, -7, -19, 3),
  'celebrate-2': head(238, 137, 82, 74, 19, -3, -13, 1),
  'celebrate-3': head(226, 113, 73, 68, 16, -1, -10, 6),
  'celebrate-4': head(229, 103, 71, 68, 16, -8, -13, 6),
  'celebrate-5': head(230, 98, 65, 60, 16, -6, -12, 6),
  'celebrate-6': head(240, 113, 60, 52, 16, -8, -14, 4),
  'celebrate-7': head(215, 172, 40, 36, 16, -4, -6, 4),
  'plateau-1': head(244, 142, 81, 66, 2, 0, -22),
  'plateau-2': head(242, 130, 76, 63, 4, -2, -22),
  'plateau-3': head(243, 129, 76, 63, 4, -2, -24),
  'plateau-4': head(243, 130, 75, 62, 4, -3, -22),
  'plateau-5': head(246, 196, 61, 47, 6, -3, -19),
  'plateau-6': head(257, 121, 61, 51, 6, -4, -23),
  'plateau-7': head(244, 163, 40, 33, 4, -3, -12)
}

export function figureKey(level: BeefcakeLevel, kind?: FigureKind): FigureKey {
  return `${kind ? `${kind}-` as const : ''}${level}`
}

/** Fotots cirkel i huvudets eget rutnät (origo i cx, cy): lågt på huvudet, i firandet åt vänster dit han tittar. */
export function faceCircle(key: FigureKey): { x: number; y: number; r: number } {
  const { rx, ry } = HEADS[key]
  const celebrate = key.startsWith('celebrate')
  const r = (celebrate ? 0.76 : 0.86) * ry
  return { x: celebrate ? -0.27 * rx : 0, y: ry - r + 1, r }
}

/** Mössbandets underkant vid x, i huvudets rutnät. */
export function bandAt(key: FigureKey, x: number): number {
  const { rx, bandEdge, bandMid, bandTilt } = HEADS[key]
  return bandMid + (bandEdge - bandMid) * (x / rx) ** 2 + bandTilt * x / rx
}

/** Fotots kontur: cirkeln, avskuren längs mössbandet så att mössan ligger ovanpå. */
export function maskPoints(key: FigureKey): [number, number][] {
  const { x, y, r } = faceCircle(key)
  return Array.from({ length: 120 }, (_, i) => {
    const angle = (i / 120) * 2 * Math.PI
    const px = x + r * Math.cos(angle)
    return [px, Math.max(y + r * Math.sin(angle), bandAt(key, px) + 1)]
  })
}

/** Kvadraten kring huvudet för den lilla avataren, helt inne i bilden. */
export function headCrop(key: FigureKey): { x: number; y: number; side: number } {
  const { cx, cy, rx } = HEADS[key]
  const side = 2.6 * rx
  const inside = (start: number) => Math.min(Math.max(start, 0), GRID - side)
  return { x: inside(cx - side / 2), y: inside(cy - side / 2), side }
}

/**
 * Hur fotot ligger i cirkeln. x och y är punkten i fotot som hamnar i cirkelns mitt, räknad från fotots
 * mitt i korta sidor, så att zoom och lutning alltid sker kring det som syns. Zoom 1: kortsidan fyller cirkeln.
 */
export interface Placement { x: number; y: number; zoom: number; tilt: number }

export const MAX_ZOOM = 6
export const MAX_TILT = 30

/** Håller fotot så att det alltid täcker hela cirkeln. */
export function clampPlacement(p: Placement, width: number, height: number): Placement {
  const zoom = Math.min(Math.max(p.zoom, 1), MAX_ZOOM)
  const short = Math.min(width, height)
  const limit = (value: number, side: number) => {
    const room = side / short / 2 - 0.5 / zoom
    return Math.min(Math.max(value, -room), room)
  }
  return { x: limit(p.x, width), y: limit(p.y, height), zoom, tilt: Math.min(Math.max(p.tilt, -MAX_TILT), MAX_TILT) }
}

/** Flyttar fotot dx, dy på skärmen, räknat i cirkelns diameter. */
export function movePlacement(p: Placement, dx: number, dy: number): Placement {
  const angle = p.tilt * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { ...p, x: p.x - (dx * cos + dy * sin) / p.zoom, y: p.y - (dy * cos - dx * sin) / p.zoom }
}
