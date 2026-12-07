import { addAbortListener } from 'node:events'
import { Worker } from 'node:worker_threads'
import { settled } from '../../lib/errors.shared.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  ConversationRecord,
  EntryRecord,
  EntryId,
} from '@earendil-works/pi-durable'
import { openChapter } from '../../lib/chapter-read.ts'
import { chapterFiles, readChapters } from '../../lib/chapters.ts'
import { shortTitle } from '../../lib/title.ts'

export const limit = (value: unknown, fallback = 100) => {
  const n = value ?? fallback
  if (typeof n !== 'number' || Number.isNaN(n)) throw new Error('limit must be a number')
  return Math.min(Math.max(1, Math.trunc(n)), 1000)
}
export const id = (value: unknown): ConversationId => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new Error('conversationId must be a positive integer')
  return parseConversationId(value)
}

export function concludedWithOwners(records: readonly ConversationRecord[], concluded: unknown) {
  const done = new Set(Array.isArray(concluded) ? (concluded as ConversationId[]) : [])
  const owners = new Map(records.map((record) => [record.id, record.owner?.conversationId]))
  const topOwner = (conversation: ConversationId) => {
    let at = conversation
    for (let owner = owners.get(at); owner !== undefined; owner = owners.get(at)) at = owner
    return at
  }
  return new Set(
    records.filter((record) => done.has(topOwner(record.id))).map((record) => record.id),
  )
}

export type HistoryRead = 'conversations' | 'entries' | 'search'

export type SearchOptions = {
  conversationId?: ConversationId
  limit?: number
  kinds?: string[]
  full?: boolean
}

export function searchHit(entry: EntryRecord, text: string, options: SearchOptions) {
  if (options.kinds && !options.kinds.includes(entry.kind)) return undefined
  const json = JSON.stringify(entry)
  const at = json.indexOf(text)
  if (at < 0) return undefined
  if (options.full) return entry
  const start = Math.max(0, at - 80)
  const end = Math.min(json.length, at + text.length + 120)
  const time = entry.model?.[0]?.timestamp
  return {
    conversation: entry.conversationId,
    id: entry.id,
    kind: entry.kind,
    ...(typeof time === 'number' && { at: new Date(time).toISOString() }),
    excerpt: `${start > 0 ? '…' : ''}${json.slice(start, end)}${end < json.length ? '…' : ''}`,
  }
}

export type EntriesOptions = { kinds?: string[]; limit?: number; before?: EntryId; full?: boolean }

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
const toolResultHeadAndExitStatusTail = (text: string) =>
  `${text.slice(0, 300)}\n…\n${text.slice(-700)}`

export function compactEntry(entry: EntryRecord) {
  const message = entry.model?.[0] as
    | {
        role?: string
        content?: unknown
        timestamp?: number
        toolName?: string
        stopReason?: string
        errorMessage?: string
        isError?: boolean
      }
    | undefined
  const content = message?.content
  const blocks = (
    typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content)
        ? content
        : []
  ) as { type?: string; text?: string; name?: string; arguments?: unknown }[]
  let text = blocks
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  if (message?.role === 'toolResult' && text.length > 1000)
    text = toolResultHeadAndExitStatusTail(text)
  const tools = blocks
    .filter((block) => block.type === 'toolCall')
    .map((block) => ({ name: block.name, args: cut(JSON.stringify(block.arguments ?? {}), 200) }))
  const stop = message?.stopReason
  const error = message?.errorMessage ?? (message?.isError ? true : undefined)
  return {
    id: entry.id,
    kind: entry.kind,
    ...(typeof message?.timestamp === 'number' && {
      at: new Date(message.timestamp).toISOString(),
    }),
    ...(message?.role && { role: message.role }),
    ...(message?.toolName && { tool: message.toolName }),
    ...(text && { text }),
    ...(tools.length > 0 && { tools }),
    ...(stop && stop !== 'stop' && stop !== 'toolUse' && { stopReason: stop }),
    ...(error !== undefined && { error }),
    ...(entry.data !== undefined &&
      !entry.kind.startsWith('pi.') && { data: cut(JSON.stringify(entry.data), 500) }),
  }
}

export async function closedChapter(home: string, active: string, options: unknown) {
  if (
    !options ||
    typeof options !== 'object' ||
    !('chapter' in options) ||
    options.chapter === undefined
  )
    return undefined
  if ('project' in options && options.project !== undefined)
    throw new Error('chapter and project cannot be used together')
  const chapter = options.chapter
  if (typeof chapter !== 'string') throw new Error('chapter must be a name')
  const { chapters } = await readChapters(home)
  if (!chapters.some(({ name }) => name === chapter))
    throw new Error(
      `Unknown chapter ${chapter}. Chapters: ${chapters.map(({ name }) => name).join(', ')}`,
    )
  return chapter === active ? undefined : chapterFiles(home, chapter).database
}

let previousChapterRead: Promise<void> = Promise.resolve()

export async function readChapterOffThread(
  database: string,
  op: HistoryRead,
  args: unknown[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const cancelled = Promise.withResolvers<never>()
  using listeners = new DisposableStack()
  if (signal) listeners.use(addAbortListener(signal, () => cancelled.reject(signal.reason)))
  const read = previousChapterRead.then(async () => {
    signal?.throwIfAborted()
    await using worker = new Worker(new URL('./chapter-worker.ts', import.meta.url), {
      workerData: { database, op, args },
    })
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) =>
      reject(new Error(`Chapter read worker exited with code ${code} without an answer`)),
    )
    return await Promise.race([promise, cancelled.promise])
  })
  previousChapterRead = settled(read)
  return await Promise.race([read, cancelled.promise])
}

export function readChapter(database: string, op: HistoryRead, args: unknown[]) {
  using chapter = openChapter(database)
  if (op === 'conversations') {
    const concluded = chapter.document('ultimate.ui', 1)?.['ext.conversations.concluded']
    const records = chapter.conversations()
    const done = concludedWithOwners(records, concluded)
    const busy = chapter.busyConversations()
    return records.map((record) => {
      const metadata = chapter.document('ultimate.metadata', record.id) ?? {}
      const cwd = chapter.document('pi.agent', record.id)?.cwd
      const title = metadata.title ?? metadata.inputTitle
      return {
        ...record,
        ...(typeof title === 'string' && { title: shortTitle(title) }),
        ...(metadata.label !== undefined && { label: metadata.label }),
        ...(cwd !== undefined && { cwd }),
        busy: busy.has(record.id),
        ...(metadata.inputAt !== undefined && { inputAt: metadata.inputAt }),
        ...(done.has(record.id) && { concluded: true }),
      }
    })
  }
  const matches: unknown[] = []
  if (op === 'entries') {
    const options = (args[1] ?? {}) as EntriesOptions
    const count = limit(options.limit)
    for (const entry of chapter.entries(id(args[0]), options.before)) {
      if (!options.kinds || options.kinds.includes(entry.kind))
        matches.push(options.full ? entry : compactEntry(entry))
      if (matches.length === count) break
    }
  } else {
    const text = args[0]
    if (typeof text !== 'string' || !text) throw new Error('search text must be nonempty')
    const options = (args[1] ?? {}) as SearchOptions
    const count = limit(options.limit)
    const records =
      options.conversationId === undefined
        ? chapter.conversations()
        : [{ id: id(options.conversationId) }]
    for (const record of records) {
      for (const entry of chapter.entries(
        record.id,
        undefined,
        text.isWellFormed() ? text : undefined,
      )) {
        const hit = searchHit(entry, text, options)
        if (hit) matches.push(hit)
        if (matches.length === count) return matches
      }
    }
  }
  return matches
}
