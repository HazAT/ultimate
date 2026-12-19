import type { UserMessage } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessageEntry } from '@ultimate/extensions/entries/refs.ts'
import type { DeliveredMessage } from '@ultimate/extensions/entries/refs.ts'

export interface HumanPrompt {
  entryId: EntryId
  preview: string
  timestamp?: number
  kind: 'prompt' | 'answer' | 'review'
}

export interface IndexedPrompt extends HumanPrompt {
  index: number
}

export interface ScrollViewport {
  height: number
  scrollTop: number
  atBottom: boolean
}

const attachmentRe = /^Attached file: `([^`\n]+)` \(([^,\n]+), ([^)\n]+)\) at `([^`\n]+)`$/
const skillRe =
  /^<skill name="([^"]+)" location="[^"]+">\nReferences are relative to [^\n]*\n\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]*))?$/

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isDismissal = (m: Pick<DeliveredMessage, 'reply' | 'dismissed' | 're' | 'text'>) =>
  m.dismissed === true ||
  (m.reply === false &&
    m.re !== undefined &&
    (m.text.startsWith(`The user dismissed your question (message ${m.re}):`) ||
      m.text.startsWith(`Your question (message ${m.re}) is closed without an answer:`)))

function reviewPreview(data: unknown): string | undefined {
  if (!isRecord(data) || !isRecord(data.review)) return undefined
  const note = typeof data.review.note === 'string' ? oneLine(data.review.note) : ''
  const count = Array.isArray(data.review.comments) ? data.review.comments.length : 0
  if (note && count > 0) return `Review (${count}): ${note}`
  if (note) return `Review: ${note}`
  return count > 0 ? `Review (${count} ${count === 1 ? 'comment' : 'comments'})` : 'Diff review'
}

function previewFromUserEntry(entry: EntryRecord, message: UserMessage): HumanPrompt {
  const timestamp = typeof message.timestamp === 'number' ? message.timestamp : undefined
  const review = reviewPreview(entry.data)
  if (review) return { entryId: entry.id, preview: review, timestamp, kind: 'review' }

  let images = 0
  const raw =
    typeof message.content === 'string'
      ? message.content
      : message.content
          .flatMap((block) => {
            if (block.type === 'text') return [block.text]
            if (block.type === 'image') images++
            return []
          })
          .join('\n')
  const typed =
    isRecord(entry.data) && typeof entry.data.typed === 'string' && entry.data.typed.trim()
      ? entry.data.typed
      : raw

  const files: string[] = []
  const body = typed
    .split('\n')
    .filter((line) => {
      const match = attachmentRe.exec(line)
      if (match) files.push(match[1])
      return !match
    })
    .join('\n')
    .trim()

  const skill = skillRe.exec(body)
  const text = oneLine(skill ? (skill[2] ? `/${skill[1]} ${skill[2]}` : `/${skill[1]}`) : body)
  const media = [
    images === 1 ? 'Image' : images > 1 ? `${images} images` : '',
    files.length === 1 ? files[0] : files.length > 1 ? `${files.length} files` : '',
  ].filter(Boolean)
  const preview = text || (media.length ? `[${media.join(' · ')}]` : '(empty message)')
  return { entryId: entry.id, preview, timestamp, kind: 'prompt' }
}

function previewFromAnswer(message: DeliveredMessage): string {
  const answers = message.response?.answers
  if (answers?.length) {
    const parts = answers
      .map((item) => oneLine(Array.isArray(item.answer) ? item.answer.join(', ') : item.answer))
      .filter(Boolean)
    const note = message.response?.note ? oneLine(message.response.note) : ''
    const summary = (note ? [...parts, note] : parts).join(' · ')
    if (summary) return summary
  }
  return oneLine(message.text) || 'Answered question'
}

export function toHumanPrompt(
  entry: EntryRecord,
  conversationId?: ConversationId,
): HumanPrompt | undefined {
  if (conversationId !== undefined && entry.conversationId !== conversationId) return undefined
  if (entry.kind === 'pi.user') {
    const message = entry.model?.[0]
    return message?.role === 'user' ? previewFromUserEntry(entry, message) : undefined
  }
  if (
    MessageEntry.is(entry) &&
    entry.data.from === 'user' &&
    entry.data.via === undefined &&
    !isDismissal(entry.data)
  ) {
    const model = entry.model?.[0]
    const timestamp =
      model && 'timestamp' in model && typeof model.timestamp === 'number'
        ? model.timestamp
        : undefined
    return { entryId: entry.id, preview: previewFromAnswer(entry.data), timestamp, kind: 'answer' }
  }
  return undefined
}

export const extractHumanPrompts = (
  entries: readonly EntryRecord[],
  conversationId?: ConversationId,
): HumanPrompt[] =>
  entries.flatMap((entry) => {
    const prompt = toHumanPrompt(entry, conversationId)
    return prompt ? [prompt] : []
  })

export function activePromptIndex(tops: readonly number[], viewport: ScrollViewport): number {
  if (tops.length === 0) return -1
  const anchor = Math.min(120, Math.max(0, viewport.height * 0.3))
  let active = -1
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= anchor) active = i
    else break
  }
  if (active < 0) active = 0
  if (viewport.atBottom && viewport.scrollTop > 0) {
    for (let i = tops.length - 1; i >= active; i--) {
      if (tops[i] < viewport.height) return i
    }
  }
  return active
}

export function stepIndex(current: number, total: number, delta: -1 | 1): number {
  if (total <= 0) return -1
  return Math.max(0, Math.min(total - 1, Math.max(0, Math.min(total - 1, current)) + delta))
}

export function filterPrompts(prompts: readonly IndexedPrompt[], query: string): IndexedPrompt[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...prompts]
  return prompts.filter((prompt) => {
    const number = String(prompt.index + 1)
    const haystack = `${number} #${number} ${prompt.preview.toLowerCase()}`
    return terms.every((term) => haystack.includes(term))
  })
}

export const outlineDialogId = (conversationId: ConversationId | undefined) =>
  conversationId === undefined ? 'prompt-nav.outline' : `prompt-nav.outline:${conversationId}`
