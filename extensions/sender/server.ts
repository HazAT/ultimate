import type { Context } from '@earendil-works/chord/context'
import type { Message } from '@earendil-works/pi-ai'
import { defineDoc, defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import type { ContextView, ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import type { Writer } from '../../shared/events.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SenderApi } from './api.ts'
import type { NameOf } from './api.ts'

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

export const Names = defineDoc<{ entries: Record<string, string> }>({
  kind: 'sender.names',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({ entries: {} }),
})
export const docs = [Names]

export function writerOf(entry: EntryRecord): Writer | undefined {
  const data = entry.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const { device, login, zone } = data
  if (typeof device !== 'string' || !device) return undefined
  return {
    device,
    ...(typeof login === 'string' && login ? { login } : {}),
    ...(typeof zone === 'string' && zone ? { zone } : {}),
  }
}

export function timeIn(at: number, zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  )
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year} ${parts.hour}:${parts.minute} ${zone}`
}

export function senderLine(writer: Writer, at: number, name?: string) {
  const who = !writer.login
    ? "this machine's browser"
    : name
      ? `${name} <${writer.login}>`
      : writer.login
  return `[Sender: ${who} · ${writer.device} · ${timeIn(at, writer.zone ?? LOCAL_ZONE)}]`
}

const textOf = (message: Message) =>
  typeof message.content === 'string'
    ? message.content
    : message.content
        .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
        .join('\n')

const same = (a: Message, b: Message) =>
  a === b || (a.role === b.role && a.timestamp === b.timestamp && textOf(a) === textOf(b))

export function attribute(
  messages: readonly Message[],
  view: Pick<ContextView, 'entries' | 'contributions'>,
  names: Readonly<Record<string, string>>,
) {
  const sent: { message: Message; writer?: Writer; name?: string }[] = []
  view.entries.forEach((entry, index) => {
    const writer = writerOf(entry)
    for (const message of view.contributions[index])
      if (message.role === 'user') sent.push({ message, writer, name: names[entry.id] })
  })
  if (!sent.some((candidate) => candidate.writer)) return undefined
  let next = 0
  let changed = false
  const out: Message[] = []
  for (const message of messages) {
    let at = next
    while (message.role === 'user' && at < sent.length && !same(sent[at].message, message)) at++
    const found = message.role === 'user' && at < sent.length ? sent[at] : undefined
    if (found) next = at + 1
    if (message.role !== 'user' || !found?.writer) {
      out.push(message)
      continue
    }
    const line = senderLine(found.writer, message.timestamp, found.name)
    changed = true
    out.push({
      ...message,
      content:
        typeof message.content === 'string'
          ? `${line}\n\n${message.content}`
          : [{ type: 'text' as const, text: line }, ...message.content],
    })
  }
  return changed ? out : undefined
}

export default function sender(host: ExtensionHost) {
  const sources = host.resource('sender.sources', (): NameOf[] => [])
  async function nameOf(login: string) {
    for (const source of sources.toReversed()) {
      try {
        const name = await source(login)
        if (name) return name
      } catch (error) {
        host.notice(`A sender name source failed for ${login}: ${String(error)}`)
      }
    }
    return undefined
  }
  async function attributed(id: ConversationId, messages: readonly Message[], ctx: Context) {
    const conversation = await host.harness().conversation(id, ctx)
    const view = await conversation?.context(ctx)
    if (!view) return messages
    const named = (await host.harness().snapshot(Names, id, ctx))?.entries ?? {}
    const unnamed = view.entries.flatMap((entry) => {
      const login = writerOf(entry)?.login
      return login && !Object.hasOwn(named, entry.id) ? [{ id: entry.id, login }] : []
    })
    let names = named
    if (unnamed.length) {
      const found: Record<string, string> = {}
      for (const { id: entry, login } of unnamed) found[entry] = (await nameOf(login)) ?? ''
      names = await host.harness().commit(async (tx) => {
        const doc = await tx.doc(Names, id)
        for (const [entry, name] of Object.entries(found)) doc.entries[entry] ??= name
        return { ...doc.entries }
      }, ctx)
    }
    return attribute(messages, view, names) ?? messages
  }
  host.implement(SenderApi, {
    attribute: attributed,
    names(source) {
      sources.push(source)
      return () => {
        const index = sources.indexOf(source)
        if (index !== -1) sources.splice(index, 1)
      }
    },
  })
  return defineExtension({
    name: 'sender',
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (request, api, ctx) => {
          const messages = await attributed(api.conversationId, request.messages, ctx)
          return messages === request.messages ? undefined : { messages }
        },
      }),
    ],
  })
}
