import type { AssistantMessage } from '@earendil-works/pi-ai'
import type {
  ConversationId,
  Cursor,
  EntryId,
  SubmissionRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { LiveDoc } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Subagents } from '../subagents/api.ts'

const textOf = (message: AssistantMessage | undefined) =>
  (message?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')

export async function childOf(tx: Tx, id: ConversationId) {
  const parent = (await tx.conversation(id))?.owner?.conversationId
  if (parent === undefined) return undefined
  const agent = (await tx.doc(Subagents, parent)).agents[String(id)]
  return agent && { parent, seen: agent.seen }
}

export const taken = (seen: EntryId | undefined, entry: EntryId) =>
  seen !== undefined && entry <= seen

export function subagentAnswer(message: AssistantMessage | undefined) {
  const text = textOf(message)
  if (
    !message ||
    message.stopReason === 'aborted' ||
    message.stopReason === 'error' ||
    !text.trim()
  )
    return `Failed: ended its turn without an answer${message?.stopReason === 'aborted' || message?.stopReason === 'error' ? ` (${message.stopReason})` : ''}`
  return `Returned model: ${message.provider && message.model ? `${message.provider}/${message.model}` : 'unknown'}\n${text}`
}

export async function lastWordsOfRun(tx: Tx, input: SubmissionRecord & { entry: EntryId }) {
  const failure = (await tx.doc(LiveDoc, input.conversationId)).runFailure
  const inputs = new Set<EntryId>([input.entry])
  if (failure?.inputs.includes(input.id))
    for (const id of failure.inputs) {
      const entry = (await tx.submission(id))?.entry
      if (entry !== undefined) inputs.add(entry)
    }
  let said: string | undefined
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: input.conversationId, minEntryId: input.entry, order: 'ascending' },
      50,
      cursor,
    )
    for (const entry of page.items) {
      const message = entry.model?.[0]
      if (message?.role === 'user' && !inputs.has(entry.id)) return said
      const text = message?.role === 'assistant' ? textOf(message).trim() : ''
      if (text) said = text
    }
    cursor = page.next
  } while (cursor)
  return said
}

export async function treeConcluded(host: ExtensionHost, tx: Tx, id: ConversationId) {
  const concluded = await host.need(ConversationsApi).concludedIn(tx)
  for (let at: ConversationId | undefined = id; at !== undefined;)
    if (concluded.has(at)) return true
    else at = (await tx.conversation(at))?.owner?.conversationId
  return false
}

export function subagentReport(id: ConversationId, agent: string, text: string) {
  if (!text.startsWith('Failed: ')) return `[subagent ${id} (${agent}) answered] ${text}`
  const [reason, said] = text.slice('Failed: '.length).split('\n\nIts last message:\n')
  return `[subagent ${id} failed: ${reason}]${said === undefined ? '' : `\nIts last message:\n${said}`}`
}
