import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'

export type ReplyTarget = {
  entry: number
  author: string
  excerpt: string
  reference: string
}

const reference = /^Ultimate conversation #(\d+), message #(\d+)\.[^\n]*\n\n/

export function quoted(
  text: string,
): { conversation: ConversationId; entry: EntryId; rest: string } | undefined {
  const match = reference.exec(text)
  if (!match) return undefined
  return {
    conversation: parseConversationId(Number(match[1])),
    entry: parseEntryId(Number(match[2])),
    rest: text.slice(match[0].length),
  }
}

export function excerptOf(entry: EntryRecord | undefined) {
  const message = entry?.model?.[0]
  if (!message || (message.role !== 'user' && message.role !== 'assistant')) return ''
  const content = message.content
  const text =
    typeof content === 'string'
      ? content
      : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(' ')
  return (quoted(text)?.rest ?? text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export const isUserMessage = (entry: EntryRecord | undefined) => entry?.model?.[0]?.role === 'user'
