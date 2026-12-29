/** Vikt med svensk notation: decimalkomma, mellanslag som tusentalsavgränsare. */
export function formatWeight(kg: number): string {
  return kg.toLocaleString('sv-SE', { maximumFractionDigits: 2 })
}

/**
 * Tolkar ett tal skrivet med komma eller punkt som decimaltecken, ogiltig text ger null.
 * `<input type="number">` följer webbläsarens/OS-lokal för decimaltecken, så komma eller
 * punkt (beroende på lokal) godkänns aldrig; det här är den enda parsern, använd den överallt
 * vikt eller andra decimaltal skrivs in som text.
 */
export function parseDecimal(text: string): number | null {
  // Blanksteg bort först, även hårt mellanslag: "1 000,5" är svensk tusentalsavgränsning
  // och blev annars tyst 1, eftersom parseFloat stannar vid första mellanslaget.
  const n = parseFloat(text.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** onBlur för sifferfält vars ändringshanterare inte sparar tomt: fältet visar det sparade värdet igen. */
export function restoreIfEmpty(saved: number) {
  return (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    if (input.value === '') input.value = String(saved)
  }
}

/** Ett set som text: "82,5 kg × 8", med "@8" efter när RPE finns. Vikt 0 betyder kroppsvikt eller kondition. */
export function formatSet(set: { weight: number; reps: number; rpe?: number }): string {
  const base = set.weight > 0 ? `${formatWeight(set.weight)} kg × ${set.reps}` : `${set.reps} reps`
  return set.rpe ? `${base} @${formatWeight(set.rpe)}` : base
}

/** Kompakt set för trånga celler: "27,5×10", kroppsvikt "12 reps". */
export function formatSetCompact(set: { weight: number; reps: number }): string {
  return set.weight > 0 ? `${formatWeight(set.weight)}×${set.reps}` : `${set.reps} reps`
}

/**
 * En rad per utfört set. Excel-passen bär "3 × 12" som en rad med `sets: 3`; utan det här
 * visades de som ett set. `sets` under 1 visas som ett, raden finns ju.
 */
export function bySets<T extends { sets?: number }>(entries: readonly T[]): T[] {
  return entries.flatMap(e => Array<T>(Math.max(1, e.sets ?? 1)).fill(e))
}

/** Flera set på en rad, lika set i följd ihop: "82,5 kg × 8 (2 set), 82,5 kg × 7". */
export function formatSets(sets: { weight: number; reps: number; rpe?: number; sets?: number }[]): string {
  return joinSetTexts(bySets(sets).map(formatSet))
}

/** "mars", "mars och maj", "januari, mars och maj". */
export function joinAnd(items: string[]): string {
  return new Intl.ListFormat('sv').format(items)
}

/** Lika texter i följd slås ihop till "x (N set)". */
export function joinSetTexts(texts: string[]): string {
  const runs: { text: string; n: number }[] = []
  for (const text of texts) {
    const last = runs[runs.length - 1]
    if (last?.text === text) last.n++
    else runs.push({ text, n: 1 })
  }
  return runs.map(r => r.n > 1 ? `${r.text} (${r.n} set)` : r.text).join(', ')
}
