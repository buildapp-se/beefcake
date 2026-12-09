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
      weightPerSide = Math.round(weightPerSide * 100) / 100
    }
  }

  return {
    platesPerSide,
    remainingWeight: Math.round(weightPerSide * 2 * 100) / 100
  }
}

/** "20 + 10 + 2,5 per sida", eller "bara stången" när vikten inte överstiger stången. */
export function formatPlatesPerSide(targetWeight: number, barWeight: number): string {
  const { platesPerSide, remainingWeight } = calculatePlates(targetWeight, barWeight)
  const rest = remainingWeight > 0 ? `, ${formatWeight(remainingWeight)} kg saknas` : ''
  if (platesPerSide.length === 0) return `bara stången (${formatWeight(barWeight)} kg)${rest}`
  const parts = platesPerSide.flatMap(p => Array.from({ length: p.count }, () => formatWeight(p.weight)))
  return `${parts.join(' + ')} per sida${rest}`
}
