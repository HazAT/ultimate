import type { DraftFile, PastedImage } from './attachments.ts'
import type { StoredSending } from './draft-images.ts'
import {
  fitStoredImages,
  forgetOwnSending,
  preserveOrStoreJson,
  sendingTab,
  storedFiles,
  storedImages,
  storedSending,
  storeFiles,
  storeImages,
  tryWriteSending,
} from './draft-images.ts'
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
  optimistic?: boolean
  revision: number
}

type Unsent = {
  text: string
  images: PastedImage[]
  files: DraftFile[]
}

type ActiveSend = {
  id: string
  unsent: Unsent
  held: { text: boolean; images: boolean; files: boolean }
}

type KeyedMeta = {
  key: string
  written: { text: string; images: string; files: string }
  unretired: boolean
  active?: ActiveSend
  notify: (next: Draft) => void
}

const meta = new WeakMap<DraftStore, KeyedMeta>()
const activeLocalSends = new WeakMap<DraftStore, Unsent>()

function uniqueFiles(files: readonly DraftFile[]): DraftFile[] {
  const seen = new Set<string>()
  return files.filter((file) => {
    if (seen.has(file.id)) return false
    seen.add(file.id)
    return true
  })
}

function loadDraft(key: string | undefined): {
  text: string
  images: PastedImage[]
  files: DraftFile[]
  unretired: boolean
} {
  if (!key) return { text: '', images: [], files: [], unretired: false }
  const pending = storedSending(key).filter((item) => item.tab === sendingTab)
  const rawText = localStorage.getItem(key) ?? ''
  const rawImages = storedImages(key)
  const rawFiles = storedFiles(key)
  if (!pending.length)
    return { text: rawText, images: rawImages, files: rawFiles, unretired: false }
  const last = pending.at(-1)!
  const followUpText = !last.cleared && last.text.startsWith(rawText) ? '' : rawText
  const followUpImages = !last.cleared && last.images.length > 0 ? [] : rawImages
  const text = [...pending.map((item) => item.text), followUpText].filter(Boolean).join('\n')
  const images = [...pending.flatMap((item) => item.images), ...followUpImages]
  const files = uniqueFiles([...pending.flatMap((item) => item.files), ...rawFiles])
  let retired = false
  if (text) {
    try {
      if (localStorage.getItem(key) !== text) localStorage.setItem(key, text)
      forgetOwnSending(key)
      retired = true
    } catch {
      retired = false
    }
    if (retired) {
      storeImages(key, images)
      storeFiles(key, files)
    }
  } else {
    localStorage.removeItem(key)
    const keptImages = fitStoredImages(images)
    let attachmentsSaved = true
    try {
      if (files.length) {
        const encoded = JSON.stringify(files)
        if (localStorage.getItem(`${key}.files`) !== encoded)
          localStorage.setItem(`${key}.files`, encoded)
      } else {
        localStorage.removeItem(`${key}.files`)
      }
      if (keptImages.length) {
        const encoded = JSON.stringify(keptImages)
        if (localStorage.getItem(`${key}.images`) !== encoded)
          localStorage.setItem(`${key}.images`, encoded)
      } else {
        localStorage.removeItem(`${key}.images`)
      }
    } catch {
      attachmentsSaved = false
    }
    if (attachmentsSaved) {
      forgetOwnSending(key)
      retired = true
    }
  }
  return { text, images, files, unretired: !retired }
}

const slotKey = (key: string, slot: 'text' | 'images' | 'files') =>
  slot === 'text' ? key : `${key}.${slot}`

const owns = (state: KeyedMeta, slot: 'text' | 'images' | 'files') =>
  (localStorage.getItem(slotKey(state.key, slot)) ?? '') === state.written[slot]

const draftsAndSubmissions = new Map<number | string | undefined, ReturnType<typeof createDraft>>()
export function createDraft(id?: number | string) {
  const key = id === undefined ? undefined : `ultimate.draft.${id}`
  const loaded = loadDraft(key)
  let value: Draft = {
    text: loaded.text,
    images: loaded.images,
    files: loaded.files,
    sending: false,
    revision: 0,
  }
  const listeners = new Set<() => void>()
  const notify = (next: Draft) => {
    value = next
    for (const listener of listeners) listener()
  }
  const store = {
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
      const prev = value
      value = { ...value, ...change }
      const state = meta.get(store)
      if (state) {
        if (value.images !== prev.images) {
          const skipHeldEmpty = state.active?.held.images && value.images.length === 0
          const alreadyEmpty =
            prev.images.length === 0 && value.images.length === 0 && state.written.images === ''
          if (!skipHeldEmpty && !alreadyEmpty)
            state.written.images = storeImages(state.key, value.images)
        }
        if (value.files !== prev.files) {
          const completed = value.files.filter(attached)
          const skipHeldEmpty = state.active?.held.files && completed.length === 0
          const alreadyEmpty =
            prev.files.filter(attached).length === 0 &&
            completed.length === 0 &&
            state.written.files === ''
          if (!skipHeldEmpty && !alreadyEmpty)
            state.written.files = storeFiles(state.key, value.files)
        }
      }
      for (const listener of listeners) listener()
      return true
    },
  }
  if (key) {
    meta.set(store, {
      key,
      written: {
        text: localStorage.getItem(key) ?? '',
        images: localStorage.getItem(`${key}.images`) ?? '',
        files: localStorage.getItem(`${key}.files`) ?? '',
      },
      unretired: loaded.unretired,
      notify,
    })
  }
  return store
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

export function syncStoredDraft(draft: DraftStore) {
  const state = meta.get(draft)
  if (!state || state.unretired || draft.get().sending) return
  const stored = localStorage.getItem(state.key) ?? ''
  state.written.text = stored
  if (stored !== draft.get().text) draft.set({ text: stored, revision: draft.get().revision + 1 })
}

export function getDraft(id: number | string | undefined) {
  if (!draftsAndSubmissions.has(id)) draftsAndSubmissions.set(id, createDraft(id))
  return draftsAndSubmissions.get(id)!
}

function writeActiveSending(
  state: KeyedMeta,
  active: ActiveSend,
  cleared?: true,
): 'all' | 'text' | 'none' {
  const others = storedSending(state.key).filter((item) => item.id !== active.id)
  const images = fitStoredImages(active.unsent.images)
  const base: StoredSending = {
    id: active.id,
    tab: sendingTab,
    text: active.unsent.text,
    images,
    files: active.unsent.files,
    ...(cleared ? { cleared: true } : {}),
  }
  if (tryWriteSending(state.key, [...others, base])) return 'all'
  if (images.length && tryWriteSending(state.key, [...others, { ...base, images: [] }]))
    return 'text'
  return 'none'
}

function releaseHeldSlot(state: KeyedMeta, slot: 'images' | 'files') {
  if (!owns(state, slot)) return
  localStorage.removeItem(`${state.key}.${slot}`)
  state.written[slot] = ''
}

function writeText(draft: DraftStore, state: KeyedMeta, text: string) {
  if (state.active?.held.text) {
    const flushed = writeActiveSending(state, state.active, true)
    if (flushed === 'none') {
      draft.set({
        error: 'Browser storage is full: the unconfirmed send is kept only until reload',
      })
      return
    }
    state.active.held.text = false
    if (owns(state, 'text')) {
      localStorage.removeItem(state.key)
      state.written.text = ''
    }
    state.active.held.files = false
    releaseHeldSlot(state, 'files')
    if (flushed === 'all') {
      state.active.held.images = false
      releaseHeldSlot(state, 'images')
    }
  }
  if (!text) {
    localStorage.removeItem(state.key)
    state.written.text = ''
    if (state.unretired) {
      forgetOwnSending(state.key)
      state.unretired = false
    }
    return
  }
  try {
    if (localStorage.getItem(state.key) !== text) localStorage.setItem(state.key, text)
    state.written.text = text
    if (state.unretired) {
      forgetOwnSending(state.key)
      state.unretired = false
    }
  } catch {
    draft.set({ error: 'Browser storage is full: this draft is kept only until reload' })
  }
}

export function setDraftText(draft: DraftStore, text: string) {
  const accepted = draft.set({ text, revision: draft.get().revision + 1 })
  const state = meta.get(draft)
  if (state) writeText(draft, state, text)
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

export function insertIntoComposer(id: number, text: string) {
  const editor = document.querySelector<HTMLTextAreaElement>(`textarea[data-conversation="${id}"]`)
  insertIntoDraft(getDraft(id), editor, text)
}

function removeSendingId(key: string, id: string): boolean {
  const rest = storedSending(key).filter((item) => item.id !== id)
  if (!rest.length) {
    localStorage.removeItem(`${key}.sending`)
    return true
  }
  return tryWriteSending(key, rest)
}

function retireSend(draft: DraftStore, state: KeyedMeta, active: ActiveSend) {
  if (state.active === active) state.active = undefined
  removeSendingId(state.key, active.id)
  if (state.unretired) {
    forgetOwnSending(state.key)
    state.unretired = false
  }
  const now = draft.get()
  if (active.held.text && owns(state, 'text')) {
    localStorage.removeItem(state.key)
    state.written.text = ''
    if (now.text) writeText(draft, state, now.text)
  }
  if (active.held.images && owns(state, 'images'))
    state.written.images = storeImages(state.key, now.images)
  if (active.held.files && owns(state, 'files'))
    state.written.files = storeFiles(state.key, now.files)
}

function restoreSend(draft: DraftStore, state: KeyedMeta, active: ActiveSend) {
  if (state.active === active) state.active = undefined
  const now = draft.get()
  const text = [active.unsent.text, now.text].filter(Boolean).join('\n')
  const images = [...active.unsent.images, ...now.images]
  const files = uniqueFiles([...active.unsent.files, ...now.files])
  state.notify({
    ...now,
    text,
    images,
    files,
    revision: now.revision + 1,
  })
  let keepSendingForReload = false
  if (owns(state, 'text')) {
    if (!text) {
      localStorage.removeItem(state.key)
      state.written.text = ''
    } else if (localStorage.getItem(state.key) === text) {
      state.written.text = text
    } else {
      try {
        localStorage.setItem(state.key, text)
        state.written.text = text
      } catch {
        keepSendingForReload = !active.held.text
      }
    }
  }
  if (owns(state, 'images')) {
    const kept = preserveOrStoreJson(
      `${state.key}.images`,
      state.written.images,
      fitStoredImages(images),
    )
    state.written.images = kept.written
    if (!kept.ok) keepSendingForReload = true
  }
  if (owns(state, 'files')) {
    const kept = preserveOrStoreJson(
      `${state.key}.files`,
      state.written.files,
      files.filter(attached),
    )
    state.written.files = kept.written
    if (!kept.ok) keepSendingForReload = true
  }
  if (!keepSendingForReload) removeSendingId(state.key, active.id)
  else state.unretired = true
}

export function beginSend(draft: DraftStore) {
  const snap = draft.get()
  const unsent: Unsent = {
    text: snap.text.trim() ? snap.text : '',
    images: snap.images,
    files: snap.files.filter(attached),
  }
  const state = meta.get(draft)
  if (!state) {
    activeLocalSends.set(draft, unsent)
    draft.set({
      text: '',
      images: [],
      files: [],
      sending: true,
      optimistic: true,
      error: undefined,
      revision: snap.revision + 1,
    })
    return {
      retire: () => {
        activeLocalSends.delete(draft)
      },
      restore: () => {
        const currentUnsent = activeLocalSends.get(draft) ?? unsent
        activeLocalSends.delete(draft)
        const now = draft.get()
        draft.set({
          text: [currentUnsent.text, now.text].filter(Boolean).join('\n'),
          images: [...currentUnsent.images, ...now.images],
          files: uniqueFiles([...currentUnsent.files, ...now.files]),
          revision: now.revision + 1,
        })
      },
    }
  }
  const active: ActiveSend = {
    id: crypto.randomUUID(),
    unsent,
    held: { text: false, images: false, files: false },
  }
  state.active = active
  const hasAnything = Boolean(unsent.text) || unsent.images.length > 0 || unsent.files.length > 0
  if (hasAnything) {
    const saved = writeActiveSending(state, active)
    if (saved === 'none') {
      active.held = {
        text: owns(state, 'text') && Boolean(state.written.text),
        images: owns(state, 'images') && Boolean(state.written.images),
        files: owns(state, 'files') && Boolean(state.written.files),
      }
    } else {
      if (owns(state, 'text')) {
        localStorage.removeItem(state.key)
        state.written.text = ''
      }
      if (owns(state, 'files')) {
        localStorage.removeItem(`${state.key}.files`)
        state.written.files = ''
      }
      if (saved === 'all') {
        if (owns(state, 'images')) {
          localStorage.removeItem(`${state.key}.images`)
          state.written.images = ''
        }
      } else {
        active.held.images = owns(state, 'images') && Boolean(state.written.images)
      }
      const flushed = writeActiveSending(state, active, true)
      if (flushed === 'all' && active.held.images) {
        active.held.images = false
        releaseHeldSlot(state, 'images')
      }
    }
  }
  state.notify({
    ...snap,
    text: '',
    images: [],
    files: [],
    sending: true,
    optimistic: true,
    error: undefined,
    revision: snap.revision + 1,
  })
  return {
    retire: () => retireSend(draft, state, active),
    restore: () => restoreSend(draft, state, active),
  }
}

export function prependUnsent(
  draft: DraftStore,
  previous: { text: string; images: PastedImage[] },
) {
  const { text, files } = splitAttachments(previous.text)
  const extraFiles = files.map((file) => ({ ...file, id: crypto.randomUUID() }))
  const state = meta.get(draft)
  const active = state?.active
  if (state && active) {
    active.unsent = {
      text: [text, active.unsent.text].filter(Boolean).join('\n'),
      images: [...previous.images, ...active.unsent.images],
      files: [...extraFiles, ...active.unsent.files],
    }
    if (
      !active.held.text &&
      writeActiveSending(state, active, true) === 'all' &&
      active.held.images
    ) {
      active.held.images = false
      releaseHeldSlot(state, 'images')
    }
    return
  }
  const local = activeLocalSends.get(draft)
  if (local) {
    activeLocalSends.set(draft, {
      text: [text, local.text].filter(Boolean).join('\n'),
      images: [...previous.images, ...local.images],
      files: [...extraFiles, ...local.files],
    })
  }
}

function moveDraft(from: DraftStore, to: DraftStore) {
  if (from === to) return
  const source = from.get()
  if (!source.text && !source.images.length && !source.files.length && source.error === undefined)
    return
  const current = to.get()
  setDraftText(to, [current.text, source.text].filter(Boolean).join('\n'))
  if (source.images.length) to.set({ images: [...current.images, ...source.images] })
  if (source.files.length) to.set({ files: uniqueFiles([...current.files, ...source.files]) })
  if (source.error !== undefined) to.set({ error: source.error })
  setDraftText(from, '')
  if (source.images.length) from.set({ images: [] })
  if (source.files.length) from.set({ files: [] })
  if (source.error !== undefined) from.set({ error: undefined })
}

export function composerDraft(id: number | string) {
  const draft = getDraft(id)
  const { text, images, files, sending } = draft.get()
  const finished = files.filter(attached)
  return {
    text,
    images: images.map(({ data, mimeType }) => ({ data, mimeType })),
    files: files.length,
    busy: sending || files.some((file) => !attached(file)),
    attachments: finished.map(attachmentLine),
    subscribe: draft.subscribe,
    moveTo: (target: number | string) => moveDraft(draft, getDraft(target)),
    reserve: () => {
      if (draft.get().sending) return undefined
      draft.set({ sending: true })
      return (sent?: 'all' | 'attachments') => {
        if (sent === 'all' && draft.get().text === text) {
          const state = meta.get(draft)
          if (state && localStorage.getItem(state.key) === text) {
            localStorage.removeItem(state.key)
            state.written.text = ''
          }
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
