import type { ConversationId } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { TaskId } from '@earendil-works/pi-durable'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing, SubagentsApi } from '../subagents/api.ts'
import { locate, postAction, selfAddress } from '../../lib/remote.ts'
import { defineEffect, effectResult } from '../../lib/effect.ts'
import type { EffectOutcome } from '../../lib/effect.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import { Messages, MessageSent } from './api.ts'
import { append } from './log.ts'
import { actsFor, remoteLabel, senderName } from './addresses.ts'
import { delivery } from './delivery.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const UnprunedRemoteReceipts = defineDoc<{ received: Record<string, number> }>({
  kind: 'board.remote',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ received: {} }),
})
const field = (value: unknown, name: string, max: number) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`${name} must be a nonempty string of at most ${max} characters`)
  return value
}

export async function projectsSection(
  host: Pick<
    ExtensionHost,
    'projects' | 'resource' | 'ultimateRoot' | 'projectRoot' | 'userHome' | 'modelRuntime'
  >,
) {
  const lines = await Promise.all(
    (await host.projects())
      .filter((project) => !project.current && project.root)
      .map(async (project) => {
        const { definitions } = await agentDefinitions(host, project.root)
        const agents = definitions.filter((d) => d.resident && d.name !== 'ultimate')
        return `- ${project.name}${agents.length ? `: ${agents.map((a) => `@${a.name}`).join(', ')}` : ''}`
      }),
  )
  if (!lines.length) return undefined
  return `Other projects on this machine and their standing agents besides their own @ultimate. Reach one with \`message {to: 'project:<name>', text, machine?}\`; its @ultimate routes to the others. It is one-way: its answer, if any, arrives later as that project's own message. machine picks one instance when the project runs on several.\n${lines.join('\n')}`
}

const TellReceipts = defineDoc<
  Record<string, { message: number; posting: TaskId<EffectOutcome<number>> }>
>({
  kind: 'board.tell-receipts',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({}),
})

export async function tell(
  host: ExtensionHost,
  from: ConversationId,
  input: { project: string; machine?: string; text: string; reply?: boolean; wake?: boolean },
  call: { taskId: TaskId; callId: string },
  ctx: Context,
) {
  const standing = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
  if (standing?.ultimate !== (await actsFor(host, from, ctx)))
    throw new Error(
      "Only @ultimate messages another project's Ultimate; message @ultimate to relay it",
    )
  if (input.reply === true)
    throw new Error(
      'A message to another project is one-way: leave out reply: true and end your turn. It answers, if it does, with a message of its own.',
    )
  const receipt = (await host.harness().snapshot(TellReceipts, call.taskId, ctx))?.[call.callId]
  const logged = receipt ?? (await post(host, from, input, call, ctx))
  const delivered = await effectResult<number>(host.harness(), logged.posting, ctx)
  return { message: logged.message, delivered }
}

async function post(
  host: ExtensionHost,
  from: ConversationId,
  input: { project: string; machine?: string; text: string; wake?: boolean },
  call: { taskId: TaskId; callId: string },
  ctx: Context,
) {
  const target = await locate(host, input.project, input.machine)
  if ('current' in target)
    throw new Error(`${input.project} is this project; message its agents with #id or @name`)
  const self = await selfAddress(host)
  const remote = {
    project: target.name,
    machine: target.machine ?? self.machine,
    key: randomUUID(),
  }
  return host.harness().commit(async (tx) => {
    const receipts = await tx.doc(TellReceipts, call.taskId)
    if (receipts[call.callId]) return { ...receipts[call.callId] }
    const message = await append(tx, {
      from,
      to: 'remote',
      text: input.text,
      reply: false,
      state: 'sent',
      remote,
    })
    await host.emit(tx, MessageSent, {
      message: message.id,
      from,
      to: 'remote',
      reply: false,
      steer: true,
    })
    const posting = await tx.createTask(
      tellTask(),
      {
        message: message.id,
        target: { url: target.url, label: target.label },
        args: {
          key: remote.key,
          text: input.text,
          reply: false,
          from: self,
          ...(input.wake === false ? { note: true as const } : {}),
        },
      },
      { conversationId: from, ownership: { kind: 'conversation' } },
    )
    receipts[call.callId] = { message: message.id, posting }
    return { message: message.id, posting }
  }, ctx)
}

export const tellTask = () =>
  defineEffect<
    {
      message: number
      target: { url: string; label: string }
      args: {
        key: string
        text: string
        reply: false
        from: { project: string; machine: string }
        note?: true
      }
    },
    number
  >(
    'messages.tell',
    async ({ target, args }, { signal }) =>
      (await postAction(target, 'messages', 'remote', args, signal)) as number,
    async (tx, { message }, outcome) => {
      const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
        (m) => m.id === message,
      )
      if (!stored) return
      if (!outcome.ok) {
        if (stored.state !== 'sent') return
        stored.state = 'failed'
        stored.error = outcome.error
        return
      }
      stored.remote = { ...stored.remote!, id: outcome.value }
      if (stored.state === 'sent') stored.state = 'delivered'
    },
  )

export async function remoteAction(args: JsonValue, { host }: ActionContext) {
  const input = (args ?? {}) as Record<string, unknown>
  const from = (input.from ?? {}) as Record<string, unknown>
  const key = field(input.key, 'key', 100)
  const body = field(input.text, 'text', 100_000)
  const sender = {
    project: field(from.project, 'from.project', 200),
    machine: field(from.machine, 'from.machine', 200),
  }
  if (input.reply === true) {
    const self = await selfAddress(host)
    throw new Error(
      `${self.project} on ${self.machine} takes only one-way messages: update Ultimate on ${sender.machine}, or send with reply: false. Its answer, if any, comes back as its own message.`,
    )
  }
  const to = await host.need(SubagentsApi).standing('ultimate', BACKGROUND_CONTEXT)
  const toLabel = await senderName(host, to, BACKGROUND_CONTEXT)
  return host.harness().commit(async (tx) => {
    const { received } = await tx.doc(UnprunedRemoteReceipts, ROOT_CONVERSATION_ID)
    if (Object.hasOwn(received, key)) return received[key]
    const message = await append(tx, {
      from: 'remote',
      to,
      text: body,
      reply: false,
      state: 'sent',
      remote: { ...sender, key },
    })
    received[key] = message.id
    await host.emit(tx, MessageSent, {
      message: message.id,
      from: 'remote',
      to,
      reply: false,
      steer: true,
    })
    await tx.createTask(
      delivery(host),
      {
        message,
        steer: true,
        note: input.note === true,
        fromLabel: remoteLabel(sender),
        toLabel,
      },
      {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      },
    )
    return message.id
  }, BACKGROUND_CONTEXT)
}
