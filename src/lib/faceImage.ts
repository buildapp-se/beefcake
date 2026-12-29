import { faceCircle, GRID, headCrop, HEADS, maskPoints, type FigureKey, type Placement } from './faceGeometry'

const FACE_SIZE = 512
const MAX_PHOTO_SIDE = 1600
/** Cartmans hudfärg i bilderna: ligger bakom genomskinliga foton och i hörnen av ett lutat. */
const SKIN = 'rgb(252, 216, 180)'

function canvasOf(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Webbläsaren kan inte rita bilden')
  ctx.imageSmoothingQuality = 'high'
  return [canvas, ctx]
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

/** Läser ett valt foto, rättvänt (webbläsaren följer EXIF) och nedskalat. Kastar om filen inte är en läsbar bild. */
export async function loadPhoto(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const { naturalWidth: w, naturalHeight: h } = image
    if (!w || !h) throw new Error('Bilden saknar storlek')
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(w, h))
    const [canvas, ctx] = canvasOf(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Fotot som den kvadrat som sparas: det som hamnar i cirkeln, i valt läge. */
export function faceSquare(photo: HTMLCanvasElement, { x, y, zoom, tilt }: Placement): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(FACE_SIZE)
  ctx.fillStyle = SKIN
  ctx.fillRect(0, 0, FACE_SIZE, FACE_SIZE)
  const short = Math.min(photo.width, photo.height)
  const scale = FACE_SIZE * zoom / short
  ctx.translate(FACE_SIZE / 2, FACE_SIZE / 2)
  ctx.rotate(tilt * Math.PI / 180)
  ctx.scale(scale, scale)
  ctx.drawImage(photo, -photo.width / 2 - x * short, -photo.height / 2 - y * short)
  return canvas
}

/** Ritar Cartman med ansiktet under mössan över hela canvasen. */
export function drawFigure(canvas: HTMLCanvasElement, figure: HTMLImageElement, face: CanvasImageSource, key: FigureKey): void {
  const size = canvas.width
  const scale = size / GRID
  const { cx, cy, ry, rot } = HEADS[key]
  const circle = faceCircle(key)
  const [layer, ctx] = canvasOf(size)
  const toHead = () => {
    ctx.translate(cx * scale, cy * scale)
    ctx.rotate(rot * Math.PI / 180)
    ctx.scale(scale, scale)
  }

  // Masken med mjuk kant är skuggan av en form utanför bilden: Safari saknar ctx.filter
  ctx.save()
  ctx.shadowColor = '#000'
  ctx.shadowBlur = 2 * Math.max(0.6, ry / 60) * scale
  ctx.shadowOffsetX = 2 * size
  ctx.translate(-2 * size, 0)
  toHead()
  ctx.beginPath()
  for (const [x, y] of maskPoints(key)) ctx.lineTo(x, y)
  ctx.fill()
  ctx.restore()

  ctx.globalCompositeOperation = 'source-in'
  toHead()
  ctx.drawImage(face, circle.x - circle.r, circle.y - circle.r, 2 * circle.r, 2 * circle.r)

  const out = canvas.getContext('2d')
  if (!out) throw new Error('Webbläsaren kan inte rita bilden')
  out.imageSmoothingQuality = 'high'
  out.drawImage(figure, 0, 0, size, size)
  out.drawImage(layer, 0, 0)
}

const composed = new Map<string, Promise<string>>()
let composedFace = ''

/** Cartman med det sparade ansiktet som bild-URL, ritad en gång per bild och ansikte. `crop` ger bara huvudet. */
export function composeFigure(key: FigureKey, figureUrl: string, face: string, crop: boolean): Promise<string> {
  if (face !== composedFace) {
    composed.clear()
    composedFace = face
  }
  const id = `${key}${crop ? '-crop' : ''}`
  let picture = composed.get(id)
  if (!picture) {
    picture = compose(key, figureUrl, face, crop)
    composed.set(id, picture)
  }
  return picture
}

async function compose(key: FigureKey, figureUrl: string, face: string, crop: boolean): Promise<string> {
  const [figureImage, faceImage] = await Promise.all([loadImage(figureUrl), loadImage(face)])
  const [canvas] = canvasOf(640)
  drawFigure(canvas, figureImage, faceImage, key)
  if (!crop) return canvas.toDataURL('image/jpeg', 0.9)
  const part = headCrop(key)
  const scale = canvas.width / GRID
  const [small, ctx] = canvasOf(160)
  ctx.drawImage(canvas, part.x * scale, part.y * scale, part.side * scale, part.side * scale, 0, 0, 160, 160)
  return small.toDataURL('image/jpeg', 0.9)
}
