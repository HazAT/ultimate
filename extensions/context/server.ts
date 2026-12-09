import type { Message, Tool } from '@earendil-works/pi-ai'
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { BACKGROUND_CONTEXT as context, withAbortSignal } from '@earendil-works/chord/context'
import {
  AssistantEntry,
  CompactionEntry,
  ResetEntry,
  ROOT_CONVERSATION_ID,
  SystemEntry,
} from '@earendil-works/pi-durable'
import type {
  Conversation,
  ConversationId,
  Cursor,
  EntryId,
  EntryQuery,
  EntryRecord,
} from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { createPatch } from 'diff'
import { implementAction } from '../../lib/actions.ts'
import { estimateAfterHead, promptTokens } from '../../lib/context-usage.shared.ts'
import { offsetEntryId, parseEntryId } from '../../lib/ids.shared.ts'
import type { ActionContext } from '../../server/actions.ts'
import { ChangeAction, CompactionAction, PromptAction } from './refs.ts'
import type { PromptChange } from './refs.ts'

async function conversationOf(host: ActionContext['host'], conversationId?: ConversationId) {
  const id = conversationId ?? ROOT_CONVERSATION_ID
  const conversation = await host.harness().conversation(id, context)
  if (!conversation) throw new Error(`Conversation #${id} does not exist`)
  return conversation
}

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line && !line.startsWith('<')) ?? ''

const unescape = (text: string) =>
  text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')

function skillsOf(listing: string | undefined) {
  const blocks = listing?.matchAll(
    /<skill>\s*<name>([^<]*)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]*)<\/location>\s*<\/skill>/g,
  )
  return [...(blocks ?? [])].map(([block, name, description, location]) => ({
    name: unescape(name),
    hint: unescape(description),
    text: `${unescape(description)}\n\n${unescape(location)}`,
    tokens: estimateTextTokens(block),
  }))
}

function replay(messages: readonly Message[]) {
  const sections = new Map<string, string>()
  const tools = new Map<string, Tool>()
  for (const message of messages) {
    if (message.role !== 'system') continue
    for (const [name, text] of Object.entries(message.sections ?? {}))
      if (text === null) sections.delete(name)
      else sections.set(name, text)
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
    for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool)
  }
  return { sections, tools }
}

function changes<T>(before: Map<string, T>, after: Map<string, T>) {
  const same = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b)
  return {
    added: [...after.keys()].filter((name) => !before.has(name)),
    removed: [...before.keys()].filter((name) => !after.has(name)),
    changed: [...after.keys()].filter(
      (name) => before.has(name) && !same(before.get(name)!, after.get(name)!),
    ),
  }
}

const lines = (text?: string) => (text ? `${text}\n` : '')

export function promptChange(
  before: readonly Message[],
  after: readonly Message[],
  rebuilt: boolean,
): PromptChange {
  const old = replay(before)
  const now = replay(after)
  const skills = (sections: Map<string, string>) =>
    new Map(skillsOf(sections.get('skills')).map((skill) => [skill.name, skill.text]))
  const sections = changes(old.sections, now.sections)
  const patch = (name: string) =>
    createPatch(name, lines(old.sections.get(name)), lines(now.sections.get(name)), '', '', {
      context: 2,
    })
  return {
    rebuilt,
    sections: [
      ...sections.added.map((name) => ({ name, change: 'added' as const, patch: patch(name) })),
      ...sections.changed.map((name) => ({ name, change: 'changed' as const, patch: patch(name) })),
      ...sections.removed.map((name) => ({ name, change: 'removed' as const, patch: patch(name) })),
    ],
    tools: changes(old.tools, now.tools),
    skills: changes(skills(old.sections), skills(now.sections)),
  }
}

async function scan(
  conversation: Conversation,
  query: Omit<EntryQuery, 'conversationId'>,
  read: Context,
  found: (entry: EntryRecord) => 'take' | 'stop' | undefined,
) {
  let cursor: Cursor | undefined
  do {
    const page = await conversation.entries(query, 64, cursor, read)
    for (const entry of page.items) {
      const verdict = found(entry)
      if (verdict === 'take') return entry
      if (verdict === 'stop') return undefined
    }
    cursor = page.next
  } while (cursor)
  return undefined
}

async function systemChange(conversation: Conversation, at: EntryId, read: Context) {
  const after = await conversation.context(read, { at })
  const index = after.entries.findIndex((entry) => entry.id === at)
  if (index < 0 || !SystemEntry.is(after.entries[index]))
    throw new Error(`Entry ${at} is not a pi.system entry of conversation #${conversation.id}`)
  const head = after.head
  const rebuilt =
    head !== undefined &&
    !after.entries.some((entry) => SystemEntry.is(entry) && entry.id > head.id && entry.id < at)
  if (!rebuilt)
    return promptChange(after.contributions.slice(0, index).flat(), after.messages, false)
  const previous = (
    await conversation.entries({ maxEntryId: offsetEntryId(head.id, -1) }, 1, undefined, read)
  ).items[0]
  const before = previous ? (await conversation.context(read, { at: previous.id })).messages : []
  return promptChange(before, after.messages, true)
}

const entryArg = (args: unknown) => {
  const at =
    args && typeof args === 'object' && !Array.isArray(args)
      ? (args as { entry?: unknown }).entry
      : undefined
  if (typeof at !== 'number' || !Number.isSafeInteger(at))
    throw new Error('entry must be an entry id of this conversation')
  return parseEntryId(at)
}

const assistantOf = (entry: EntryRecord) => {
  const message = entry.model?.[0]
  return AssistantEntry.is(entry) &&
    message?.role === 'assistant' &&
    promptTokens(message.usage) > 0
    ? message
    : undefined
}

const isMarker = (entry: EntryRecord) => CompactionEntry.is(entry) || ResetEntry.is(entry)

export const actions = {
  prompt: implementAction(PromptAction, async (args, { host, conversationId, signal }) => {
    const conversation = await conversationOf(host, conversationId)
    const view = await conversation.context(
      withAbortSignal(signal, context),
      args === null ? undefined : { at: entryArg({ entry: (args as { at?: unknown }).at }) },
    )
    const { sections, tools } = replay(view.messages)
    return {
      sections: [...sections].map(([name, text]) => ({
        name,
        hint: firstLine(text),
        text,
        tokens: estimateTextTokens(text),
      })),
      skills: skillsOf(sections.get('skills')),
      tools: [...tools.values()].map((tool) => ({
        name: tool.name,
        hint: tool.description.split('\n')[0],
        text: `${tool.description}\n\n${JSON.stringify(tool.parameters, null, 2)}`,
        tokens: estimateTextTokens(JSON.stringify(tool)),
      })),
    }
  }),
  change: implementAction(ChangeAction, async (args, { host, conversationId, signal }) => {
    const conversation = await conversationOf(host, conversationId)
    return systemChange(conversation, entryArg(args), withAbortSignal(signal, context))
  }),
  compaction: implementAction(CompactionAction, async (args, { host, conversationId, signal }) => {
    const at = entryArg(args)
    const conversation = await conversationOf(host, conversationId)
    const read = withAbortSignal(signal, context)
    const [target] = (
      await conversation.entries({ minEntryId: at, maxEntryId: at }, 1, undefined, read)
    ).items
    if (!target || !CompactionEntry.is(target))
      throw new Error(
        `Entry ${at} is not a pi.compaction entry of conversation #${conversation.id}`,
      )
    const own = (entry: EntryRecord) => entry.conversationId === conversation.id
    const before = await scan(conversation, { maxEntryId: offsetEntryId(at, -1) }, read, (entry) =>
      own(entry) && assistantOf(entry) ? 'take' : undefined,
    )
    let next: EntryRecord | undefined
    let system: EntryRecord | undefined
    await scan(
      conversation,
      { minEntryId: offsetEntryId(at, 1), order: 'ascending' },
      read,
      (entry) => {
        if (!own(entry) || isMarker(entry)) return 'stop'
        if (SystemEntry.is(entry)) system ??= entry
        if (system && assistantOf(entry)) next = entry
        return next ? 'stop' : undefined
      },
    )
    const earlier = before && assistantOf(before)!
    const later = next && assistantOf(next)!
    const model = later ?? earlier
    const estimate = later
      ? undefined
      : estimateAfterHead(
          before ? (await conversation.context(read, { at: before.id })).messages : [],
          (await conversation.context(read, { at })).messages,
        )
    return {
      ...(earlier ? { before: promptTokens(earlier.usage) } : {}),
      after: later ? promptTokens(later.usage) : estimate!,
      estimated: !later,
      ...(model
        ? { window: host.modelRuntime.getModel(model.provider, model.model)?.contextWindow }
        : {}),
      ...(system ? { system: await systemChange(conversation, system.id, read) } : {}),
    }
  }),
}

export default { name: 'context' }
