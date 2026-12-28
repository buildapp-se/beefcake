import { dbIdForName, exerciseImageUrl, exerciseThumbUrl, resolveDbId } from '../lib/exerciseDb'
import { useEffect, useState } from 'preact/hooks'

/** Databas-id för ett övningsnamn: namnkartan direkt, annars databasens eget namn när den laddats. */
export function useDbId(name: string | undefined): string | null {
  const mapped = name ? dbIdForName(name) : null
  const [resolved, setResolved] = useState<string | null>(null)
  useEffect(() => {
    setResolved(null)
    if (!name?.trim() || mapped) return
    let cancelled = false
    void resolveDbId(name).then(id => { if (!cancelled) setResolved(id) })
    return () => { cancelled = true }
  }, [name, mapped])
  return mapped ?? resolved
}

interface ExerciseAnimationProps {
  id: string
  name: string
  class?: string
  /** Bara startbilden, i miniatyrstorlek: listor och miniatyrer, där många rörliga bilder stör och laddar dubbelt */
  still?: boolean
  /** Syns direkt när sidan öppnas: hämtas före bilderna längre ned */
  priority?: boolean
  fallbackLabel?: string
}

/**
 * Två bildrutor (start och slut) staplade; CSS växlar den övre av och på, så rörelsen
 * syns utan JavaScript och stannar under prefers-reduced-motion. crossorigin gör att
 * service workern får ett riktigt svar att cacha, inte ett opakt. Utan namn är bilden
 * dekorativ (kortet bredvid bär namnet) och döljs för skärmläsare.
 */
export function ExerciseAnimation({ id, name, class: className = '', still = false, priority = false, fallbackLabel = 'Bild saknas' }: ExerciseAnimationProps) {
  const [missing, setMissing] = useState(false)
  return (
    <span class={`exdb-anim ${className} ${missing ? 'exdb-anim-missing' : ''}`.trim()} {...(name ? { role: 'img', 'aria-label': name } : { 'aria-hidden': 'true' })}>
      {missing ? <span class="exdb-missing-label">{fallbackLabel}</span> : <>
        <img src={still ? exerciseThumbUrl(id) : exerciseImageUrl(id, 0)} alt="" loading={priority ? 'eager' : 'lazy'} fetchpriority={priority ? 'high' : 'auto'} decoding="async" crossorigin="anonymous" onError={() => setMissing(true)} />
        {!still && <img src={exerciseImageUrl(id, 1)} alt="" loading="lazy" decoding="async" crossorigin="anonymous" onError={() => setMissing(true)} />}
      </>}
    </span>
  )
}
