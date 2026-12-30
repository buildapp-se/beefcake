import { useState } from 'preact/hooks'
import type { Exercise, SetEntry, TrainingPartner } from '../models'
import { isWorkSet, quickSummary } from '../lib/dayPlan'
import { barPartnerWeight, currentSet, planPartner, possessive } from '../lib/partner'
import type { RememberedPartner } from '../services/partnerService'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { Field } from './Field'
import { QuickRows, readRow, rowsProblem, toRow, type QuickRow } from './QuickRows'

/** Vem du tränar med och vad hen lyfter: en rad per övning i passet. */
export function PartnerDialog({ exercises, catalogue, partner, remembered, onSave, onRemove, onClose }: {
  exercises: readonly { exerciseId: string; exerciseName: string; setEntries: SetEntry[] }[]
  catalogue: readonly Exercise[]
  partner: TrainingPartner | null
  remembered: RememberedPartner | null
  onSave: (partner: TrainingPartner) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(partner?.name ?? remembered?.name ?? '')
  const [confirming, setConfirming] = useState(false)
  // Samma övning på två kort är en rad: partnerns set räknas per övning
  const [own] = useState(() => exercises.filter((e, i) => e.exerciseName.trim() && exercises.findIndex(x => x.exerciseId === e.exerciseId) === i))
  const [rows, setRows] = useState<QuickRow[]>(() => own.map(e => {
    const now = partner?.exercises.find(x => x.exerciseId === e.exerciseId)
    if (now) {
      const set = currentSet(now) ?? now.done[now.done.length - 1]
      return toRow(e.exerciseName, { ...set, sets: now.planned.length, weight: barPartnerWeight(now) }, e.exerciseId)
    }
    const last = remembered?.last[e.exerciseId]
    const mine = quickSummary(e.setEntries.filter(isWorkSet))
    const row = toRow(e.exerciseName, last ?? { ...mine, sets: Math.min(20, mine.sets) }, e.exerciseId)
    // Din vikt är ingen gissning om partnerns. Kör du utan vikt gör partnern troligen det också
    return { ...row, done: !partner, weight: last || mine.weight === 0 ? row.weight : '' }
  }))
  const doneSets = partner?.exercises.reduce((sum, e) => sum + e.done.length, 0) ?? 0
  // Tomt betyder bara kroppen i readRow: på en viktövning är det en glömd vikt
  const missing = rows.filter(r => r.done && r.weight.trim() === '' && catalogue.find(e => e.id === r.exerciseId)?.kind !== 'bodyweight')
  const problem = rowsProblem(rows)
  const hint = !name.trim() ? 'Skriv ett namn.'
    : missing.length > 0 ? `Fyll i vikterna: ${missing.map(r => r.name).join(', ')}. Skriv 0 för bara kroppen.`
    : !rows.some(r => r.done) ? 'Bocka i minst en övning.' : null

  function save() {
    onSave(planPartner(name.trim(), rows.map((r, i) => ({ exerciseId: own[i].exerciseId, exerciseName: own[i].exerciseName, set: r.done ? readRow(r) : null })), partner))
  }

  if (confirming && partner) return (
    <Dialog key="confirm" labelledBy="partner-remove-title" onClose={() => setConfirming(false)}>
      <h2 id="partner-remove-title" class="m-0 mb-sm">Träna själv i dag?</h2>
      <p>{possessive(partner.name)} {doneSets} set i det här passet försvinner.</p>
      <div class="flex gap mt justify-end">
        <Button variant="secondary" onClick={() => setConfirming(false)}>Tillbaka</Button>
        <Button variant="danger" onClick={onRemove}>Ta bort</Button>
      </div>
    </Dialog>
  )

  return (
    <Dialog key="edit" class="quick-dialog" labelledBy="partner-dialog-title" onClose={onClose}>
      <h2 id="partner-dialog-title" class="m-0 mb-sm">{partner ? `Ändra ${possessive(partner.name)} vikter` : 'Vem tränar du med?'}</h2>
      {!partner && <p class="text-sm m-0 mb-sm">Ni turas om vid stången. Efter ditt set visar telefonen vems tur det är och vilka skivor som ska av eller på.</p>}
      <Field label="Namn" class="mb-sm">
        <input type="text" maxLength={20} autocomplete="off" value={name} onInput={e => setName(e.currentTarget.value)} />
      </Field>
      <QuickRows rows={rows} onChange={setRows} />
      {problem ? <p class="text-xs text-danger m-0 mt" role="alert">{problem}</p> : hint && <p class="text-sm m-0 mt" role="status">{hint}</p>}
      <div class="flex flex-wrap gap-sm mt justify-end">
        {partner && <Button variant="secondary" class="text-danger partner-remove" onClick={() => doneSets > 0 ? setConfirming(true) : onRemove()}>Träna själv i dag</Button>}
        <Button variant="secondary" onClick={onClose}>Tillbaka</Button>
        <Button disabled={problem !== null || hint !== null} onClick={save}>Kör</Button>
      </div>
    </Dialog>
  )
}
