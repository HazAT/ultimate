import { api, defineWebExtension, FileUpload, provide } from '@/sdk/solid'
import { KEPT_MS, limits, maxBytes, PIECE_BYTES } from './limits.shared.ts'
import { CancelUploadAction, UploadAction } from './refs.ts'

async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

async function upload(
  file: File,
  { signal, progress }: { signal: AbortSignal; progress?: (sent: number) => void },
) {
  let id: string | undefined
  try {
    for (let offset = 0; ; offset += PIECE_BYTES) {
      const data = await base64(file.slice(offset, offset + PIECE_BYTES))
      signal.throwIfAborted()
      const piece = { name: file.name, size: file.size, offset, data, ...(id ? { id } : {}) }
      const sent = await api.action(UploadAction, piece, { signal })
      id = sent.id
      if (sent.path) return { path: sent.path }
      progress?.(offset + PIECE_BYTES)
    }
  } catch (failure) {
    if (id) await api.action(CancelUploadAction, { id }, { keepalive: true })
    throw failure
  }
}

const uploads = { upload, maxBytes: (file: File) => maxBytes(file.name), limits, keptMs: KEPT_MS }

export default defineWebExtension({ provides: [provide(FileUpload, () => () => uploads)] })
