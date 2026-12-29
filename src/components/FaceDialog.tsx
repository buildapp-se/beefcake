import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { clampPlacement, faceCircle, figureKey, GRID, MAX_TILT, MAX_ZOOM, movePlacement, type FigureKey, type Placement } from '../lib/faceGeometry'
import { drawFigure, faceSquare, loadImage, loadPhoto } from '../lib/faceImage'
import type { BeefcakeLevel } from '../lib/streak'
import { removeOwnFace, saveOwnFace } from '../services/faceService'
import { BeefcakeImage, beefcakeImage, useOwnFace } from './BeefcakeBadge'
import { Button } from './Button'
import { Dialog } from './Dialog'

/** Nivå 3 har det största huvudet, så där är det lättast att sikta. */
const EDIT_KEY: FigureKey = '3'
const EDIT_DIAMETER = 2 * faceCircle(EDIT_KEY).r / GRID
const START: Placement = { x: 0, y: 0, zoom: 1.5, tilt: 0 }
/** Ett tryck på en piltangent, i cirkelns diameter */
const ARROW_STEP = 0.02
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** Välj ett foto och lägg det under mössan. Allt ritas i webbläsaren, bilden lämnar aldrig enheten. */
export function FaceDialog({ level, onClose }: { level: BeefcakeLevel; onClose: (message?: string) => void }) {
  const saved = useOwnFace()
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null)
  const [placement, setPlacement] = useState(START)
  const [figures, setFigures] = useState<HTMLImageElement[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const thumbsRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())

  const thumbs = [
    { label: 'På Hem', key: figureKey(level), url: beefcakeImage(level) },
    { label: 'Klarat test', key: figureKey(level, 'celebrate'), url: beefcakeImage(level, 'celebrate') },
    { label: 'I soffan', key: figureKey(level, 'plateau'), url: beefcakeImage(level, 'plateau') }
  ]

  async function handleFile(e: Event) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = '' // samma fil ska gå att välja igen
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const [next, ...loaded] = await Promise.all([loadPhoto(file), ...[beefcakeImage(3), ...thumbs.map(t => t.url)].map(loadImage)])
      setFigures(loaded as HTMLImageElement[])
      setPhoto(next as HTMLCanvasElement)
      setPlacement(clampPlacement(START, next.width, next.height))
    } catch (err) {
      console.error('Fotot gick inte att läsa:', err)
      setError('Bilden gick inte att läsa. Välj en annan bild, helst JPG eller PNG.')
    } finally {
      setBusy(false)
    }
  }

  function update(change: (p: Placement) => Placement) {
    if (photo) setPlacement(p => clampPlacement(change(p), photo.width, photo.height))
  }

  useLayoutEffect(() => {
    if (photo && figures && previewRef.current) drawFigure(previewRef.current, figures[0], faceSquare(photo, placement), EDIT_KEY)
  }, [photo, figures, placement])

  // Småbilderna ritas när handen stannat, annars hackar draget på en långsam telefon
  useEffect(() => {
    if (!photo || !figures) return
    const timer = setTimeout(() => {
      const face = faceSquare(photo, placement)
      thumbsRef.current?.querySelectorAll('canvas').forEach((canvas, i) => drawFigure(canvas, figures[i + 1], face, thumbs[i].key))
    }, 120)
    return () => clearTimeout(timer)
  }, [photo, figures, placement])

  function onPointerDown(e: PointerEvent) {
    const canvas = e.currentTarget as HTMLCanvasElement
    canvas.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }

  function onPointerMove(e: PointerEvent) {
    const before = pointers.current.get(e.pointerId)
    if (!before) return
    const now = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, now)
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1]
    if (other) {
      // Två fingrar: avståndet mellan dem är storleken
      const distance = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y))
      update(p => ({ ...p, zoom: p.zoom * distance(now) / distance(before) }))
      return
    }
    const diameter = EDIT_DIAMETER * (e.currentTarget as HTMLCanvasElement).clientWidth
    update(p => movePlacement(p, (now.x - before.x) / diameter, (now.y - before.y) / diameter))
  }

  function onPointerEnd(e: PointerEvent) {
    pointers.current.delete(e.pointerId)
  }

  function onKeyDown(e: KeyboardEvent) {
    const arrow = ARROWS[e.key]
    if (!arrow) return
    e.preventDefault()
    update(p => movePlacement(p, arrow[0] * ARROW_STEP, arrow[1] * ARROW_STEP))
  }

  async function finish(write: () => Promise<void>, done: string, failed: string) {
    setBusy(true)
    setError('')
    try {
      await write()
      onClose(done)
    } catch (err) {
      console.error(failed, err)
      setError(failed)
      setBusy(false)
    }
  }

  const save = () => photo && finish(() => saveOwnFace(faceSquare(photo, placement).toDataURL('image/jpeg', 0.9)),
    'Ansiktet är sparat.', 'Ansiktet gick inte att spara. Enheten kan ha slut på utrymme. Försök igen.')
  const remove = () => finish(removeOwnFace, 'Ansiktet är borttaget.', 'Ansiktet gick inte att ta bort. Försök igen.')
  const choose = () => fileRef.current?.click()

  return (
    <>
      <Dialog class="face-dialog" labelledBy="face-dialog-title" onClose={() => onClose()}>
        <h2 id="face-dialog-title" class="m-0 mb-sm">Ditt ansikte</h2>
        {photo ? (
          <>
            <p class="text-sm m-0 mb-sm">Dra bilden tills ansiktet sitter under mössan.</p>
            <canvas
              ref={previewRef}
              class="face-preview"
              width="640"
              height="640"
              tabIndex={0}
              role="application"
              aria-label="Bildens läge under mössan. Flytta med piltangenterna."
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onKeyDown={onKeyDown}
            />
            <label class="face-slider">
              <span>Storlek</span>
              <input type="range" min="1" max={MAX_ZOOM} step="0.02" value={placement.zoom} aria-valuetext={`${Math.round(placement.zoom * 100)} procent`}
                onInput={e => { const zoom = Number(e.currentTarget.value); update(p => ({ ...p, zoom })) }} />
            </label>
            <label class="face-slider">
              <span>Luta</span>
              <input type="range" min={-MAX_TILT} max={MAX_TILT} step="1" value={placement.tilt} aria-valuetext={`${placement.tilt} grader`}
                onInput={e => { const tilt = Number(e.currentTarget.value); update(p => ({ ...p, tilt })) }} />
            </label>
            <div ref={thumbsRef} class="face-thumbs">
              {thumbs.map(t => (
                <figure key={t.key}>
                  <canvas width="216" height="216" aria-hidden="true" />
                  <figcaption>{t.label}</figcaption>
                </figure>
              ))}
            </div>
          </>
        ) : (
          <>
            <BeefcakeImage class="face-preview" level={level} alt="" width="320" height="320" />
            <p class="text-sm m-0 mb">Välj en bild där du tittar rakt fram. Bilden stannar på den här enheten och laddas aldrig upp.</p>
          </>
        )}
        {error && <p class="text-sm text-danger m-0 mb-sm" role="alert">{error}</p>}
        <div class="face-actions">
          {photo && <Button disabled={busy} onClick={() => void save()}>Spara</Button>}
          <Button variant={photo ? 'secondary' : 'primary'} disabled={busy} onClick={choose}>
            {busy && !photo ? 'Läser bilden…' : photo || saved ? 'Välj en annan bild' : 'Välj bild'}
          </Button>
          {saved && <Button variant="secondary" class="text-danger" disabled={busy} onClick={() => void remove()}>Ta bort ansiktet</Button>}
          <Button variant="secondary" onClick={() => onClose()}>Avbryt</Button>
        </div>
      </Dialog>
      {/* Utanför rutan: dess Tab-ordning räknar alla fält, också ett dolt */}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => void handleFile(e)} />
    </>
  )
}
