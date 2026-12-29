import { loadPercent, stepLoad, type DayLoad } from '../lib/dayPlan'

/** Vikter i dag i steg: varje tryck läggs på det förra. Överst för hela passet, i kortet för övningen. */
export function LoadStepper({ label, name, load, small = false, onChange }: {
  label: string
  /** Vad stegen gäller, för skärmläsare */
  name: string
  load: DayLoad
  small?: boolean
  onChange: (load: number) => void
}) {
  const step = (percent: number) => {
    const next = stepLoad(load, percent)
    return <button type="button" disabled={next === load} aria-label={`${name} ${Math.abs(percent)} procent ${percent < 0 ? 'lättare' : 'tyngre'}`} onClick={() => onChange(next)}>{percent < 0 ? '−' : '+'}{Math.abs(percent)} %</button>
  }
  return (
    <div class={`load-stepper mb-sm${small ? ' load-stepper-small' : ''}`} role="group" aria-label={`Vikter i dag, ${name}`}>
      {step(-10)}{step(-5)}
      {/* 'step' finns bara i pass som påbörjades före 2026-12-29 */}
      <p class="m-0" role="status"><span>{label}</span> <strong>{load === 'step' ? '+ Lite' : load === 1 ? 'Vanligt' : `${load < 1 ? '−' : '+'}${Math.abs(loadPercent(load))} %`}</strong></p>
      {step(5)}{step(10)}
    </div>
  )
}
