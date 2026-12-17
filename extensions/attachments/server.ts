import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { AudioContent, Message, UserMessage } from '@earendil-works/pi-ai'
import { AgentDoc, defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { KEPT_MS, MAX_FILE_BYTES_FOR_12_MB_ACTION } from './limits.shared.ts'
import { UploadAction } from './refs.ts'

const uploadsOutsideCheckout = (home: string) => join(home, 'attachments')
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

export async function sweep(home: string, now = Date.now()) {
  const names = await readdir(uploadsOutsideCheckout(home)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    },
  )
  for (const name of names) {
    const uploadedAtMs = Number(/^(\d{13})-/.exec(name)?.[1])
    if (uploadedAtMs && now - uploadedAtMs > KEPT_MS)
      await rm(join(uploadsOutsideCheckout(home), name), { recursive: true, force: true })
  }
}

export default function attachments(host: Pick<ExtensionHost, 'home' | 'onOpen' | 'notice'>) {
  host.onOpen(async () => {
    await sweep(host.home).catch((error: unknown) => {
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

export const actions = {
  upload: implementAction(UploadAction, async (args, { host }) => {
    const { name, data } = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof name !== 'string' || typeof data !== 'string')
      throw new Error('Expected { name, data: base64 }')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.byteLength > MAX_FILE_BYTES_FOR_12_MB_ACTION)
      throw new Error(`Files up to ${MAX_FILE_BYTES_FOR_12_MB_ACTION / 1024 / 1024} MB attach`)
    const dir = join(uploadsOutsideCheckout(host.home), `${Date.now()}-${randomUUID().slice(0, 8)}`)
    await mkdir(dir, { recursive: true })
    const path = join(dir, safeName(name))
    await writeFile(path, bytes)
    return { path }
  }),
}
