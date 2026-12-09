export type ViewerImage = { src: string; name: string }

export type Shown = { images: ViewerImage[]; index: number }

const zoomable = new WeakMap<Element, () => ViewerImage>()
const ZOOMABLE = '[data-zoom-image]'
const GROUP = '[data-entry-id], [data-image-group], [data-ui="composer"]'
const RASTER = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

export function markZoomable(trigger: Element, image: () => ViewerImage) {
  zoomable.set(trigger, image)
}

export function shownFrom(trigger: Element): Shown {
  const group = trigger.closest(GROUP)
  const triggers = group
    ? [...group.querySelectorAll(ZOOMABLE)].filter((each) => zoomable.has(each))
    : [trigger]
  const images = triggers.flatMap((each) => zoomable.get(each)?.() ?? [])
  return { images, index: Math.max(0, triggers.indexOf(trigger)) }
}

export function dataBlob(src: string) {
  const match = /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(src)
  if (!match) return undefined
  const [, type, body] = match
  return new Blob([Uint8Array.from(atob(body), (char) => char.charCodeAt(0))], { type })
}

export const isRaster = (blob: Blob) => RASTER.has(blob.type)

export async function blobOf(src: string) {
  const made = dataBlob(src)
  if (made) return made
  const response = await fetch(src)
  if (!response.ok) throw new Error(`Could not load the image (${response.status})`)
  const type = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!type.startsWith('image/')) {
    await response.body?.cancel()
    throw new Error(`the server sent ${type || 'no content type'}, not an image`)
  }
  return response.blob()
}

export function dataBytes(src: string) {
  const comma = src.indexOf(',')
  if (!src.startsWith('data:') || comma < 0 || !src.slice(0, comma).endsWith(';base64'))
    return undefined
  const body = src.slice(comma + 1)
  return Math.floor((body.length * 3) / 4) - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0)
}

const EXTENSIONS = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
  ['image/svg+xml', 'svg'],
  ['image/svg', 'svg'],
  ['image/bmp', 'bmp'],
  ['image/ico', 'ico'],
  ['image/x-icon', 'ico'],
  ['image/vnd.microsoft.icon', 'ico'],
  ['image/tif', 'tif'],
  ['image/tiff', 'tiff'],
])

const extensionOf = (type: string) =>
  type.replace('svg+xml', 'svg').replace('jpeg', 'jpg').replace(/\W/g, '')

export function typeOf(src: string) {
  const type =
    /^data:image\/([\w+.-]+)/.exec(src)?.[1] ??
    /\.(\w{3,4})$/.exec(new URL(src, location.href).pathname)?.[1]
  return type && extensionOf(type).toUpperCase()
}

export function fileName(image: ViewerImage, type: string) {
  const extension = EXTENSIONS.get(type.split(';', 1)[0].trim().toLowerCase()) ?? 'png'
  const base = image.name.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '')
  const stem = base.toLowerCase().endsWith(`.${extension}`)
    ? base.slice(0, -extension.length - 1)
    : base
  return `${stem.slice(0, 80) || 'image'}.${extension}`
}

export function pngOf(image: HTMLImageElement) {
  const scale = /^data:image\/svg/i.test(image.src) ? 2 : 1
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth * scale
  canvas.height = image.naturalHeight * scale
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
  return dataBlob(canvas.toDataURL('image/png'))
}

export async function pngFrom(blob: Blob, drawn: () => Blob | undefined) {
  if (blob.type === 'image/png') return blob
  if (!isRaster(blob)) {
    const png = drawn()
    if (!png) throw new Error('it has not loaded yet')
    return png
  }
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    bitmap.close()
  }
}
