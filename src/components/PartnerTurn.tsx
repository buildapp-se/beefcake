import { formatWeight } from '../lib/format'

export interface PartnerRow {
  name: string
  setLabel: string
  /** "40 kg × 10" */
  text: string
  plates: string | null
  /** Vad som ska av och på stången, null när det förra läget är okänt */
  change: string | null
  weight: number
  reps: number
  kgStep: number
  onStep: (field: 'weight' | 'reps', delta: number) => void
}

/** Partnern är på tur: vikten, skivorna och en knapp när setet är gjort. I den stora vilan och som kort i listan. */
export function PartnerTurn({ title, doneLabel, rows, onDone }: { title: string; doneLabel: string; rows: PartnerRow[]; onDone: () => void }) {
  const step = (row: PartnerRow, field: 'weight' | 'reps', delta: number) => {
    const text = `${delta > 0 ? '+' : '−'}${formatWeight(Math.abs(delta))} ${field === 'weight' ? 'kg' : 'rep'}`
    return <button type="button" disabled={delta < 0 && row[field] <= (field === 'weight' ? 0 : 1)} aria-label={`${text}, ${title}, ${row.name}`} onClick={() => row.onStep(field, delta)}>{text}</button>
  }
  return (
    <section class="partner-turn" aria-labelledby="partner-turn-title">
      <h2 id="partner-turn-title" class="turn-title" tabIndex={-1}>{title}</h2>
      {rows.map((row, i) => (
        <div class="partner-turn-set" key={i}>
          <p class="rest-next-name"><strong>{row.name}</strong> <span>{row.setLabel}</span></p>
          <p class="rest-next-load">{row.text}</p>
          {row.change && <p class="plate-change">{row.change}</p>}
          {row.plates && <p>{row.plates}</p>}
          <div class="partner-turn-steps">
            {step(row, 'weight', -row.kgStep)}{step(row, 'weight', row.kgStep)}{step(row, 'reps', -1)}{step(row, 'reps', 1)}
          </div>
        </div>
      ))}
      <button type="button" class="partner-turn-done" onClick={onDone}>{doneLabel}</button>
    </section>
  )
}
