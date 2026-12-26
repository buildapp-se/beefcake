import { useState } from 'preact/hooks'
import type { ActiveSetEntry } from '../models'
import { formatWeight, parseDecimal } from '../lib/format'

type Field = 'weight' | 'reps'

/**
 * Den fasta panelen för setet på tur. Knapparna ligger på samma plats hela passet, hur många set
 * som än läggs till: tummen ska inte behöva leta.
 */
export function SetDock({ name, setLabel, set, perSide, kgSteps, sameForAll, onSameForAll, onStep, onType, onTypeStart, onUndo, onAddSet, action }: {
  name: string
  setLabel: string
  set: ActiveSetEntry | undefined
  /** Ensidig övning: reps gäller en sida */
  perSide: boolean | undefined
  /** Litet och stort viktsteg */
  kgSteps: readonly [number, number]
  sameForAll: boolean
  onSameForAll: (on: boolean) => void
  onStep: (field: Field, delta: number) => void
  /** null: det skrivna suddades eller går inte att läsa */
  onType: (field: Field, value: number | null) => void
  onTypeStart: () => void
  /** Finns när ändringen jämnade ut set som var olika, eller tog bort något */
  onUndo: (() => void) | null
  onAddSet: () => void
  action: { label: string; onClick: () => void; disabled?: boolean } | null
}) {
  const [small, big] = kgSteps
  const step = (field: Field, delta: number) => {
    const unit = field === 'weight' ? 'kg' : 'rep'
    const text = `${delta > 0 ? '+' : '−'}${formatWeight(Math.abs(delta))}`
    return <button type="button" class="dock-step" disabled={!set} aria-label={`${text} ${unit}`} onClick={() => onStep(field, delta)}>{text}</button>
  }
  return (
    <section class="set-dock" aria-label="Setet på tur">
      <div class="dock-top">
        <p class="m-0"><strong>{name || 'Ny övning'}</strong> <span>{setLabel}</span></p>
      </div>
      <div class="dock-row">
        {step('weight', -big)}{step('weight', -small)}
        <DockField label="Vikt på setet" unit="kg" value={set?.weight} parse={parseKg} onType={v => onType('weight', v)} onStart={onTypeStart} />
        {step('weight', small)}{step('weight', big)}
      </div>
      <div class="dock-row">
        {step('reps', -1)}
        <DockField label={perSide ? 'Reps per sida på setet' : 'Reps på setet'} unit={perSide ? 'per sida' : 'reps'} value={set?.reps} parse={parseReps} onType={v => onType('reps', v)} onStart={onTypeStart} />
        {step('reps', 1)}
        {onUndo ? <button type="button" class="dock-same dock-undo" onClick={onUndo}>Ångra</button> : <label class="dock-same">
          <input type="checkbox" checked={sameForAll} onChange={e => onSameForAll(e.currentTarget.checked)} />
          <span>Ändra alla set</span>
        </label>}
      </div>
      <div class="dock-row">
        <button type="button" class="dock-add" onClick={onAddSet}>+ Set</button>
        <button type="button" class="dock-go" disabled={!action || action.disabled} onClick={action?.onClick}>{action?.label ?? 'Klar'}</button>
      </div>
    </section>
  )
}

function parseKg(text: string): number | null {
  const kg = parseDecimal(text)
  return kg === null ? null : Math.max(0, Math.min(500, kg))
}

function parseReps(text: string): number | null {
  const reps = Number.parseInt(text, 10)
  return reps >= 1 ? Math.min(100, reps) : null
}

/** Töms när man trycker, så en ny vikt skrivs direkt. Tomt eller ogiltigt ändrar inget. */
function DockField({ label, unit, value, parse, onType, onStart }: {
  label: string
  unit: string
  value: number | undefined
  parse: (text: string) => number | null
  onType: (value: number | null) => void
  onStart: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = value === undefined ? '' : formatWeight(value)
  return (
    <label class="dock-field">
      <input
        type="text"
        inputMode={unit === 'kg' ? 'decimal' : 'numeric'}
        enterKeyHint="done"
        aria-label={label}
        disabled={value === undefined}
        placeholder={shown}
        value={draft ?? shown}
        onFocus={() => { setDraft(''); onStart() }}
        onInput={e => {
          const text = e.currentTarget.value
          setDraft(text)
          onType(parse(text))
        }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={() => setDraft(null)}
      />
      <span aria-hidden="true">{unit}</span>
    </label>
  )
}
