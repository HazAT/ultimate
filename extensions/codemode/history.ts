import { sliceWhole, sliceWholeEnd } from '../../lib/format.shared.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  ConversationRecord,
  EntryRecord,
  EntryId,
} from '@earendil-works/pi-durable'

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
  const inConcludedTree = (conversation: ConversationId) => {
    for (let at: ConversationId | undefined = conversation; at !== undefined; at = owners.get(at))
      if (done.has(at)) return true
    return false
  }
  return new Set(records.filter((record) => inConcludedTree(record.id)).map((record) => record.id))
}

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
  const before = json.slice(0, at)
  const after = json.slice(at)
  const end = text.length + 120
  const time = entry.model?.[0]?.timestamp
  return {
    conversation: entry.conversationId,
    id: entry.id,
    kind: entry.kind,
    ...(typeof time === 'number' && { at: new Date(time).toISOString() }),
    excerpt: `${before.length > 80 ? '…' : ''}${sliceWholeEnd(before, 80)}${sliceWhole(after, end)}${after.length > end ? '…' : ''}`,
  }
}

export type EntriesOptions = { kinds?: string[]; limit?: number; before?: EntryId; full?: boolean }

const cut = (text: string, max: number) => (text.length > max ? `${sliceWhole(text, max)}…` : text)
const toolResultHeadAndExitStatusTail = (text: string) =>
  `${sliceWhole(text, 300)}\n…\n${sliceWholeEnd(text, 700)}`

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
