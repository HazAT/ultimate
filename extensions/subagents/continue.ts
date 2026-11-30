import { existsSync } from 'node:fs'
import {
  AgentDoc,
  AssistantEntry,
  CompactionEntry,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type {
  AgentState,
  ConversationId,
  EntryId,
  EntryRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { openChapter } from '../../lib/chapter-read.ts'
import { chapterFiles, readChapters } from '../../lib/chapters.ts'
import { isInput } from '../../lib/entries.shared.ts'
import { MessageEntry, NoteEntry } from '../entries/api.ts'
import { Profile, Standing } from './api.ts'
import { ContinuedEntry } from './refs.ts'

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const string = (value: unknown) => (typeof value === 'string' ? value : undefined)
const titleOf = (metadata: { title?: unknown; inputTitle?: unknown } | undefined) =>
  string(metadata?.title ?? metadata?.inputTitle)

export function chapterTitle(home: string, chapter: string, id: ConversationId) {
  using reader = openChapter(chapterFiles(home, chapter).database)
  return titleOf(reader.document('ultimate.metadata', id))
}

function messageText(entry: EntryRecord, role: 'user' | 'assistant') {
  return entry.model
    ?.flatMap((message) => {
      if (message.role !== role) return []
      return typeof message.content === 'string'
        ? [message.content]
        : message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
    })
    .join('\n')
    .trim()
}

function attributedText(entry: EntryRecord) {
  const note = NoteEntry.is(entry)
  const data = note ? entry.data : MessageEntry.is(entry) ? entry.data : undefined
  if (!data?.text) return undefined
  const { from, text } = data
  const sender = typeof from === 'number' ? `#${from}` : from
  return `${note ? 'Note' : 'Message'}${sender === undefined ? '' : ` from ${sender}`}: ${cut(text, 600)}`
}

function readRecap(reader: ReturnType<typeof openChapter>, chapter: string, id: ConversationId) {
  const metadata = reader.document('ultimate.metadata', id)
  const title = titleOf(metadata)
  const label = string(metadata?.label)
  const definition = string(reader.document(Profile.definition.kind, id)?.definition)
  const standing = reader.document(Standing.definition.kind, ROOT_CONVERSATION_ID)
  const standingName = Object.keys(standing ?? {}).find((name) => standing?.[name] === id)
  const agent = reader.document(AgentDoc.definition.kind, id) as AgentState | undefined
  const ref = `${chapter}#${id}`
  const header = `Continued from \`${ref}\`${title ? ` (${cut(title.replace(/\s+/g, ' '), 600)})` : ''}. That conversation stays readable in its chapter: codemode \`ultimate.entries(${id}, { chapter: '${chapter}' })\` and \`ultimate.search(text, { conversationId: ${id}, chapter: '${chapter}' })\`.`
  let summary: string | undefined
  let firstKept: EntryId | undefined
  let hasAnswer = false
  let details: string[] = []
  const exchanges: string[] = []
  for (const entry of reader.entries(id)) {
    if (firstKept !== undefined && entry.id < firstKept) break
    if (CompactionEntry.is(entry)) {
      if (firstKept === undefined) {
        summary = messageText(entry, 'user')
        firstKept = entry.head ?? entry.id
      }
      continue
    }
    if (exchanges.length === 5) {
      if (firstKept !== undefined) break
      continue
    }
    if (AssistantEntry.is(entry) && !hasAnswer) {
      const answer = messageText(entry, 'assistant')
      if (answer) {
        hasAnswer = true
        details.push(`Assistant: ${cut(answer, 1500)}`)
      }
      continue
    }
    const attributed = attributedText(entry)
    if (isInput(entry)) {
      const question = messageText(entry, 'user')
      const input = attributed ?? (question ? `User: ${cut(question, 600)}` : undefined)
      if (input) exchanges.push([input, ...details.toReversed()].join('\n'))
      details = []
      hasAnswer = false
    } else if (attributed) details.push(attributed)
  }
  if (details.length && exchanges.length < 5) exchanges.push(details.toReversed().join('\n'))
  const intro = [header, ...(summary ? [cut(summary, 6000)] : [])].join('\n\n')
  const recent: string[] = []
  let remaining = 12000 - intro.length
  for (const exchange of exchanges) {
    if (remaining <= 2) break
    const part = cut(exchange, remaining - 2)
    recent.push(part)
    remaining -= part.length + 2
  }
  return {
    title,
    label,
    definition,
    standingName,
    cwd: agent?.cwd,
    model: agent?.model,
    thinking: agent?.thinkingLevel,
    text: [intro, ...recent.toReversed()].join('\n\n'),
  }
}

export function chapterRecap(home: string, chapter: string, id: ConversationId) {
  using reader = openChapter(chapterFiles(home, chapter).database)
  return readRecap(reader, chapter, id)
}

export async function standingRecap(home: string, active: string, name: string) {
  const { chapters } = await readChapters(home)
  const activeIndex = chapters.findIndex((chapter) => chapter.name === active)
  for (const { name: chapter } of chapters.slice(0, Math.max(0, activeIndex)).toReversed()) {
    const { database } = chapterFiles(home, chapter)
    if (!existsSync(database)) continue
    using reader = openChapter(database)
    const index = reader.document(Standing.definition.kind, ROOT_CONVERSATION_ID) as
      | Record<string, ConversationId>
      | undefined
    const from = index && Object.hasOwn(index, name) ? index[name] : undefined
    if (from !== undefined && reader.conversation(from))
      return { chapter, from, ...readRecap(reader, chapter, from) }
  }
  return undefined
}

export async function appendRecap(
  tx: Tx,
  id: ConversationId,
  recap: { chapter: string; from: ConversationId; title?: string; text: string },
) {
  const { chapter, from, title, text } = recap
  await tx.appendEntry(ContinuedEntry, id, {
    data: { chapter, from, ...(title === undefined ? {} : { title }) },
    model: [{ role: 'user', content: text, timestamp: Date.now() }],
  })
}
