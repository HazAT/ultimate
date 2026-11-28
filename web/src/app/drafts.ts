import type { DraftFile, PastedImage } from './attachments.ts'
import { storeFiles, storedFiles, storeImages, storedImages } from './draft-images.ts'
import { spliced } from './queued.ts'
import {
  attached,
  attachmentLine,
  splitAttachments,
  splitTrailingAttachments,
  withAttachments,
} from './attachments.ts'

export type Draft = {
  text: string
  images: PastedImage[]
  files: DraftFile[]
  error?: string
  sending: boolean
  revision: number
}

const draftsAndSubmissions = new Map<number | string | undefined, ReturnType<typeof createDraft>>()
function createDraft(id: number | string | undefined) {
  const key = id === undefined ? undefined : `ultimate.draft.${id}`
  let value: Draft = {
    text: key ? (localStorage.getItem(key) ?? '') : '',
    images: key ? storedImages(key) : [],
    files: key ? storedFiles(key) : [],
    sending: false,
    revision: 0,
  }
  const listeners = new Set<() => void>()
  return {
    key,
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        const { text, images, files, sending } = value
        if (!listeners.size && !text && !images.length && !files.length && !sending)
          draftsAndSubmissions.delete(id)
      }
    },
    set: (change: Partial<Draft>): boolean => {
      const { images, files } = value
      value = { ...value, ...change }
      if (key && value.images !== images) storeImages(key, value.images)
      if (key && value.files !== files) storeFiles(key, value.files)
      for (const listener of listeners) listener()
      return true
    },
  }
}

export type DraftStore = ReturnType<typeof createDraft>

export function boundDraft(
  read: () => string,
  write: (value: string) => boolean | void,
  dropUpload: (id: string) => void,
  pending: (busy: boolean) => void,
) {
  let local: Omit<Draft, 'text' | 'files'> & { uploading: DraftFile[] } = {
    images: [],
    uploading: [],
    sending: false,
    revision: 0,
  }
  const listeners = new Set<() => void>()
  let parsed: { from: string; text: string; files: DraftFile[] } | undefined
  const ours = new Set<string>()
  let latest: string | undefined
  const dropped = new Set<string>()
  let disposed = false
  const setUploading = (uploading: DraftFile[]) => {
    const was = local.uploading.length > 0
    local = { ...local, uploading }
    if (was !== uploading.length > 0) pending(uploading.length > 0)
  }
  const dropUploads = () => {
    for (const file of local.uploading) {
      dropped.add(file.id)
      dropUpload(file.id)
    }
    setUploading([])
  }
  const kept = () => {
    const from = read()
    if (parsed?.from !== from) {
      const external = !!parsed && !ours.has(from)
      if (external || from === latest) ours.clear()
      if (external) dropUploads()
      const { text, files } = splitTrailingAttachments(from)
      parsed = { from, text, files: files.map((file) => ({ ...file, id: file.line ?? file.path })) }
    }
    return parsed
  }
  const store: DraftStore = {
    key: undefined,
    get: (): Draft => {
      const { text, files } = kept()
      const { uploading, ...rest } = local
      return { ...rest, text, files: [...files, ...uploading] }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: ({ text, files, ...change }: Partial<Draft>): boolean => {
      if (disposed) return false
      let accepted = true
      let { uploading } = local
      if (text !== undefined || files !== undefined) {
        const now = kept()
        const all = (files ?? [...now.files, ...local.uploading]).filter(
          (file) => !dropped.has(file.id),
        )
        const next = withAttachments(text ?? now.text, all.filter(attached))
        if (next !== read()) {
          ours.add(next)
          latest = next
          accepted = write(next) !== false
          if (!accepted) ours.delete(next)
        }
        const finished = all.filter(
          (file) => attached(file) && local.uploading.some((waiting) => waiting.id === file.id),
        )
        uploading = all.filter((file) => !attached(file))
        if (!accepted && finished.length)
          change = {
            ...change,
            error: `Not attached: ${finished.map((file) => file.name).join(', ')}`,
          }
      }
      local = { ...local, ...change }
      setUploading(uploading)
      for (const listener of listeners) listener()
      return accepted
    },
  }
  const dispose = () => {
    dropUploads()
    disposed = true
  }
  return { ...store, dispose }
}

export const createLocalDraft = () => createDraft(undefined)

export function restoreDraft(draft: DraftStore, text: string) {
  const { text: rest, files: back } = splitAttachments(text)
  setDraftText(draft, rest)
  if (!back.length) return
  const now = draft.get()
  draft.set({
    files: [...back.map((file) => ({ ...file, id: crypto.randomUUID() })), ...now.files],
    revision: now.revision + 1,
  })
}

export function storedText(draft: DraftStore) {
  return draft.key ? (localStorage.getItem(draft.key) ?? '') : draft.get().text
}

export function getDraft(id: number | string | undefined) {
  if (!draftsAndSubmissions.has(id)) draftsAndSubmissions.set(id, createDraft(id))
  return draftsAndSubmissions.get(id)!
}

export function setDraftText(draft: DraftStore, text: string) {
  const accepted = draft.set({ text, revision: draft.get().revision + 1 })
  if (!draft.key) return accepted
  if (!text) localStorage.removeItem(draft.key)
  else
    try {
      localStorage.setItem(draft.key, text)
    } catch {
      draft.set({ error: 'Browser storage is full: this draft is kept only until reload' })
    }
  return accepted
}

export function fillComposer(id: number, text: string) {
  setDraftText(getDraft(id), text)
}

export function insertIntoDraft(
  draft: DraftStore,
  editor: HTMLTextAreaElement | null | undefined,
  text: string,
) {
  const current = draft.get().text
  const start = editor?.selectionStart ?? current.length
  const end = editor?.selectionEnd ?? current.length
  const { text: next, cursor } = spliced(current, start, end, text)
  setDraftText(draft, next)
  requestAnimationFrame(() => editor?.setSelectionRange(cursor, cursor))
}

function changedRange(before: string, after: string, prefixFirst: boolean) {
  const limit = Math.min(before.length, after.length)
  const common = (fromStart: boolean, room: number) => {
    let count = 0
    while (
      count < room &&
      (fromStart
        ? before[count] === after[count]
        : before[before.length - 1 - count] === after[after.length - 1 - count])
    )
      count++
    return count
  }
  const first = common(prefixFirst, limit)
  const second = common(!prefixFirst, limit - first)
  const prefix = prefixFirst ? first : second
  const suffix = prefixFirst ? second : first
  return { from: prefix, to: before.length - suffix }
}

const previews = new WeakMap<DraftStore, () => boolean>()

export const dropPreview = (draft: DraftStore) => previews.get(draft)?.() ?? false

export function draftPlacer(
  draft: DraftStore,
  editor: HTMLTextAreaElement | null | undefined,
  edited: () => void = () => {},
) {
  const initial = draft.get().text
  let start = editor?.selectionStart ?? initial.length
  let end = editor?.selectionEnd ?? initial.length
  const original = initial.slice(start, end)
  let written = initial
  let detached = false
  let dropped = false
  const follow = (now: string) => {
    if (detached || dropped) return false
    if (now === written) return true
    const greedyPrefix = changedRange(written, now, true)
    const greedySuffix = changedRange(written, now, false)
    if (greedyPrefix.to <= start && greedySuffix.to <= start) {
      const shift = now.length - written.length
      start += shift
      end += shift
    } else if (greedyPrefix.from < end || greedySuffix.from < end) {
      detached = true
      done()
      edited()
      return false
    }
    written = now
    return true
  }
  const place = (text: string) => {
    if (!follow(draft.get().text)) return false
    const before = written.slice(0, start)
    const after = written.slice(end)
    const next = text
      ? spliced(before + after, start, start, text)
      : { text: before + original + after, cursor: start + original.length }
    const oldEnd = end
    end = next.text.length - after.length
    if (next.text === written) return true
    const focused = editor && document.activeElement === editor
    const caret = focused ? [editor.selectionStart, editor.selectionEnd] : undefined
    written = next.text
    setDraftText(draft, next.text)
    if (focused && caret) {
      const moved = (at: number) =>
        at < start ? at : at >= oldEnd ? at + end - oldEnd : next.cursor
      const [from, to] = [moved(caret[0]), moved(caret[1])]
      requestAnimationFrame(() => editor.setSelectionRange(from, to))
    }
    return true
  }
  const unfollow = draft.subscribe(() => void follow(draft.get().text))
  const done = () => {
    unfollow()
    if (previews.get(draft) === drop) previews.delete(draft)
  }
  const drop = () => {
    done()
    const restored = place('')
    dropped = true
    return restored
  }
  previews.set(draft, drop)
  const at = () =>
    editor?.isConnected && follow(draft.get().text)
      ? { editor, offset: end - (written.slice(0, end).match(/\s*$/)?.[0].length ?? 0) }
      : undefined
  return { place, done, edited: () => detached, at }
}

export function insertIntoComposer(id: number, text: string) {
  const editor = document.querySelector<HTMLTextAreaElement>(`textarea[data-conversation="${id}"]`)
  insertIntoDraft(getDraft(id), editor, text)
}

export function composerDraft(id: number | string) {
  const draft = getDraft(id)
  const { text, images, files } = draft.get()
  const finished = files.filter(attached)
  return {
    text,
    images: images.map(({ data, mimeType }) => ({ data, mimeType })),
    files: files.length,
    attachments: finished.map(attachmentLine),
    subscribe: draft.subscribe,
    reserve: () => {
      if (draft.get().sending) return undefined
      draft.set({ sending: true })
      return (sent?: 'all' | 'attachments') => {
        if (sent === 'all' && draft.get().text === text) {
          if (draft.key && localStorage.getItem(draft.key) === text)
            localStorage.removeItem(draft.key)
          draft.set({ text: '', revision: draft.get().revision + 1 })
        }
        if (sent && draft.get().images === images) draft.set({ images: [] })
        if (sent && finished.length)
          draft.set({
            files: draft.get().files.filter((file) => !finished.includes(file)),
            revision: draft.get().revision + 1,
          })
        draft.set({ sending: false })
      }
    },
  }
}

export function clearDraft(draft: DraftStore, snapshot: { text: string; revision: number }) {
  const stored = draft.key ? (localStorage.getItem(draft.key) ?? '') : ''
  const editedAfterSubmission = draft.get().revision !== snapshot.revision
  if (editedAfterSubmission) return
  if (draft.key && stored === snapshot.text) localStorage.removeItem(draft.key)
  draft.set({ text: stored === snapshot.text ? '' : stored })
}
