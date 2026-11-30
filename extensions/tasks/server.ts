import { parseConversationId, parseTaskId } from '../../lib/ids.shared.ts'
import type { EntryId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { AssistantEntry } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { AutomationsApi } from '../automations/api.ts'
import type { Message } from '../messages/api.ts'
import { DescribeAction, RecentAction, StartedAction } from './refs.ts'
import type { RecentCall, TaskFacts } from './refs.ts'

type Input = Record<string, unknown> | null | undefined
const multilineGist = (text: string) => {
  const words = text.replace(/\s+/g, ' ').trim()
  return words.length > 100 ? `${words.slice(0, 99)}…` : words
}

const conversationOf = (input: Input) => {
  for (const key of ['conversationId', 'conversation', 'target', 'id', 'to'])
    if (typeof input?.[key] === 'number') return parseConversationId(input[key])
  return undefined
}

async function facts(host: ExtensionHost, tx: Tx, kind: string, input: Input): Promise<TaskFacts> {
  switch (kind) {
    case 'board.delivery': {
      const m = input?.message as Message
      return {
        message: {
          id: m.id,
          from: m.from,
          to: m.to,
          reply: m.reply,
          note: input?.note === true,
          gist: multilineGist(m.text),
        },
      }
    }
    case 'pi.tool': {
      const call = input?.call as { name?: string } | undefined
      if (call?.name) return { tool: call.name }
      const entry = await tx.entry(AssistantEntry, input?.assistant as EntryId)
      const message = entry?.model?.[0]
      const part =
        message?.role === 'assistant'
          ? message.content.find((item) => item.type === 'toolCall' && item.id === input?.callId)
          : undefined
      return part?.type === 'toolCall' ? { tool: part.name } : {}
    }
    case 'ultimate.automation-scheduler': {
      const a = await host.need(AutomationsApi).read(tx, input?.id as string)
      return a ? { automation: a.name } : {}
    }
    case 'ultimate.automation-run':
      return { automation: (input!.automation as { name: string }).name }
    case 'ultimate.automation-delivery':
      return { automation: (input!.sub as { name: string }).name }
    case 'workspaces.lander':
      return { source: input?.source as string }
    default: {
      const conversation = conversationOf(input)
      return conversation === undefined ? {} : { conversation }
    }
  }
}

export default { name: 'tasks' }

export const pollActions = ['recent']

const RECENT_CALLS = 20
const SCANNED_CALLS = 500

export const actions = {
  recent: implementAction(RecentAction, (_args, { host }) => {
    const recent: RecentCall[] = []
    const folded = new Map<string, RecentCall>()
    for (const call of host.trace.page({ limit: SCANNED_CALLS }).rows) {
      if (call.parent !== undefined || call.callee === 'tasks') continue
      const newer = call.ok ? folded.get(call.name) : undefined
      if (newer) {
        newer.times = (newer.times ?? 1) + 1
        continue
      }
      if (recent.length === RECENT_CALLS) continue
      const row: RecentCall = {
        id: call.id,
        at: call.at,
        ms: call.ms,
        kind: call.kind,
        name: call.name,
        ok: call.ok,
        ...(call.error === undefined ? {} : { error: call.error }),
        ...(call.conversation === undefined ? {} : { conversation: call.conversation }),
      }
      recent.push(row)
      if (call.ok) folded.set(call.name, row)
    }
    return recent
  }),
  started: implementAction(StartedAction, async (args, { host }) => {
    const ids = (args as { ids?: unknown } | null)?.ids
    if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id)))
      throw new Error('Expected task ids')
    return host.harness().commit(async (tx) => {
      const started: Record<string, number> = {}
      for (const id of ids as number[]) {
        const startedEpochMs = (await tx.task(parseTaskId(id)))?.startedAt
        if (startedEpochMs !== undefined) started[id] = startedEpochMs
      }
      return started
    }, context)
  }),
  describe: implementAction(DescribeAction, async (args, { host }) => {
    const ids = (args as { ids?: unknown } | null)?.ids
    if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id)))
      throw new Error('Expected task ids')
    return host.harness().commit(async (tx) => {
      const described: Record<string, TaskFacts> = {}
      for (const id of ids as number[]) {
        const task = await tx.task(parseTaskId(id))
        if (task) described[id] = await facts(host, tx, task.kind, task.input as Input)
      }
      return described
    }, context)
  }),
}
