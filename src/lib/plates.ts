import { formatWeight } from './format'

/** Skivor per sida, tyngst först. Färgerna bor i PlateCalculator, det här är bara vikterna. */
export const PLATE_WEIGHTS = [25, 20, 15, 10, 5, 2.5, 1.25] as const

/** Stångvikt per utrustning, övningens egen stång (Exercise.barWeight) går före. Utan känd stång finns inga plattor att räkna. */
export function barWeightFor(equipment: string | undefined, own?: number): number | null {
  if (own !== undefined) return own
  if (equipment === 'skivstång') return 20
  if (equipment === 'ez-stång') return 10
  return null
}

export function calculatePlates(targetWeight: number, barWeight = 20): { platesPerSide: { weight: number; count: number }[]; remainingWeight: number } {
  if (targetWeight <= barWeight) {
    return { platesPerSide: [], remainingWeight: 0 }
  }

  let weightPerSide = (targetWeight - barWeight) / 2
  const platesPerSide: { weight: number; count: number }[] = []

  for (const weight of PLATE_WEIGHTS) {
    const count = Math.floor(weightPerSide / weight)
    if (count > 0) {
      platesPerSide.push({ weight, count })
      weightPerSide -= count * weight
      // Tre decimaler: halva resten av 102,75 kg är 0,125
      weightPerSide = Math.round(weightPerSide * 1000) / 1000
    }
  }

  return {
    platesPerSide,
    remainingWeight: Math.round(weightPerSide * 2 * 100) / 100
  }
}

/** Det som sitter på stången: skivorna per sida, innerst först, och kilona som inte gick att lasta. */
export interface BarLoad { plates: number[]; missing: number }

export function barLoad(weight: number, barWeight: number): BarLoad {
  const { platesPerSide, remainingWeight } = calculatePlates(weight, barWeight)
  return { plates: platesPerSide.flatMap(p => Array<number>(p.count).fill(p.weight)), missing: remainingWeight }
}

/**
 * Två lyftare på samma stång. Den lättare vikten lastas som vanligt, den tyngre är samma skivor plus
 * skillnaden: de inre sitter kvar och bara skillnaden flyttas. Första laddningen hör till `a`.
 */
export function pairPlates(a: number, b: number, barWeight: number): [BarLoad, BarLoad] {
  const light = barLoad(Math.min(a, b), barWeight)
  const onBar = barWeight + 2 * light.plates.reduce((sum, p) => sum + p, 0)
  const extra = barLoad(Math.max(a, b), onBar)
  const heavy: BarLoad = { plates: [...light.plates, ...extra.plates], missing: extra.missing }
  return a <= b ? [light, heavy] : [heavy, light]
}

const perSide = (plates: readonly number[]) => plates.map(formatWeight).join(' + ')

/** Vad som ska av och på för att gå från en laddning till nästa. */
export function plateChange(from: readonly number[], to: readonly number[]): string {
  const without = (list: readonly number[], other: readonly number[]) => {
    const left = [...other]
    return list.filter(p => {
      const at = left.indexOf(p)
      if (at !== -1) left.splice(at, 1)
      return at === -1
    })
  }
  const off = without(from, to)
  const on = without(to, from)
  if (off.length + on.length === 0) return 'Samma skivor, rör inte stången'
  if (on.length === 0) return `Ta av ${perSide(off)} per sida`
  return `${off.length > 0 ? `Ta av ${perSide(off)}, lägg` : 'Lägg'} på ${perSide(on)} per sida`
}

/** "20 + 10 + 2,5 per sida", eller "bara stången" när vikten inte överstiger stången. */
export function formatBarLoad({ plates, missing }: BarLoad, barWeight: number): string {
  const rest = missing > 0 ? `, ${formatWeight(missing)} kg saknas` : ''
  return `${plates.length === 0 ? `bara stången (${formatWeight(barWeight)} kg)` : `${perSide(plates)} per sida`}${rest}`
}

export function formatPlatesPerSide(targetWeight: number, barWeight: number): string {
  return formatBarLoad(barLoad(targetWeight, barWeight), barWeight)
}
