import type { UserMessage } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessageEntry } from '@ultimate/extensions/entries/refs.ts'
import type { DeliveredMessage } from '@ultimate/extensions/entries/refs.ts'

export type HumanPromptKind = 'prompt' | 'answer' | 'review'

export interface HumanPrompt {
  entryId: EntryId
  preview: string
  timestamp?: number
  kind: HumanPromptKind
}

export interface IndexedPrompt extends HumanPrompt {
  index: number
}

export interface PromptPosition {
  top: number
  bottom: number
}

export interface ScrollViewport {
  height: number
  scrollTop: number
  atBottom: boolean
}

const attachmentPattern = /^Attached file: `([^`\n]+)` \(([^,\n]+), ([^)\n]+)\) at `([^`\n]+)`$/
const skillPattern =
  /^<skill name="([^"]+)" location="([^"]+)">\nReferences are relative to [^\n]*\n\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]*))?$/

const collapseWhitespace = (text: string) => text.replace(/\s+/g, ' ').trim()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isDismissal = (message: Pick<DeliveredMessage, 'reply' | 'dismissed' | 're' | 'text'>) =>
  message.dismissed === true ||
  (message.reply === false &&
    message.re !== undefined &&
    (message.text.startsWith(`The user dismissed your question (message ${message.re}):`) ||
      message.text.startsWith(
        `Your question (message ${message.re}) is closed without an answer:`,
      )))

function reviewPreview(data: unknown): string | undefined {
  if (!isRecord(data) || !isRecord(data.review)) return undefined
  const { review } = data
  const note = typeof review.note === 'string' ? collapseWhitespace(review.note) : ''
  const count = Array.isArray(review.comments) ? review.comments.length : 0
  if (note && count > 0) return `Review (${count}): ${note}`
  if (note) return `Review: ${note}`
  if (count > 0) return `Review (${count} ${count === 1 ? 'comment' : 'comments'})`
  return 'Diff review'
}

function userTextAndMedia(content: Readonly<UserMessage['content']>) {
  if (typeof content === 'string') return { text: content, images: 0 }
  let images = 0
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text') parts.push(block.text)
    else if (block.type === 'image') images++
  }
  return { text: parts.join('\n'), images }
}

function stripAttachments(text: string) {
  const files: string[] = []
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const match = attachmentPattern.exec(line)
    if (match) files.push(match[1])
    else kept.push(line)
  }
  return { text: kept.join('\n').trim(), files }
}

function unwrapSkill(text: string) {
  const match = skillPattern.exec(text)
  if (!match) return text
  const [, name, , , request] = match
  const cleaned = request ? collapseWhitespace(request) : ''
  return cleaned ? `/${name} ${cleaned}` : `/${name}`
}

function mediaFallback(images: number, files: readonly string[]) {
  const labels: string[] = []
  if (images === 1) labels.push('Image')
  else if (images > 1) labels.push(`${images} images`)
  if (files.length === 1) labels.push(files[0])
  else if (files.length > 1) labels.push(`${files.length} files`)
  return labels.length ? `[${labels.join(' · ')}]` : undefined
}

function previewFromUserEntry(entry: EntryRecord, message: UserMessage): HumanPrompt {
  const review = reviewPreview(entry.data)
  const timestamp = typeof message.timestamp === 'number' ? message.timestamp : undefined
  if (review) return { entryId: entry.id, preview: review, timestamp, kind: 'review' }

  const { text: raw, images } = userTextAndMedia(message.content)
  const typed =
    isRecord(entry.data) && typeof entry.data.typed === 'string' && entry.data.typed.trim()
      ? entry.data.typed
      : undefined
  const stripped = stripAttachments(typed ?? raw)
  const unwrapped = unwrapSkill(stripped.text)
  const singleLine = collapseWhitespace(unwrapped)
  const preview = singleLine || mediaFallback(images, stripped.files) || '(empty message)'
  return { entryId: entry.id, preview, timestamp, kind: 'prompt' }
}

function previewFromAnswer(message: DeliveredMessage): string {
  const answers = message.response?.answers
  if (answers?.length) {
    const values = answers
      .map((item) => (Array.isArray(item.answer) ? item.answer.join(', ') : item.answer))
      .map(collapseWhitespace)
      .filter(Boolean)
    const note = message.response?.note ? collapseWhitespace(message.response.note) : ''
    const summary = [...values, ...(note ? [note] : [])].join(' · ')
    if (summary) return summary
  }
  return collapseWhitespace(message.text) || 'Answered question'
}

export function toHumanPrompt(
  entry: EntryRecord,
  conversationId?: ConversationId,
): HumanPrompt | undefined {
  if (conversationId !== undefined && entry.conversationId !== conversationId) return undefined

  if (entry.kind === 'pi.user') {
    const message = entry.model?.[0]
    if (message?.role !== 'user') return undefined
    return previewFromUserEntry(entry, message)
  }

  if (MessageEntry.is(entry)) {
    if (entry.data.from !== 'user') return undefined
    if (entry.data.via !== undefined) return undefined
    if (isDismissal(entry.data)) return undefined
    const model = entry.model?.[0]
    const timestamp =
      model && 'timestamp' in model && typeof model.timestamp === 'number'
        ? model.timestamp
        : undefined
    return {
      entryId: entry.id,
      preview: previewFromAnswer(entry.data),
      timestamp,
      kind: 'answer',
    }
  }

  return undefined
}

export function extractHumanPrompts(
  entries: readonly EntryRecord[],
  conversationId?: ConversationId,
): HumanPrompt[] {
  const prompts: HumanPrompt[] = []
  for (const entry of entries) {
    const prompt = toHumanPrompt(entry, conversationId)
    if (prompt) prompts.push(prompt)
  }
  return prompts
}

export function activePromptIndex(
  positions: readonly PromptPosition[],
  viewport: ScrollViewport,
): number {
  if (positions.length === 0) return -1
  const anchor = Math.min(120, Math.max(0, viewport.height * 0.3))
  let active = -1
  for (let i = 0; i < positions.length; i++) {
    if (positions[i].top <= anchor) active = i
    else break
  }
  if (active < 0) active = 0
  if (viewport.atBottom && viewport.scrollTop > 0) {
    for (let i = positions.length - 1; i >= active; i--) {
      if (positions[i].top < viewport.height) return i
    }
  }
  return active
}

export function stepIndex(current: number, total: number, delta: -1 | 1): number {
  if (total <= 0) return -1
  const clamped = Math.max(0, Math.min(total - 1, current))
  return Math.max(0, Math.min(total - 1, clamped + delta))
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
