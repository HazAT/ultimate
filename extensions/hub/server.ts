import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { applyImmutable } from '@earendil-works/chord/delta'
import type { Op } from '@earendil-works/chord/delta'
import type { JsonValue } from '@earendil-works/chord/json'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ActionContext, ExtensionAction } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { openQuestion } from '../../lib/message-state.shared.ts'
import { projectHome } from '../../lib/project-paths.ts'
import { postAction } from '../../lib/remote.ts'
import { deadline, every, retryAfter } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { HEARTBEAT_MS, SOURCE_HEADER } from '../../shared/protocol.ts'
import type {
  ConversationSummary,
  HistoryResponse,
  ServerEvents,
  SubscriptionsAnswer,
} from '../../shared/protocol.ts'
import { BackgroundGroups, PendingWork } from '../coding-tools/api.ts'
import type { BackgroundGroupsDoc, PendingWorkDoc } from '../coding-tools/refs.ts'
import { Overview } from '../conversations/api.ts'
import type { OverviewDoc } from '../conversations/refs.ts'
import type { WorkspacesDoc } from '../workspaces/refs.ts'
import { answerLead, askedLine, clip, firstLine, SHELF_LIFE, unreadAnswers } from './answers.ts'
import { PushApi } from '../push/api.ts'
import type { Push } from '../push/api.ts'
import type { RunningProject } from '../projects/refs.ts'
import {
  AnswerAction,
  AskAction,
  DismissAction,
  DoneAction,
  SourcesAction,
  SeenAction,
  UrgentAction,
} from './refs.ts'
import type { Item, Message, Source, UnreadAnswer } from './refs.ts'

const WORKSPACES_KIND = 'ultimate.workspaces'
const DISCOVERY_MS = 10_000
const SILENCE_MS = 2 * HEARTBEAT_MS
const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 60_000
const PUSHED_KEPT = 500
const PERSON_ONLY =
  "Only the user acts on another project's items from the hub; message that project's @ultimate instead"

const HubState = defineDoc<{ urgent: string[]; pushed: string[] }>({
  kind: 'hub.state',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ urgent: [], pushed: [] }),
})
export const docs = [HubState]

type Live = {
  key: string
  current?: true
  label: string
  url: string
  machine?: string
  tailnetPort?: number
  listed: boolean
  offline?: { since: number }
  board?: { messages: Message[] }
  todos?: { items: Item[] }
  conversations: ConversationSummary[]
  ui?: ServerEvents['ui']['value']
  tasks?: ServerEvents['tasks']
  overview?: typeof OverviewDoc.value
  workspaces?: typeof WorkspacesDoc.value
  background?: typeof BackgroundGroupsDoc.value
  pending?: typeof PendingWorkDoc.value
  texts: Map<number, Promise<string | undefined>>
  unreadable: Set<number>
  stream?: AbortController
  retry?: Cancel
  delay: number
}

type Entry = { key: string; urgent: boolean; conversation?: number; text: string }

const openMessages = (live: Live) => (live.board?.messages ?? []).filter(openQuestion)
const openItems = (live: Live) =>
  (live.todos?.items ?? []).filter((item) => item.owner === 'user' && item.done === undefined)
const isUrgent = (message: Message) => (message as { urgent?: true }).urgent === true

function entries(live: Live, always: boolean): Entry[] {
  return [
    ...openMessages(live).map((message) => ({
      key: `${live.key}/message:${message.id}`,
      urgent: always || isUrgent(message),
      ...(typeof message.from === 'number' && { conversation: message.from }),
      text: message.text,
    })),
    ...openItems(live).map((item) => ({
      key: `${live.key}/${item.kind}:${item.id}`,
      urgent: always,
      ...(item.conversation !== undefined && { conversation: item.conversation }),
      text: item.text,
    })),
  ]
}

const loadedFor = (live: Live, key: string) => {
  if (!key.startsWith(`${live.key}/`)) return false
  return key.slice(live.key.length + 1).startsWith('message:') ? !!live.board : !!live.todos
}

function titleOf(live: Live, conversation: number) {
  const summary = live.conversations.find((each) => each.id === conversation)
  return summary?.title ?? summary?.label
}

type DocChange = { kind: string; value?: unknown; ops?: Op[] }

const next = <T>(current: T | undefined, change: DocChange): T | undefined =>
  change.ops ? current && applyImmutable(current, change.ops) : (change.value as T)

async function follow(live: Live, stream: AbortController, changed: () => void) {
  const origin = new URL(live.url).origin
  let silence: Cancel = () => {}
  const heard = () => {
    silence()
    silence = deadline(SILENCE_MS, () =>
      stream.abort(new Error(`${live.label} was silent for ${SILENCE_MS / 1000} s`)),
    )
  }
  heard()
  try {
    const response = await fetch(`${live.url}/api/events`, {
      headers: { Origin: origin },
      signal: stream.signal,
    })
    if (!response.ok || !response.body)
      throw new Error(`${live.label} answered ${response.status} to its event stream`)
    const decoder = new TextDecoder()
    let wire = ''
    for await (const chunk of response.body) {
      heard()
      wire += decoder.decode(chunk, { stream: true })
      let end: number
      while ((end = wire.indexOf('\n\n')) !== -1) {
        const block = wire.slice(0, end)
        wire = wire.slice(end + 2)
        const name = /^event: (.+)$/m.exec(block)?.[1]
        const data = [...block.matchAll(/^data: (.*)$/gm)].at(-1)?.[1]
        if (name && data !== undefined) await received(name, JSON.parse(data) as unknown)
      }
    }
    throw new Error(`${live.label} closed its event stream`)
  } finally {
    silence()
    stream.abort()
  }

  async function received(name: string, data: unknown) {
    switch (name) {
      case 'stream':
        return subscribe((data as { id: string }).id)
      case 'conversations':
        live.conversations = data as ConversationSummary[]
        return
      case 'conversationsOps':
        live.conversations = applyImmutable(live.conversations, data as Op[])
        return
      case 'ui':
        live.ui = (data as ServerEvents['ui']).value
        return
      case 'uiOps':
        if (live.ui) live.ui = applyImmutable(live.ui, (data as ServerEvents['uiOps']).ops)
        return
      case 'tasks':
        live.tasks = data as ServerEvents['tasks']
        return
      case 'tasksOps':
        if (live.tasks) live.tasks = applyImmutable(live.tasks, data as ServerEvents['tasksOps'])
        return
      case 'doc':
      case 'docOps': {
        const change = data as DocChange
        switch (change.kind) {
          case Overview.definition.kind:
            live.overview = next(live.overview, change)
            break
          case WORKSPACES_KIND:
            live.workspaces = next(live.workspaces, change)
            break
          case BackgroundGroups.definition.kind:
            live.background = next(live.background, change)
            break
          case PendingWork.definition.kind:
            live.pending = next(live.pending, change)
            break
          case 'board':
            live.board = next(live.board, change)
            changed()
            break
          case 'todos':
            live.todos = next(live.todos, change)
            changed()
            break
        }
      }
    }
  }

  async function subscribe(id: string) {
    const response = await fetch(`${live.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscribe: [
          {
            sub: 1,
            conversation: ROOT_CONVERSATION_ID,
            docs: [
              ...(live.current ? [] : ['board', 'todos']),
              Overview.definition.kind,
              WORKSPACES_KIND,
              BackgroundGroups.definition.kind,
              PendingWork.definition.kind,
            ],
            view: false,
          },
        ],
      }),
      signal: stream.signal,
    })
    const answer = (await response.json()) as SubscriptionsAnswer
    if (!response.ok || Object.keys(answer.refused).length)
      throw new Error(`${live.label} refused the hub's subscription (${response.status})`)
    live.offline = undefined
    live.delay = FIRST_RETRY_MS
  }
}

function createHub(host: ExtensionHost, signal: AbortSignal) {
  const sources = new Map<string, Live>()
  let local: Live | undefined
  let order: string[] = []
  let closed = false
  let discovering: Promise<void> | undefined
  let evaluating: Promise<void> | undefined
  let again = false

  const state = async () =>
    (await host.harness().snapshot(HubState, ROOT_CONVERSATION_ID, context)) ?? {
      urgent: [],
      pushed: [],
    }

  function connect(live: Live) {
    live.retry?.()
    live.retry = undefined
    live.stream?.abort()
    const stream = new AbortController()
    live.stream = stream
    inProcess(
      "a hub stream is this process's live view; a reconnect, or the hub's next open, reads the full lists again",
      follow(live, stream, changed).catch(() => {
        if (closed || live.stream !== stream) return
        live.offline ??= { since: Date.now() }
        live.retry = retryAfter(live.delay, () => connect(live))
        live.delay = Math.min(live.delay * 2, LAST_RETRY_MS)
      }),
    )
  }

  async function list() {
    const listed = (await host.invoke(
      'projects',
      'list',
      null,
      AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_MS)]),
    )) as RunningProject[]
    const seen: string[] = []
    for (const project of listed) {
      if (closed) continue
      const key = project.machine ? `${project.name}@${project.machine}` : project.name
      if (!project.current) {
        if (seen.includes(key)) continue
        seen.push(key)
      }
      const where = {
        label: project.machine ? `${project.name} on ${project.machine}` : project.name,
        url: project.url,
        machine: project.machine,
        tailnetPort: project.tailnetPort,
      }
      const known = project.current ? local : sources.get(key)
      if (!known) {
        const live: Live = {
          key,
          ...where,
          ...(project.current && { current: true }),
          listed: true,
          conversations: [],
          texts: new Map(),
          unreadable: new Set(),
          delay: FIRST_RETRY_MS,
        }
        if (project.current) local = live
        else sources.set(key, live)
        connect(live)
        continue
      }
      const reconnect = known.url !== where.url || (!known.listed && known.offline)
      Object.assign(known, where, { listed: true })
      if (reconnect) connect(known)
    }
    for (const live of sources.values()) live.listed = seen.includes(live.key)
    order = [...seen, ...order.filter((key) => !seen.includes(key))]
  }

  function discover() {
    if (discovering || closed) return
    discovering = list()
      .catch((error: unknown) => {
        if (!closed) host.notice(`Hub could not list the running projects: ${String(error)}`)
      })
      .finally(() => {
        discovering = undefined
      })
    inProcess('discovery runs again in 10 s and at the next open', discovering)
  }

  async function evaluate() {
    const push = host.want(PushApi)
    if (!push || closed) return
    const { urgent, pushed } = await state()
    const fresh: Push[] = []
    const gone: string[] = []
    for (const live of sources.values()) {
      const open = entries(live, urgent.includes(live.key))
      fresh.push(
        ...open
          .filter((entry) => entry.urgent && !pushed.includes(entry.key))
          .map((entry) => notification(live, entry)),
      )
      const openKeys = new Set(open.map((entry) => entry.key))
      gone.push(...pushed.filter((key) => loadedFor(live, key) && !openKeys.has(key)))
    }
    if (!fresh.length && !gone.length) return
    for (const each of fresh) await push.notify(each)
    for (const tag of gone) await push.close(tag)
    await host.harness().commit(async (tx) => {
      const doc = await tx.doc(HubState, ROOT_CONVERSATION_ID)
      doc.pushed = [
        ...doc.pushed.filter((key) => !gone.includes(key)),
        ...fresh.map((each) => each.tag),
      ].slice(-PUSHED_KEPT)
    }, context)
  }

  function changed() {
    if (evaluating) {
      again = true
      return
    }
    evaluating = (async () => {
      do {
        again = false
        await evaluate()
      } while (again)
    })()
      .catch((error: unknown) => host.notice(`Hub could not push: ${String(error)}`))
      .finally(() => {
        evaluating = undefined
      })
    inProcess('pushes follow the live lists, which the next change or open reads again', evaluating)
  }

  function source(key: unknown) {
    if (typeof key !== 'string') throw new Error('Pass source, a key from hub/sources')
    const live = sources.get(key)
    if (!live) throw new Error(`Unknown source ${key}; read hub/sources for the keys`)
    return live
  }

  function requireOnline(live: Live) {
    if (live.offline)
      throw new Error(
        `${live.label} is offline since ${new Date(live.offline.since).toISOString()}; its items are read-only until it reconnects`,
      )
    return live
  }

  function textFor(live: Live, conversation: number, entry: number) {
    const cached = live.texts.get(entry)
    if (cached || live.offline) return cached
    const read = fetchText(live, conversation, entry, signal).catch((error: unknown) => {
      live.texts.delete(entry)
      if (!closed && !live.unreadable.has(entry)) {
        live.unreadable.add(entry)
        host.notice(
          `Hub could not read ${live.label}'s answer history (it retries at the next read): ${String(error)}`,
        )
      }
      return undefined
    })
    live.texts.set(entry, read)
    return read
  }

  const all = () => [...(local ? [local] : []), ...sources.values()]

  return {
    discover,
    changed,
    source,
    online: (key: unknown) => requireOnline(source(key)),
    answerOwner(key: unknown) {
      const live = key === undefined ? local : source(key)
      if (!live) throw new Error('This project has not been discovered yet; try Got it again')
      return requireOnline(live)
    },
    async answers(): Promise<UnreadAnswer[]> {
      const now = Date.now()
      const candidates = all().flatMap((live) =>
        unreadAnswers(
          live.conversations,
          {
            overview: live.overview?.conversations,
            queue: live.workspaces?.queue,
            started: live.background?.started,
            pending: live.pending?.pending,
            live: live.tasks?.tasks ?? {},
            seen: live.ui?.['ext.conversations.seen'] as Record<number, number> | undefined,
            seenSince: live.ui?.['ext.conversations.seenSince'] as number | null | undefined,
            concluded: live.ui?.['ext.conversations.concluded'] as number[] | undefined,
          },
          now,
        ).map(async ({ questionId, answerId, activity, ...answer }) => {
          const [question, reply] = await Promise.all([
            textFor(live, answer.conversation, questionId),
            activity ? undefined : textFor(live, answer.conversation, answerId),
          ])
          const summary = activity || (reply && answerLead(reply))
          if (!summary) return []
          const asked = question && askedLine(question)
          return [
            {
              ...answer,
              ...(!live.current && { source: live.key }),
              label: live.label,
              summary,
              ...(asked && { asked }),
            },
          ]
        }),
      )
      return (await Promise.all(candidates)).flat()
    },
    async sources(): Promise<Source[]> {
      const { urgent } = await state()
      const recent = Date.now() - SHELF_LIFE
      return order.flatMap((key) => {
        const live = sources.get(key)
        if (!live) return []
        const messages = (live.board?.messages ?? []).filter(
          (message) =>
            openQuestion(message) ||
            (message.to === 'user' && message.state === 'dismissed' && message.at >= recent),
        )
        const items = (live.todos?.items ?? []).filter(
          (item) =>
            item.owner === 'user' &&
            (item.done === undefined || (item.kind !== 'todo' && item.done >= recent)),
        )
        const titles: Record<number, string> = {}
        for (const id of [
          ...messages.map((message) => message.from),
          ...items.map((item) => item.conversation),
        ])
          if (typeof id === 'number') {
            const title = titleOf(live, id)
            if (title) titles[id] = title
          }
        return [
          {
            key,
            label: live.label,
            ...(live.machine && { machine: live.machine }),
            url: live.url,
            ...(live.tailnetPort && { tailnetPort: live.tailnetPort }),
            ...(live.offline && { offline: live.offline }),
            urgent: urgent.includes(key),
            messages,
            items,
            titles,
          },
        ]
      })
    },
    async close() {
      closed = true
      for (const live of all()) {
        live.retry?.()
        live.stream?.abort()
      }
      await discovering
      await evaluating
    },
  }
}

async function fetchText(live: Live, conversation: number, id: number, signal: AbortSignal) {
  const response = await fetch(
    `${live.url}/api/conversations/${conversation}/history?before=${id + 1}`,
    {
      headers: { Origin: new URL(live.url).origin },
      signal: AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_MS)]),
    },
  )
  if (!response.ok) throw new Error(`Entry ${id} returned HTTP ${response.status}`)
  const page = (await response.json()) as HistoryResponse
  const entry = page.entries.find((each) => each.id === id)
  if (!entry) throw new Error(`Entry ${id} was missing from #${conversation}'s history`)
  const { data } = entry
  if (data && typeof data === 'object' && 'text' in data && typeof data.text === 'string')
    return data.text
  return entry.model
    ?.flatMap((message) => {
      if (message.role !== 'assistant' && message.role !== 'user') return []
      if (typeof message.content === 'string') return [message.content]
      return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
    })
    .join('\n')
}

function notification(live: Live, entry: Entry): Push {
  const asker =
    entry.conversation === undefined
      ? undefined
      : (titleOf(live, entry.conversation) ?? `#${entry.conversation}`)
  return {
    title: asker ? `${live.label}: ${asker}` : live.label,
    body: clip(firstLine(entry.text)),
    tag: entry.key,
    path: `/?inbox=${encodeURIComponent(entry.key)}`,
    urgency: 'high',
  }
}

type Hub = ReturnType<typeof createHub>
const hubs = new WeakMap<ExtensionHost, Hub>()

function fields(args: unknown) {
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new Error('Pass the arguments as an object')
  return args as Record<string, unknown>
}

const integer = (value: unknown, name: string) => {
  if (!Number.isSafeInteger(value)) throw new Error(`${name} must be an integer`)
  return value as number
}

const optionalText = (value: unknown, name: string) => {
  if (value !== undefined && typeof value !== 'string') throw new Error(`${name} must be a string`)
  return value
}

function forPerson(ctx: ActionContext) {
  if (ctx.by.source !== 'person') throw new Error(PERSON_ONLY)
  const hub = hubs.get(ctx.host)
  if (!hub) throw new Error("The hub runs only in this project's own home, not in a preview")
  return hub
}

const call = (
  live: Live,
  extension: string,
  action: string,
  args: JsonValue,
  signal: AbortSignal,
) => postAction(live, extension, action, args, signal, { source: 'person' })

export const actions: Record<string, ExtensionAction> = {
  sources: implementAction(SourcesAction, async (_args, { host }) => {
    const hub = hubs.get(host)
    if (!hub) return { sources: [], answers: [] }
    const [sources, answers] = await Promise.all([hub.sources(), hub.answers()])
    return { sources, answers }
  }),
  seen: implementAction(SeenAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, conversation, at } = fields(args)
    await call(
      hub.answerOwner(source),
      'conversations',
      'seen',
      {
        id: integer(conversation, 'conversation'),
        at: integer(at, 'at'),
      },
      ctx.signal,
    )
    return null
  }),
  answer: implementAction(AnswerAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, messageId, answers, note, text } = fields(args)
    if (answers !== undefined && !Array.isArray(answers))
      throw new Error('answers must be an array of { question, answer }')
    optionalText(note, 'note')
    optionalText(text, 'text')
    const forwarded = {
      messageId: integer(messageId, 'messageId'),
      ...(answers !== undefined && { answers: answers as JsonValue[] }),
      ...(note !== undefined && { note: note as string }),
      ...(text !== undefined && { text: text as string }),
    }
    return (await call(hub.online(source), 'messages', 'answer', forwarded, ctx.signal)) as {
      id: number
    }
  }),
  dismiss: implementAction(DismissAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, messageId } = fields(args)
    const forwarded = { messageId: integer(messageId, 'messageId') }
    return (await call(hub.online(source), 'messages', 'dismiss', forwarded, ctx.signal)) as {
      id: number
    }
  }),
  done: implementAction(DoneAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, id } = fields(args)
    const forwarded = { id: integer(id, 'id') }
    return (await call(hub.online(source), 'inbox', 'done', forwarded, ctx.signal)) as Item
  }),
  ask: implementAction(AskAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, text } = fields(args)
    if (typeof text !== 'string' || !text.trim()) throw new Error('text must be the prompt to send')
    const live = hub.online(source)
    const conversation = integer(
      await call(live, 'subagents', 'standing', { name: 'ultimate' }, ctx.signal),
      `${live.label}'s @ultimate conversation`,
    )
    const response = await fetch(`${live.url}/api/conversations/${conversation}/submit`, {
      method: 'POST',
      headers: {
        Origin: new URL(live.url).origin,
        'Content-Type': 'application/json',
        [SOURCE_HEADER]: 'person',
      },
      body: JSON.stringify({ text, whenBusy: 'followUp' }),
      signal: ctx.signal,
    })
    if (!response.ok)
      throw new Error(
        `${live.label} refused the prompt (${response.status}): ${await response.text()}`,
      )
    return { conversation }
  }),
  urgent: implementAction(UrgentAction, async (args, ctx) => {
    const hub = forPerson(ctx)
    const { source, urgent } = fields(args)
    if (typeof urgent !== 'boolean') throw new Error('urgent must be true or false')
    const { key } = hub.source(source)
    await ctx.host.harness().commit(async (tx) => {
      const doc = await tx.doc(HubState, ROOT_CONVERSATION_ID)
      const previous = doc.urgent.includes(key)
      doc.urgent = urgent
        ? [...new Set([...doc.urgent, key])]
        : doc.urgent.filter((each) => each !== key)
      await ctx.uiChanged(tx, { key: `hub.urgent.${key}`, value: urgent, previous })
    }, context)
    hub.changed()
    return { urgent }
  }),
}

export default function hubExtension(host: ExtensionHost) {
  if (host.home !== projectHome(host.projectRoot, host.userHome))
    return defineExtension({ name: 'hub' })
  host.onOpen(async (opened) => {
    const stop = new AbortController()
    const live = createHub(host, stop.signal)
    hubs.set(host, live)
    opened.defer(async () => {
      hubs.delete(host)
      stop.abort()
      await live.close()
    })
    live.discover()
    opened.defer(every(DISCOVERY_MS, live.discover))
  })
  return defineExtension({ name: 'hub' })
}
