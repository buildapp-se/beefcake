import type { SetEntry } from '../models'
import { formatWeight, parseDecimal } from '../lib/format'

export interface QuickRow {
  exerciseId?: string
  name: string
  done: boolean
  sets: string
  reps: string
  weight: string
  /** Seten som de är, när de skiljer sig åt: raden kan bara visa ett värde */
  detail?: string
  /** Seten ur en passlänk: en orörd rad sparar precis dem */
  lifted?: SetEntry[]
}

export const toRow = (name: string, set: SetEntry, exerciseId?: string): QuickRow =>
  ({ exerciseId, name, done: true, sets: String(set.sets), reps: String(set.reps), weight: formatWeight(set.weight) })

const wholeNumber = (text: string, max: number): number | null => /^\d+$/.test(text.trim()) && +text >= 1 && +text <= max ? +text : null

/** Radens set, eller null när något av talen inte går att läsa. Tom vikt är bara kroppen. */
export function readRow(row: QuickRow): SetEntry | null {
  const sets = wholeNumber(row.sets, 20)
  const reps = wholeNumber(row.reps, 999)
  const weight = row.weight.trim() === '' ? 0 : parseDecimal(row.weight)
  return sets === null || reps === null || weight === null || weight < 0 || weight > 500 ? null : { sets, reps, weight }
}

export function rowsProblem(rows: readonly QuickRow[]): string | null {
  const row = rows.find(r => r.done && readRow(r) === null)
  return row ? `Kontrollera talen för ${row.name}: 1 till 20 set, minst 1 rep, högst 500 kg.` : null
}

/** Snabbloggningens rader, en per övning: på `/snabb` och i ett pågående pass. */
export function QuickRows({ rows, onChange }: { rows: readonly QuickRow[]; onChange: (rows: QuickRow[]) => void }) {
  if (rows.length === 0) return null
  const update = (idx: number, patch: Partial<QuickRow>) => onChange(rows.map((r, i) => i === idx ? { ...r, ...patch } : r))
  const field = (row: QuickRow, idx: number, key: 'sets' | 'reps' | 'weight', label: string) => (
    <input type="text" inputMode={key === 'weight' ? 'decimal' : 'numeric'} aria-label={`${label}, ${row.name}`} value={row[key]} disabled={!row.done} onFocus={e => e.currentTarget.select()} onInput={e => update(idx, { [key]: e.currentTarget.value })} />
  )
  return (
    <>
      <div class="quick-row quick-head" aria-hidden="true"><span>Övning</span><span>Set</span><span>Reps</span><span>Kg</span></div>
      {rows.map((row, idx) => (
        <div class="quick-row" key={idx} role="group" aria-label={row.name}>
          <label><input type="checkbox" checked={row.done} onChange={e => update(idx, { done: e.currentTarget.checked })} />{row.name}</label>
          {field(row, idx, 'sets', 'Set')}
          {field(row, idx, 'reps', 'Reps')}
          {field(row, idx, 'weight', 'Kg')}
          {row.done && row.detail && <small class="quick-detail">{row.detail}</small>}
        </div>
      ))}
    </>
  )
}
