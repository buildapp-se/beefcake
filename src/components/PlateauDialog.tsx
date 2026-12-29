import { useState } from 'preact/hooks'
import { formatWeight } from '../lib/format'
import type { BeefcakeLevel } from '../lib/streak'
import { BeefcakeImage } from './BeefcakeBadge'
import { Dialog } from './Dialog'

export interface PlateauItem {
  exerciseId: string
  name: string
  weight: number
  reps: number
  /** Antal pass i rad med samma vikt och reps */
  run: number
  step: number
}

export type PlateauChoice = 'test' | 'step' | 'no'

/**
 * "Vill du höja?": en gång per pass när minst en övning står på platå. Escape och klick utanför
 * stänger som "Nä".
 */
export function PlateauDialog({ items, level, onChoose }: {
  items: PlateauItem[]
  /** Den inloggades nivå, för Cartman på platån. Null för gäster och utan moln */
  level: BeefcakeLevel | null
  onChoose: (choice: PlateauChoice, heldIds: string[]) => void
}) {
  const [held, setHeld] = useState<string[]>([])

  const steps = new Set(items.map(i => i.step))
  // Bara kroppen (0 kg) höjs med en rep, inte med kilon: då skrivs steget inte ut som ett tal
  const stepText = steps.size === 1 && items.every(i => i.weight > 0) ? `+${formatWeight(items[0].step)} kg` : 'ett steg upp'

  return (
    <Dialog class="plateau-dialog" labelledBy="plateau-dialog-title" initialFocus=".plateau-choice" onClose={() => onChoose('no', held)}>
      {level && <BeefcakeImage class="plateau-dialog-image" level={level} kind="plateau" alt="" width="140" height="140" />}
      <h2 id="plateau-dialog-title" class="m-0 mb-sm">Vill du höja?</h2>
      {/* Frågan kommer varje pass så länge något står still: säg vilka den gäller, annars ser den ut som en repris */}
      <p class="text-sm text-muted m-0 mb-sm">
        {items.length === 1 ? 'En övning i dagens pass har stått still.' : `${items.length} övningar i dagens pass har stått still.`} Övningar du redan höjt är inte med.
      </p>
      <ul class="plateau-list">
        {items.map(item => (
          <li key={item.exerciseId}>
            <span>
              <strong>{item.name}</strong>: samma vikt och reps {item.run} pass i rad
              <span class="text-muted tabular-nums"> ({item.weight > 0 ? `${formatWeight(item.weight)} kg × ${item.reps}` : `kroppsvikt × ${item.reps}`})</span>
            </span>
            <label class="plateau-hold">
              <input
                type="checkbox"
                checked={held.includes(item.exerciseId)}
                onChange={() => setHeld(prev => prev.includes(item.exerciseId) ? prev.filter(id => id !== item.exerciseId) : [...prev, item.exerciseId])}
              />
              Håll vikten med flit
            </label>
          </li>
        ))}
      </ul>
      <div class="plateau-choices">
        <button type="button" class="btn btn-primary plateau-choice" onClick={() => onChoose('test', held)}>
          <strong>BEEFCAKE!</strong>
          <span>Test: ett set med max reps, så räknar appen ut nästa vikt.</span>
        </button>
        <button type="button" class="btn btn-secondary plateau-choice" onClick={() => onChoose('step', held)}>
          <strong>Höj bara ett steg</strong>
          <span>Inget test: {stepText} direkt i dag.</span>
        </button>
        <button type="button" class="btn btn-secondary plateau-choice" onClick={() => onChoose('no', held)}>
          <strong>Nä, jag fiser på som vanligt</strong>
          <span>Frågar igen nästa pass.</span>
        </button>
      </div>
    </Dialog>
  )
}
