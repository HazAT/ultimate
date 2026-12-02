import type { Message } from '@earendil-works/pi-ai'
import { defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import type { ContextView, EntryRecord } from '@earendil-works/pi-durable'
import type { Writer } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SenderApi } from './api.ts'
import type { NameOf } from './api.ts'

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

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

export async function attribute(
  messages: readonly Message[],
  view: Pick<ContextView, 'entries' | 'contributions'>,
  nameOf: (login: string) => Promise<string | undefined>,
) {
  const sent: { message: Message; writer?: Writer }[] = []
  view.entries.forEach((entry, index) => {
    const writer = writerOf(entry)
    for (const message of view.contributions[index])
      if (message.role === 'user') sent.push({ message, writer })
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
    const { writer } = found
    const line = senderLine(writer, message.timestamp, writer.login && (await nameOf(writer.login)))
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
  const names = new Map<string, string>()
  async function lookUp(login: string) {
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
  const nameOf = async (login: string) => {
    const known = names.get(login)
    if (known) return known
    const name = await lookUp(login)
    if (name) names.set(login, name)
    return name
  }
  host.implement(SenderApi, {
    names(source) {
      sources.push(source)
      names.clear()
      return () => {
        const index = sources.indexOf(source)
        if (index === -1) return
        sources.splice(index, 1)
        names.clear()
      }
    },
  })
  return defineExtension({
    name: 'sender',
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (request, api, ctx) => {
          const conversation = await host.harness().conversation(api.conversationId, ctx)
          const view = await conversation?.context(ctx)
          if (!view) return undefined
          const messages = await attribute(request.messages, view, nameOf)
          return messages ? { messages } : undefined
        },
      }),
    ],
  })
}
