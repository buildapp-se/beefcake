import { useState } from 'preact/hooks'
import type { TrainingPartner } from '../models'
import { formatSets } from '../lib/format'
import { encodeHandover } from '../lib/handover'
import { possessive } from '../lib/partner'
import { Button } from './Button'
import { Card } from './Card'
import { Field } from './Field'

/** Partnerns set efter passet, med länken som öppnar dem i partnerns egen Beefcake. */
export function PartnerHandover({ partner, date, program }: { partner: TrainingPartner; date: string; program: string }) {
  const [status, setStatus] = useState<string | null>(null)
  const [link, setLink] = useState<string | null>(null)

  async function send() {
    setStatus(null)
    let url: string
    try {
      const sets = encodeHandover({ date, program, exercises: partner.exercises.map(e => ({ name: e.exerciseName, sets: e.done })) })
      url = `${window.location.origin}${import.meta.env.BASE_URL}snabb${sets}`
    } catch (err) {
      console.error('Kunde inte göra passlänken:', err)
      setStatus('Det gick inte att göra en länk av passet.')
      return
    }
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ url, title: `Pass: ${program}` })
        return
      } catch (err) {
        // Stängd delningsruta är ett val, inget fel. Allt annat provar urklipp
        if (err instanceof DOMException && err.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setStatus('Länken är kopierad.')
    } catch {
      setLink(url)
      setStatus('Kopiera länken själv:')
    }
  }

  return (
    <Card title={`${possessive(partner.name)} pass`} class="partner-handover">
      <ul class="session-summary-records m-0">
        {partner.exercises.map(e => <li key={e.exerciseId}>{e.exerciseName}: <strong class="tabular-nums">{formatSets(e.done)}</strong></li>)}
      </ul>
      <p class="text-sm m-0 mt mb-sm">Länken öppnar passet i {possessive(partner.name)} Beefcake, där det granskas och sparas.</p>
      <Button variant="secondary" onClick={() => void send()}>Skicka till {partner.name}</Button>
      <p class="text-sm m-0 mt" role="status">{status}</p>
      {link && <Field label="Länk till passet" class="m-0"><input type="text" readOnly value={link} onFocus={e => e.currentTarget.select()} /></Field>}
    </Card>
  )
}
