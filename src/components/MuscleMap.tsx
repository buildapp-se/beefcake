import { useEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'
import { daysAgoText } from '../lib/date'
import { classifyWeeklySets } from '../lib/hypertrophy'
import { FIGURE_GROUPS, longestWait, type MuscleStatus } from '../lib/muscleMap'
import { Card } from './Card'

type Figure = typeof import('../data/bodyFigure').BODY_FIGURE

// Beskurna till kroppen, så att musklerna blir så stora som möjligt att träffa
const VIEW_BOX = { front: '45 88 640 1262', back: '765 88 640 1262' }

const loadClass = (sets: number) => sets === 0 ? 'load-none' : `load-${classifyWeeklySets(sets)}`

export function MuscleMap({ groups }: { groups: MuscleStatus[] }) {
  // Figuren är en egen chunk (19 kB gzip). Går den inte att ladda räcker listan.
  const [figure, setFigure] = useState<Figure | 'missing' | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const detail = useRef<HTMLDivElement>(null)

  useEffect(() => {
    import('../data/bodyFigure').then(m => setFigure(m.BODY_FIGURE), err => {
      console.error('Kroppsfiguren kunde inte laddas:', err)
      setFigure('missing')
    })
  }, [])

  // På en låg skärm kan svaret hamna under bottenmenyn: rulla fram det, annars ser trycket ut att inte göra något
  useEffect(() => {
    if (selected !== null) detail.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [selected])

  const toggle = (group: string) => setSelected(s => s === group ? null : group)
  const setsFor = (group: string) => groups.find(g => g.muscleGroup === group)?.sets ?? 0

  return (
    <Card class="muscle-map" title="Musklerna, senaste 7 dagarna">
      {figure !== 'missing' && (
        <div class="muscle-figure" aria-hidden="true">
          {figure && (['front', 'back'] as const).map(side => {
            const muscles = figure[side].filter(([slug]) => FIGURE_GROUPS[slug])
            return (
              <svg key={side} viewBox={VIEW_BOX[side]}>
                {/* Bred osynlig kant underst: ett tryck strax bredvid en smal muskel räknas */}
                {muscles.map(([slug, d]) => <path key={`hit-${slug}`} class="muscle-hit" d={d} onClick={() => toggle(FIGURE_GROUPS[slug])} />)}
                {figure[side].map(([slug, d]) => {
                  const group = FIGURE_GROUPS[slug]
                  return group
                    ? <path key={slug} class={`muscle ${loadClass(setsFor(group))}`} data-muscle={slug} d={d} onClick={() => toggle(group)} />
                    : <path key={slug} class="muscle-rest" d={d} />
                })}
                {muscles.filter(([slug]) => FIGURE_GROUPS[slug] === selected).map(([slug, d]) => <path key={`sel-${slug}`} class="muscle-selected" d={d} />)}
              </svg>
            )
          })}
        </div>
      )}
      <div class="muscle-info">
        <p class="muscle-legend">
          <span><i class="load-none" />0 set</span>
          <span><i class="load-low" />under 10</span>
          <span><i class="load-optimal" />10 till 20</span>
          <span><i class="load-high" />över 20</span>
        </p>
        <div class="muscle-list" role="group" aria-label="Set per muskelgrupp de senaste 7 dagarna">
          {groups.map(g => (
            <button type="button" key={g.muscleGroup} class={`week-sets-chip ${loadClass(g.sets)}`} aria-pressed={selected === g.muscleGroup} onClick={() => toggle(g.muscleGroup)}>
              {g.muscleGroup} <strong class="tabular-nums">{g.sets}</strong>
            </button>
          ))}
        </div>
        <div ref={detail} class="muscle-detail" aria-live="polite">
          <MuscleDetail groups={groups} selected={selected} />
        </div>
      </div>
    </Card>
  )
}

function MuscleDetail({ groups, selected }: { groups: MuscleStatus[]; selected: string | null }) {
  if (selected === null) {
    const waiting = longestWait(groups)
    return <>
      {groups.every(g => g.sets === 0) && <p>Inga set de senaste 7 dagarna.</p>}
      {waiting && <p>Längst sedan: <strong>{waiting.muscleGroup}</strong>, {daysAgoText(waiting.daysSince)}.</p>}
      <p>Tryck på en muskel för att se övningarna.</p>
    </>
  }
  const group = groups.find(g => g.muscleGroup === selected)
  if (!group) return <p><strong>{selected}</strong>: inte tränat ännu.</p>
  if (group.sets === 0) return <p><strong>{selected}</strong>: inga set på 7 dagar. Senast {daysAgoText(group.daysSince)}.</p>
  return <>
    <p><strong>{selected}</strong>: {group.sets} set på 7 dagar. Senast {daysAgoText(group.daysSince)}.</p>
    <ul>
      {group.exercises.map(e => (
        <li key={e.id}>
          {e.linked ? <Link href={`/exercises/${encodeURIComponent(e.id)}`} class="muscle-exercise">{e.name}</Link> : <span class="muscle-exercise">{e.name}</span>}
          <span class="tabular-nums">{e.sets} set</span>
        </li>
      ))}
    </ul>
  </>
}
