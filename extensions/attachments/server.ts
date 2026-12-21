import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  appendFile,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
} from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { AudioContent, Message, UserMessage } from '@earendil-works/pi-ai'
import { AgentDoc, defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { KEPT_MS, maxBytes, PIECE_BYTES } from './limits.shared.ts'
import { CancelUploadAction, UploadAction } from './refs.ts'

const uploadsOutsideCheckout = (home: string) => join(home, 'attachments')
const unfinished = '.partial'
const uploadId = /^\d{13}-[0-9a-f]{8}$/
const MAX_AUDIO_BYTES = 50 * 1024 * 1024
const audioReference = /^Attached file: `([^`\n]+)` \([^,\n]+, ([^)\n]+)\) at `([^`\n]+)`$/
const audioMimeTypes = new Map([
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg'],
  ['.m4a', 'audio/mp4'],
  ['.webm', 'audio/webm'],
  ['.ogg', 'audio/ogg'],
])

async function readAudio(
  root: string,
  path: string,
  mimeType: string,
): Promise<AudioContent | undefined> {
  if (!isAbsolute(path) || !resolve(path).startsWith(`${root}${sep}`)) return undefined
  try {
    const stored = await realpath(path)
    if (!stored.startsWith(`${await realpath(root)}${sep}`)) return undefined
    await using file = await open(
      stored,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    const info = await file.stat()
    if (!info.isFile() || info.size === 0 || info.size > MAX_AUDIO_BYTES) return undefined
    const bytes = await buffer(file.createReadStream({ end: MAX_AUDIO_BYTES, autoClose: false }))
    if (bytes.length > MAX_AUDIO_BYTES) return undefined
    return { type: 'audio', data: bytes.toString('base64'), mimeType }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}

async function withAudio(root: string, message: UserMessage): Promise<UserMessage> {
  const parts: Exclude<UserMessage['content'], string> =
    typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : message.content
  const content: typeof parts = []
  for (const part of parts) {
    content.push(part)
    if (part.type !== 'text') continue
    for (const line of part.text.split('\n')) {
      const match = audioReference.exec(line)
      if (!match) continue
      const [, name, type, path] = match
      const mimeType = audioMimeTypes.get(extname(name).toLowerCase())
      if (
        !mimeType ||
        !(
          type.startsWith('audio/') ||
          type === 'application/octet-stream' ||
          (type === 'video/webm' && mimeType === 'audio/webm')
        )
      )
        continue
      const audio = await readAudio(root, path, mimeType)
      if (audio) content.push(audio)
    }
  }
  return content.length === parts.length ? message : { ...message, content }
}

export function safeName(name: string) {
  const cleaned = basename(name.replaceAll('\\', '/'))
    .replace(/(?![\u0080-\u009f])[\p{Cc}`]/gu, '')
    .trim()
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 200) : 'file'
}

export async function sweep(home: string, now = Date.now(), startedAt = now) {
  const names = await readdir(uploadsOutsideCheckout(home)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    },
  )
  for (const name of names) {
    const entry = join(uploadsOutsideCheckout(home), name)
    const uploadedAtMs = Number(/^(\d{13})-/.exec(name)?.[1])
    const expired = uploadedAtMs && now - uploadedAtMs > KEPT_MS
    if (!name.endsWith(unfinished)) {
      if (expired) await rm(entry, { recursive: true, force: true })
      continue
    }
    const partial = await stat(entry).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (expired || (partial && partial.mtimeMs < startedAt)) await rm(entry, { force: true })
  }
}

export default function attachments(
  host: Pick<ExtensionHost, 'home' | 'onOpen' | 'notice' | 'resource'>,
) {
  const startedAt = host.resource('attachments.started', () => Date.now())
  host.onOpen(async () => {
    await sweep(host.home, Date.now(), startedAt).catch((error: unknown) => {
      host.notice(`Attachments cleanup failed: ${String(error)}`)
    })
  })
  const root = resolve(uploadsOutsideCheckout(host.home))
  return defineExtension({
    name: 'attachments',
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async ({ messages }, api, context) => {
          const ref = (await api.snapshot(AgentDoc, api.conversationId, context))?.model
          if (!ref || !api.models.getModel(ref.provider, ref.modelId)?.input.includes('audio'))
            return undefined
          const rebuilt: Message[] = []
          for (const message of messages)
            rebuilt.push(message.role === 'user' ? await withAudio(root, message) : message)
          return { messages: rebuilt }
        },
      }),
    ],
  })
}

function folderOf(home: string, id: unknown) {
  if (typeof id !== 'string' || !uploadId.test(id))
    throw new Error('Unknown upload id; attach the file again.')
  return join(uploadsOutsideCheckout(home), id)
}

export const actions = {
  upload: implementAction(UploadAction, async (args, { host }) => {
    const { name, size, offset, data, id } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      typeof name !== 'string' ||
      typeof data !== 'string' ||
      !Number.isSafeInteger(size) ||
      !Number.isSafeInteger(offset)
    )
      throw new Error('Expected { name, size, offset, data: base64, id? }')
    const total = size as number
    const at = offset as number
    const limit = maxBytes(name)
    if (total > limit)
      throw new Error(`${safeName(name)} is over ${limit / 1024 / 1024} MB, the most it attaches.`)
    const bytes = Buffer.from(data, 'base64')
    if (bytes.byteLength > PIECE_BYTES || at + bytes.byteLength > total)
      throw new Error(`Pieces up to ${PIECE_BYTES / 1024 / 1024} MB, within the file's size.`)
    const folder =
      id === undefined
        ? join(uploadsOutsideCheckout(host.home), `${Date.now()}-${randomUUID().slice(0, 8)}`)
        : folderOf(host.home, id)
    const partial = `${folder}${unfinished}`
    if (id === undefined) {
      if (at !== 0) throw new Error('An upload starts at offset 0.')
      await mkdir(uploadsOutsideCheckout(host.home), { recursive: true })
      await appendFile(partial, bytes, { flag: 'wx' })
    } else {
      await using file = await open(partial, constants.O_WRONLY | constants.O_APPEND).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') throw new Error('This upload was canceled or has finished.')
          throw error
        },
      )
      const written = await file.stat()
      if (written.size !== at)
        throw new Error(`Expected the piece at ${written.size}, got ${at}; attach the file again.`)
      await file.writeFile(bytes)
    }
    const upload = basename(folder)
    if (at + bytes.byteLength < total) return { id: upload }
    const path = join(folder, safeName(name))
    await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new Error('This upload was canceled or has finished.')
      throw error
    })
    await rename(partial, path).catch(async (error: NodeJS.ErrnoException) => {
      await rmdir(folder)
      if (error.code === 'ENOENT') throw new Error('This upload was canceled or has finished.')
      throw error
    })
    return { id: upload, path }
  }),
  cancel: implementAction(CancelUploadAction, async (args, { host }) => {
    const folder = folderOf(
      host.home,
      args && typeof args === 'object' && 'id' in args ? args.id : undefined,
    )
    await rm(`${folder}${unfinished}`, { force: true })
    return null
  }),
}
