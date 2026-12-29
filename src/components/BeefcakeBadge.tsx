import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { useLocation } from 'wouter'
import { getAllSessions } from '../services/dataService'
import { loadOwnFace, OWN_FACE_CHANGED_EVENT } from '../services/faceService'
import { todayISO } from '../lib/date'
import { figureKey, type FigureKind } from '../lib/faceGeometry'
import { composeFigure } from '../lib/faceImage'
import { beefcakeStatusText, streakFromSessions, BEEFCAKE_LABELS, type BeefcakeLevel, type BeefcakeStreak } from '../lib/streak'

// Alla genererade bilder i mappen: N.jpg (nivån), celebrate-N.jpg (klarat testset), plateau-N.jpg ("Vill du höja?")
const IMAGES = import.meta.glob<string>('../assets/beefcake/*.jpg', { eager: true, import: 'default' })

/** Cartman för en nivå: själva nivåbilden, eller firandet och platån i samma kropp. */
export function beefcakeImage(level: BeefcakeLevel, kind?: FigureKind): string {
  return IMAGES[`../assets/beefcake/${figureKey(level, kind)}.jpg`]
}

/** Det sparade egna ansiktet, null när det inte finns något och undefined tills det lästs. */
export function useOwnFace(): string | null | undefined {
  const [face, setFace] = useState<string | null>()
  useEffect(() => {
    let cancelled = false
    const read = () => {
      loadOwnFace()
        .catch(() => null)
        .then(saved => { if (!cancelled) setFace(saved) })
    }
    read()
    window.addEventListener(OWN_FACE_CHANGED_EVENT, read)
    return () => {
      cancelled = true
      window.removeEventListener(OWN_FACE_CHANGED_EVENT, read)
    }
  }, [])
  return face
}

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

/**
 * Cartman, med det egna ansiktet när ett är sparat. All Cartman i appen ritas här. Tom ruta tills vi vet
 * vilket det är, så att Cartmans eget ansikte inte blinkar förbi. `headOnly` beskär ett eget ansikte till
 * huvudet, för den lilla avataren.
 */
export function BeefcakeImage({ level, kind, headOnly = false, ...img }: {
  level: BeefcakeLevel
  kind?: FigureKind
  headOnly?: boolean
  class?: string
  alt: string
  title?: string
  width?: string
  height?: string
}) {
  const face = useOwnFace()
  const plain = beefcakeImage(level, kind)
  const [composed, setComposed] = useState(BLANK)
  useEffect(() => {
    if (!face) return
    let cancelled = false
    composeFigure(figureKey(level, kind), plain, face, headOnly)
      .catch(err => {
        console.error('Ansiktet gick inte att rita på figuren:', err)
        return plain
      })
      .then(src => { if (!cancelled) setComposed(src) })
    return () => { cancelled = true }
  }, [face, plain, headOnly])
  return <img {...img} src={face === null ? plain : face ? composed : BLANK} />
}

/**
 * Träningskedjan, läst om vid varje sidbyte: det är billigt mot IndexedDB och
 * fångar att du just slutfört ett pass utan att någon behöver skicka en händelse.
 * Anropas en gång i app-skalet och delas till märket och avatarerna.
 */
export function useBeefcakeStreak(): BeefcakeStreak {
  const [location] = useLocation()
  const [streak, setStreak] = useState<BeefcakeStreak>({ level: 1, streak: 0, daysSinceLast: null, startDate: null, deadline: null })

  useEffect(() => {
    let cancelled = false
    getAllSessions()
      .then(sessions => {
        if (!cancelled) setStreak(streakFromSessions(sessions, todayISO()))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [location])

  return streak
}

/** Vad knappen som öppnar rutan heter, på Hem och i Inställningar. */
export function faceLabel(face: string | null | undefined): string {
  return face ? 'Ändra ditt ansikte på figuren' : 'Sätt ditt ansikte på figuren'
}

/** Rutan för eget ansikte, i en egen fil som laddas först när den öppnas. */
export function useFaceDialog(level: BeefcakeLevel, onMessage: (message: string) => void): { open: () => void; dialog: JSX.Element | null } {
  const [FaceDialog, setFaceDialog] = useState<typeof import('./FaceDialog').FaceDialog | null>(null)
  function open() {
    import('./FaceDialog').then(m => setFaceDialog(() => m.FaceDialog), err => {
      console.error('Kunde inte ladda rutan för ansiktet:', err)
      onMessage('Rutan gick inte att öppna. Kontrollera nätet och försök igen.')
    })
  }
  function close(message?: string) {
    setFaceDialog(null)
    if (message) onMessage(message)
  }
  return { open, dialog: FaceDialog && <FaceDialog level={level} onClose={close} /> }
}

/** Cartman i full storlek med statustexten. Bara på Hem: belöningen hör hemma där, inte ovanför första setet. */
export function BeefcakeBadge({ streak }: { streak: BeefcakeStreak }) {
  const face = useOwnFace()
  const [message, setMessage] = useState<string | null>(null)
  const { open, dialog } = useFaceDialog(streak.level, setMessage)
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 3000)
    return () => clearTimeout(timer)
  }, [message])
  return (
    <>
      <div class={`beefcake-banner level-${streak.level}`}>
        <button type="button" class="beefcake-face-button" aria-label={faceLabel(face)} onClick={open}>
          <BeefcakeImage level={streak.level} alt="" width="320" height="320" />
          <svg class="beefcake-face-badge" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
            <path d="M8 11h3l1.5-2.5h5L19 11h3a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 22 21H8a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 8 11Z" />
            <circle cx="15" cy="15.7" r="2.9" />
          </svg>
        </button>
        <span class="visually-hidden">{`Beefcake-nivå ${streak.level}: ${BEEFCAKE_LABELS[streak.level]}`}</span>
        <p class="beefcake-banner-text">{beefcakeStatusText(streak, todayISO())}</p>
      </div>
      {dialog}
      {message && <div class="toast" role="status">{message}</div>}
    </>
  )
}

/** 40 px avatar i headern, sidebaren och railen på övriga sidor. Ramfärgen följer nivån via level-klassen. */
export function BeefcakeAvatar({ streak }: { streak: BeefcakeStreak }) {
  return (
    <BeefcakeImage
      class={`beefcake-avatar level-${streak.level}`}
      level={streak.level}
      headOnly
      alt={`Beefcake-nivå ${streak.level}: ${BEEFCAKE_LABELS[streak.level]}`}
      title={beefcakeStatusText(streak, todayISO()).replaceAll('\n', ' ')}
      width="40"
      height="40"
    />
  )
}
