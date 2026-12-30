export interface NextSet {
  name: string
  setLabel: string
  /** "60 kg × 10" */
  text: string
  plates: string | null
  /** Träna två: skivorna som ska av och på efter partnerns set */
  change?: string | null
  /** Väntande förslag eller knuff på övningens kort, som den stora vilan täcker */
  offer: { label: string; take: () => void } | null
}

export interface DoneSet {
  name: string
  text: string
  reps: number
  onStep: (delta: number) => void
}

/**
 * Innehållet i den stora vilan: vad som kommer härnäst, och rättning av setet du nyss gjorde.
 * Träna två: `compact` medan partnern är på tur, `turn` när det blivit din tur igen.
 */
export function RestNext({ newExercise, next, done, compact = false, turn }: {
  newExercise: boolean
  next: NextSet[]
  done: DoneSet[]
  compact?: boolean
  turn?: { title: string; undoLabel: string; onUndo: () => void }
}) {
  // Två likadana knappar i ett superset behöver övningens namn för skärmläsare
  const which = (d: DoneSet) => done.length > 1 ? `, ${d.name}` : ''
  return (
    <>
      {compact ? next.length > 0 && <p class="rest-next-compact">Sedan du: {next.map(n => `${n.name} ${n.text}`).join(', ')}</p> : <div class={`rest-next${next.length > 1 ? ' rest-next-superset' : ''}`}>
        {turn ? <h2 class="turn-title" tabIndex={-1}>{turn.title}</h2> : <h2>{newExercise ? 'Nästa övning' : 'Härnäst'}</h2>}
        {next.map((n, i) => (
          <div class="rest-next-set" key={i}>
            <p class="rest-next-name"><strong>{n.name}</strong> <span>{n.setLabel}</span></p>
            <p class="rest-next-load">{n.text}</p>
            {n.change && <p class="plate-change">{n.change}</p>}
            {n.plates && <p class="rest-next-plates">{n.plates}</p>}
            {n.offer && <button type="button" onClick={n.offer.take}>{n.offer.label}</button>}
          </div>
        ))}
        {turn && <button type="button" class="turn-undo" onClick={turn.onUndo}>{turn.undoLabel}</button>}
      </div>}
      {done.length > 0 && <div class="rest-done">
        {done.map((d, i) => (
          <div class="rest-done-set" key={i}>
            <p>Nyss: {d.name} <strong>{d.text}</strong></p>
            <button type="button" disabled={d.reps <= 1} aria-label={`−1 rep på setet du nyss gjorde${which(d)}`} onClick={() => d.onStep(-1)}>−1</button>
            <button type="button" aria-label={`+1 rep på setet du nyss gjorde${which(d)}`} onClick={() => d.onStep(1)}>+1</button>
          </div>
        ))}
      </div>}
    </>
  )
}
