import { X } from '@lucide/solid'
import { createRoot, createSignal, For, onCleanup, Show } from 'solid-js'
import type { Accessor } from 'solid-js'
import { FileChip } from '@/components/file-chip.solid.tsx'
import { typeLabel } from '@/components/file-kind.ts'
import { fitImage, thumbnail } from '@/components/image-resize.ts'
import { Button } from '@/components/ui/button.solid.tsx'
import { errorMessage, formatBytes } from '../sdk/hooks.ts'
import type { FileUpload } from '../sdk/hooks.ts'
import { imageMimeTypes, maxImages } from '../../../shared/protocol.ts'
import { attached } from './attachments.ts'
import type { DraftFile, PastedImage } from './attachments.ts'

export type Upload = NonNullable<typeof FileUpload.value>

const limit = (bytes: number) => formatBytes(bytes).replace('.0 ', ' ')
const inFlight = new Map<string, AbortController>()
const [percents, setPercents] = createRoot(() => createSignal<Record<string, number>>({}))
const keptFileThumbnails = 40
const uploadingThumbnails = new Map<string, Promise<Blob | undefined>>()
const uploadedThumbnails = new Map<string, Promise<Blob | undefined>>()
const fileThumbnail = (file: DraftFile) =>
  uploadingThumbnails.get(file.id) ?? uploadedThumbnails.get(file.path)
const imageThumbnails = new WeakMap<PastedImage, Promise<Blob | undefined>>()
const noThumbnail = (failure: unknown) => {
  console.warn('Could not make a thumbnail', failure)
  return undefined
}

function imageThumbnail(image: PastedImage) {
  let made = imageThumbnails.get(image)
  if (!made) {
    made = fetch(`data:${image.mimeType};base64,${image.data}`)
      .then((response) => response.blob())
      .then(thumbnail)
      .catch(noThumbnail)
    imageThumbnails.set(image, made)
  }
  return made
}

export function cancelUpload(id: string) {
  inFlight.get(id)?.abort(new Error('Removed'))
  inFlight.delete(id)
  uploadingThumbnails.delete(id)
}

export function createAttach(options: {
  images: Accessor<readonly PastedImage[]>
  setImages: (change: (images: PastedImage[]) => PastedImage[]) => void
  setFiles: (change: (files: DraftFile[]) => DraftFile[]) => void
  setError: (message: string | undefined) => void
  disabled: () => boolean
  uploads: Accessor<readonly Upload[]>
  inlineImages: Accessor<boolean>
}) {
  const [reading, setReading] = createSignal(false)
  let pending = false
  let alive = true
  onCleanup(() => {
    alive = false
  })

  const change = (id: string, update: Partial<DraftFile>) =>
    options.setFiles((current) =>
      current.map((item) => (item.id === id ? { ...item, ...update } : item)),
    )

  function send(file: File, upload: Upload) {
    const id = crypto.randomUUID()
    const mimeType = file.type || 'application/octet-stream'
    const name = file.name || 'file'
    options.setFiles((current) => [
      ...current,
      { id, name, size: formatBytes(file.size), mimeType, path: '' },
    ])
    const progress = (sent: number) =>
      setPercents((all) => ({ ...all, [id]: Math.min(99, Math.floor((sent / file.size) * 100)) }))
    const controller = new AbortController()
    inFlight.set(id, controller)
    const small = mimeType.startsWith('image/') ? thumbnail(file).catch(noThumbnail) : undefined
    if (small) uploadingThumbnails.set(id, small)
    return upload
      .upload(file, { signal: controller.signal, progress })
      .then(
        ({ path }) => {
          if (small && path) {
            uploadedThumbnails.set(path, small)
            if (uploadedThumbnails.size > keptFileThumbnails)
              uploadedThumbnails.delete(uploadedThumbnails.keys().next().value!)
          }
          change(id, { path })
          uploadingThumbnails.delete(id)
        },
        (failure: unknown) => {
          uploadingThumbnails.delete(id)
          options.setFiles((current) => current.filter((item) => item.id !== id))
          if (!controller.signal.aborted) options.setError(`${name}: ${errorMessage(failure)}`)
        },
      )
      .finally(() => {
        inFlight.delete(id)
        setPercents((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))
      })
  }

  function sendAll(files: readonly File[]) {
    const tooLarge: string[] = []
    const sent: Promise<void>[] = []
    const upload = options.uploads().at(-1)!
    for (const file of files) {
      if (file.size <= upload.maxBytes(file)) sent.push(send(file, upload))
      else tooLarge.push(`${file.name || 'file'} is ${limit(file.size)}`)
    }
    return {
      sent,
      problems: tooLarge.length ? [`${tooLarge.join(', ')}: files attach ${upload.limits}.`] : [],
    }
  }

  async function attach(dropped: readonly File[], refused?: string) {
    if (pending || options.disabled()) return false
    const uploadable = (file: File) =>
      options.uploads().length > 0 &&
      !(options.inlineImages() && imageMimeTypes.includes(file.type))
    const files = options.inlineImages() ? dropped.filter((file) => !uploadable(file)) : []
    const others = dropped.filter(uploadable)
    const supported = files.filter((file) => imageMimeTypes.includes(file.type))
    const accepted = supported.slice(0, Math.max(0, maxImages - options.images().length))
    const uploading = sendAll(others)
    const problems = [
      ...(refused ? [refused] : []),
      ...uploading.problems,
      ...(supported.length < files.length ? ['Only PNG, JPEG, WebP and GIF images attach.'] : []),
      ...(accepted.length < supported.length ? [`Attach up to ${maxImages} images.`] : []),
    ]
    options.setError(problems.join(' ') || undefined)
    if (!accepted.length) {
      await Promise.all(uploading.sent)
      return true
    }
    pending = true
    setReading(true)
    try {
      const results = await Promise.allSettled(accepted.map(read))
      const added = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      )
      const failed = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      )
      if (!alive) return true
      options.setImages((current) => [...current, ...added])
      if (failed.length) options.setError([...problems, ...failed.map(errorMessage)].join(' '))
    } finally {
      pending = false
      if (alive) setReading(false)
    }
    await Promise.all(uploading.sent)
    return true
  }

  const accepts = (file: { type: string }) =>
    options.uploads().length > 0 || (options.inlineImages() && file.type.startsWith('image/'))

  async function paste(event: ClipboardEvent) {
    if (options.disabled()) {
      event.preventDefault()
      return
    }
    const items = Array.from(event.clipboardData?.items ?? []).filter(
      (item) => item.kind === 'file',
    )
    const files = items.filter(accepts).flatMap((item) => {
      const file = item.getAsFile()
      return file ? [file] : []
    })
    const refused = refusal(items)
    if (!files.length) return refused && options.setError(refused)
    event.preventDefault()
    await attach(files, refused)
  }

  async function drop(event: DragEvent) {
    const dropped = Array.from(event.dataTransfer?.files ?? [])
    const files = dropped.filter(accepts)
    const refused = refusal(dropped)
    if (files.length) await attach(files, refused)
    else if (refused) options.setError(refused)
  }

  function refusal(items: readonly { type: string }[]) {
    if (items.every(accepts)) return undefined
    return options.inlineImages() ? 'Only images attach.' : 'Files do not attach here.'
  }

  return { paste, drop, attach, reading, busy: () => pending }
}

async function read(file: File): Promise<PastedImage> {
  const { blob, note: composerOnlyResizeNote } = await fitImage(file)
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () =>
      typeof reader.result === 'string'
        ? resolve(reader.result.split(',')[1])
        : reject(new Error('Could not read pasted image')),
    )
    reader.addEventListener('error', () => reject(new Error('Could not read pasted image')))
    reader.readAsDataURL(blob)
  })
  return {
    data,
    mimeType: blob.type,
    ...(composerOnlyResizeNote && { note: composerOnlyResizeNote }),
  }
}

const removeClass =
  'absolute -top-2 -right-2 size-5 rounded-full border bg-background p-0 text-foreground hover:bg-accent'

export function Attached(props: {
  images: readonly PastedImage[]
  files: readonly DraftFile[]
  name?: string
  disabled: boolean
  remove: (index: number) => void
  removeFile: (id: string) => void
}) {
  return (
    <Show when={props.images.length + props.files.length > 0}>
      <div class="flex flex-wrap gap-2 px-3 pt-3">
        <For each={props.images}>
          {(image, index) => (
            <FileChip
              mimeType={image.mimeType}
              name={`Image ${index() + 1}`}
              note={
                image.note ??
                `${formatBytes(Math.floor((image.data.length * 3) / 4))} · ${typeLabel('', image.mimeType)}`
              }
              thumbnail={imageThumbnail(image)}
              title={image.note}
              zoom={{
                src: `data:${image.mimeType};base64,${image.data}`,
                label: `Zoom image ${index() + 1}${props.name ? ` in ${props.name}` : ''}`,
              }}
            >
              <Button
                aria-label={`Remove image ${index() + 1}${props.name ? ` from ${props.name}` : ''}`}
                class={removeClass}
                disabled={props.disabled}
                onClick={() => props.remove(index())}
                size={null}
                variant={null}
              >
                <X class="size-3" />
              </Button>
            </FileChip>
          )}
        </For>
        <For each={props.files} keyed={(file) => file.id}>
          {(file, index) => (
            <FileChip
              busy={!attached(file())}
              thumbnail={fileThumbnail(file())}
              mimeType={file().mimeType}
              name={file().name}
              note={
                attached(file())
                  ? `${file().size} · ${typeLabel(file().name, file().mimeType)}`
                  : percents()[file().id] === undefined
                    ? 'Uploading…'
                    : `Uploading… ${percents()[file().id]}%`
              }
              title={file().path || file().name}
            >
              <Button
                aria-label={`Remove file ${index() + 1}: ${file().name}${props.name ? ` from ${props.name}` : ''}`}
                class={removeClass}
                disabled={props.disabled}
                onClick={() => props.removeFile(file().id)}
                size={null}
                variant={null}
              >
                <X class="size-3" />
              </Button>
            </FileChip>
          )}
        </For>
      </div>
    </Show>
  )
}
