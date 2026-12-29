import { useState } from 'preact/hooks'
import type { ActiveSetEntry } from '../models'
import { isWorkSet, quickSets, quickSummary } from '../lib/dayPlan'
import { formatSets } from '../lib/format'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { QuickRows, readRow, rowsProblem, toRow } from './QuickRows'

/** Det pågående passet på en rad per övning, för den som inte bockat längs vägen. Listan rörs först när passet sparas. */
export function QuickFinish<T extends { exerciseName: string; setEntries: ActiveSetEntry[] }>({ exercises, saving, failed, onSave, onClose }: {
  exercises: readonly T[]
  saving: boolean
  failed: boolean
  onSave: (exercises: T[]) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState(() => exercises.map(e => {
    const work = e.setEntries.filter(isWorkSet)
    const mixed = work.some(s => s.weight !== work[0].weight || s.reps !== work[0].reps)
    return { ...toRow(e.exerciseName, quickSummary(work)), done: work.length > 0, ...(mixed ? { detail: `Nu: ${formatSets(work)}` } : {}) }
  }))
  const problem = rowsProblem(rows)

  function save() {
    onSave(exercises.flatMap((e, i) => {
      const set = rows[i].done ? readRow(rows[i]) : null
      return set ? [{ ...e, setEntries: quickSets(e.setEntries, set) }] : []
    }))
  }

  return (
    <Dialog class="quick-dialog" labelledBy="quick-finish-title" onClose={onClose}>
      <h2 id="quick-finish-title" class="m-0 mb-sm">Snabblogga passet</h2>
      <p class="text-sm m-0 mb-sm">Bocka ur det du inte körde och ändra det som skiljer. Sedan är passet klart.</p>
      <QuickRows rows={rows} onChange={setRows} />
      {problem && <p class="text-xs text-danger m-0 mt" role="alert">{problem}</p>}
      {failed && <p class="field-error" role="alert">Kunde inte spara passet. Försök igen.</p>}
      <div class="flex gap-sm mt justify-end">
        <Button variant="secondary" onClick={onClose}>Tillbaka</Button>
        <Button disabled={saving || problem !== null || !rows.some(r => r.done)} onClick={save}>{saving ? 'Sparar…' : 'Slutför och spara'}</Button>
      </div>
    </Dialog>
  )
}
