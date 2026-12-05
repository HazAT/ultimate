import { attached } from './attachments.ts'
import type { DraftFile, PastedImage } from './attachments.ts'

export const maxStoredImageChars = 2_000_000

export type StoredSending = {
  id: string
  tab: string
  text: string
  images: PastedImage[]
  files: DraftFile[]
  cleared?: true
}

export const sendingTab = (() => {
  try {
    const held = sessionStorage.getItem('ultimate.draft.tab')
    if (held) return held
    const fresh = crypto.randomUUID()
    sessionStorage.setItem('ultimate.draft.tab', fresh)
    return fresh
  } catch {
    return crypto.randomUUID()
  }
})()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPastedImage = (item: unknown): item is PastedImage =>
  isRecord(item) &&
  typeof item.data === 'string' &&
  typeof item.mimeType === 'string' &&
  (item.note === undefined || typeof item.note === 'string')

const isDraftFile = (item: unknown): item is DraftFile =>
  isRecord(item) &&
  typeof item.id === 'string' &&
  typeof item.name === 'string' &&
  typeof item.size === 'string' &&
  typeof item.mimeType === 'string' &&
  typeof item.path === 'string' &&
  (item.line === undefined || typeof item.line === 'string') &&
  Boolean(item.path || item.line)

const isStoredSending = (item: unknown): item is StoredSending =>
  isRecord(item) &&
  typeof item.id === 'string' &&
  typeof item.tab === 'string' &&
  typeof item.text === 'string' &&
  Array.isArray(item.images) &&
  item.images.every(isPastedImage) &&
  Array.isArray(item.files) &&
  item.files.every(isDraftFile) &&
  (item.cleared === undefined || item.cleared === true)

function parseStoredArray<T>(raw: string | null, guard: (item: unknown) => item is T): T[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(guard) : []
  } catch {
    return []
  }
}

export function storedImages(key: string): PastedImage[] {
  return parseStoredArray(localStorage.getItem(`${key}.images`), isPastedImage)
}

export function storedFiles(key: string): DraftFile[] {
  return parseStoredArray(localStorage.getItem(`${key}.files`), isDraftFile)
}

export function storedSending(key: string): StoredSending[] {
  return parseStoredArray(localStorage.getItem(`${key}.sending`), isStoredSending)
}

export function forgetOwnSending(key: string): boolean {
  return tryWriteSending(
    key,
    storedSending(key).filter((item) => item.tab !== sendingTab),
  )
}

export function tryWriteSending(key: string, items: readonly StoredSending[]): boolean {
  const name = `${key}.sending`
  if (!items.length) {
    localStorage.removeItem(name)
    return true
  }
  const encoded = JSON.stringify(items)
  if (localStorage.getItem(name) === encoded) return true
  try {
    localStorage.setItem(name, encoded)
    return true
  } catch {
    return false
  }
}

export function fitStoredImages(images: readonly PastedImage[]): PastedImage[] {
  const base64Chars = images.reduce((total, image) => total + image.data.length, 0)
  return base64Chars <= maxStoredImageChars ? [...images] : []
}

export function preserveOrStoreJson(
  name: string,
  current: string,
  value: unknown[],
): { written: string; ok: boolean } {
  if (!value.length) {
    localStorage.removeItem(name)
    return { written: '', ok: true }
  }
  const encoded = JSON.stringify(value)
  if (localStorage.getItem(name) === encoded) return { written: encoded, ok: true }
  try {
    localStorage.setItem(name, encoded)
    return { written: encoded, ok: true }
  } catch {
    return { written: current, ok: false }
  }
}

function keepOnlyUntilReloadWhenStorageIsFull(name: string, value: unknown[]): string {
  const encoded = JSON.stringify(value)
  if (localStorage.getItem(name) === encoded) return encoded
  try {
    localStorage.setItem(name, encoded)
    return encoded
  } catch {
    localStorage.removeItem(name)
    return ''
  }
}

export function storeFiles(key: string, files: DraftFile[]): string {
  const completedUploads = files.filter(attached)
  if (completedUploads.length)
    return keepOnlyUntilReloadWhenStorageIsFull(`${key}.files`, completedUploads)
  localStorage.removeItem(`${key}.files`)
  return ''
}

export function storeImages(key: string, images: PastedImage[]): string {
  const name = `${key}.images`
  const kept = fitStoredImages(images)
  if (!kept.length) {
    localStorage.removeItem(name)
    return ''
  }
  return keepOnlyUntilReloadWhenStorageIsFull(name, kept)
}
