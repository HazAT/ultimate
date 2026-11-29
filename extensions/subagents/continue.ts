import { existsSync } from 'node:fs'
import {
  AgentDoc,
  AssistantEntry,
  CompactionEntry,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { AgentState, ConversationId, EntryRecord, Tx } from '@earendil-works/pi-durable'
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
  let answer: string | undefined
  const exchanges: string[] = []
  for (const entry of reader.entries(id)) {
    if (CompactionEntry.is(entry)) {
      summary = messageText(entry, 'user')
      break
    }
    if (exchanges.length === 5) continue
    if (AssistantEntry.is(entry)) {
      answer ||= messageText(entry, 'assistant')
      continue
    }
    const note = NoteEntry.is(entry) || MessageEntry.is(entry) ? entry.data?.text : undefined
    if (isInput(entry) || note !== undefined) {
      const input = note ?? messageText(entry, 'user')
      if (input)
        exchanges.push(
          `User: ${cut(input, 600)}${answer ? `\nAssistant: ${cut(answer, 1500)}` : ''}`,
        )
      answer = undefined
    }
  }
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
  for (const { name: chapter } of (await readChapters(home)).chapters.toReversed()) {
    if (chapter === active) continue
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
