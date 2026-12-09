import { awaitWithContext, BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import {
  configure,
  defineDoc,
  defineExtension,
  defineSignal,
  defineTask,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId, JsonObject, Tx } from '@earendil-works/pi-durable'
import { lit } from '@earendil-works/pi-schema'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { implementAction } from '../../lib/actions.ts'
import { defineEffect } from '../../lib/effect.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { offsetEntryId } from '../../lib/ids.shared.ts'
import { batch, deadline } from '../../lib/timers.shared.ts'
import { spawn, execFile } from '../../lib/spawn.ts'
import type { ActionContext } from '../../server/actions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { UiAttribution, Writer } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Concluded, ConversationsApi, ExternalSessions } from '../conversations/api.ts'
import { MessageEntry, NoteEntry } from '../entries/api.ts'
import { ExternalMessages } from '../messages/api.ts'
import type { ExternalDeliveryOutcome } from '../messages/api.ts'
import { TailscaleApi } from '../tailscale/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { AcpApi } from './api.ts'
import type { AcpStart, AcpTurnResult } from './api.ts'
import { offered, openMcp } from './mcp.ts'
import {
  AvailableAction,
  CancelAction,
  ConfigAction,
  PermitAction,
  PromptAction,
  StartAction,
} from './refs.ts'
import type { AcpSession, PermissionAsk } from './refs.ts'
import { connectRpc, RpcError } from './rpc.ts'
import type { Json, Rpc } from './rpc.ts'
import {
  agentName,
  appendAssistant,
  apply,
  configOptions,
  record,
  Session,
  settleTurn,
  str,
  Turn,
} from './updates.ts'

type DeliveryRecord = {
  entry: EntryId
  status: 'running' | 'done' | 'interrupted' | 'error' | 'cancelled'
  answer?: EntryId
  error?: string
}
const Deliveries = defineDoc<{ items: Record<string, DeliveryRecord> }>({
  kind: 'acp.deliveries',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ items: {} }),
})

export const docs = [Session, Turn, Deliveries]

const command = () => process.env.ULTIMATE_AGY_COMMAND || 'agy'
const acpInput = 'Send Antigravity prompts from its composer or the antigravity tool.'
const offline = 'Antigravity is offline'
const interruptedRestart =
  'Ultimate restarted while Antigravity was working; check effects before retrying.'
const composerOnly =
  'Antigravity composer controls are for people. Agents use the antigravity tool.'
const setup = 'Install the Antigravity CLI and run `agy` once to log in.'

const TurnEnded = defineSignal({ name: 'acp.turn-ended', version: 1, schema: lit(true) })
const Anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'acp.anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, ctx) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        ctx,
      ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})
const ActiveTurn = defineTask<null, { phase: 'wait' }, null>({
  name: 'acp.turn',
  version: 1,
  initial: () => ({ phase: 'wait' }),
  phases: {
    wait: (task, runtime, ctx) =>
      runtime.commit(
        () =>
          task.state.wake
            ? { status: 'terminal', outcome: { status: 'completed', result: null } }
            : {
                status: 'sleeping',
                signals: [TurnEnded.key('end')],
                checkpoint: { phase: 'wait' },
              },
        ctx,
      ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})

type Live = {
  child: ChildProcess
  rpc: Rpc
  mcp: Awaited<ReturnType<typeof openMcp>>
  sessionId?: string
  loading: boolean
  updates: Record<string, unknown>[]
  mirroredTools: Set<string>
  flush: ReturnType<typeof batch>
  finished: Promise<void>
  stopping?: boolean
  permission?: { ask: PermissionAsk; answer: (outcome: Json) => void }
}

type Prompt = {
  stopped: boolean
  cancelled?: boolean
  response: string
  lastResponse?: string
  requestId?: string
}
type PromptFrom =
  | { caller: ConversationId; signal?: AbortSignal }
  | { by: UiAttribution; writer?: Writer }
  | {
      entry: { kind: string; data: JsonObject }
      requestId: string
      images?: { data: string; mimeType: string }[]
      signal?: AbortSignal
    }
type PromptResult = AcpTurnResult & { answer?: EntryId }
type ImageBlock = { type: 'image'; data: string; mimeType: string }
type PromptBlock = { type: 'text'; text: string } | ImageBlock
type NoteBlocks = { id: EntryId; blocks: PromptBlock[] }

function userModelContent(words: string, images?: { data: string; mimeType: string }[]) {
  return images?.length
    ? [
        { type: 'text' as const, text: words },
        ...images.map(({ data, mimeType }) => ({ type: 'image' as const, data, mimeType })),
      ]
    : words
}

function noteBlocks(entry: {
  kind: string
  data?: unknown
  model?: readonly { role: string; content?: unknown }[]
}): PromptBlock[] {
  if (
    entry.kind !== NoteEntry.kind &&
    !(entry.kind === MessageEntry.kind && record(entry.data).delivery === 'note')
  )
    return []
  const message = entry.model?.[0]
  if (message?.role !== 'user') return []
  if (typeof message.content === 'string')
    return message.content.trim() ? [{ type: 'text', text: message.content }] : []
  if (Array.isArray(message.content))
    return message.content.flatMap((block): PromptBlock[] => {
      const item = record(block)
      if (item.type === 'text' && typeof item.text === 'string' && item.text.trim())
        return [{ type: 'text', text: item.text }]
      if (
        item.type === 'image' &&
        typeof item.data === 'string' &&
        typeof item.mimeType === 'string'
      )
        return [{ type: 'image', data: item.data, mimeType: item.mimeType }]
      return []
    })
  return []
}

async function unreadNotes(
  tx: Tx,
  id: ConversationId,
  after: EntryId | undefined,
): Promise<NoteBlocks[]> {
  const notes: NoteBlocks[] = []
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      {
        conversationId: id,
        order: 'ascending',
        ...(after === undefined ? {} : { minEntryId: offsetEntryId(after, 1) }),
      },
      64,
      cursor,
    )
    for (const entry of page.items) {
      if (entry.conversationId !== id) continue
      const blocks = noteBlocks(entry)
      if (blocks.length) notes.push({ id: entry.id, blocks })
    }
    cursor = page.next
  } while (cursor !== undefined)
  return notes
}

function promptBlocks(
  notes: NoteBlocks[],
  words: string,
  images?: { data: string; mimeType: string }[],
): Json[] {
  const noteList = notes.flatMap((note) => note.blocks)
  const hasImages = Boolean(images?.length) || noteList.some((block) => block.type === 'image')
  if (!hasImages) {
    const texts = noteList.flatMap((block) => (block.type === 'text' ? [block.text] : []))
    return [{ type: 'text', text: texts.length ? [...texts, words].join('\n\n') : words }]
  }
  return [
    ...noteList,
    { type: 'text', text: words },
    ...(images ?? []).map(({ data, mimeType }) => ({ type: 'image', data, mimeType })),
  ]
}

function outcomeOf(item: DeliveryRecord): ExternalDeliveryOutcome {
  return {
    stopReason: item.status === 'done' ? 'end_turn' : item.status,
    ...(item.answer === undefined ? {} : { answer: item.answer }),
    ...(item.error === undefined ? {} : { error: item.error }),
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function text(args: unknown, name: string) {
  const value = record(args)[name]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Expected ${name}`)
  return value
}

export function makeClient(host: ExtensionHost) {
  const conversations = host.need(ConversationsApi)
  const workspaces = host.need(WorkspacesApi)
  const live = new Map<ConversationId, Live>()
  const prompts = new Map<ConversationId, Prompt>()
  const busy = new Map<ConversationId, Promise<void>>()
  const inFlightDeliveries = new Map<string, Promise<ExternalDeliveryOutcome>>()
  const holds = new Map<ConversationId, number>()
  let closed = true
  let shutdown = new AbortController()
  const commit = <T>(change: (tx: Tx) => Promise<T>) => host.harness().commit(change, context)
  const deliveryKey = (id: ConversationId, requestId: string) => `${id}:${requestId}`
  const recordDelivery = async (
    tx: Tx,
    id: ConversationId,
    requestId: string | undefined,
    status: DeliveryRecord['status'],
    answer?: EntryId,
    error?: string,
  ) => {
    if (!requestId) return
    const existing = (await tx.doc(Deliveries, id)).items[requestId]
    if (!existing || existing.status !== 'running') return
    existing.status = status
    if (answer !== undefined) existing.answer = answer
    if (error !== undefined) existing.error = error
  }
  const beginTurn = async (tx: Tx, id: ConversationId) => {
    delete (await tx.doc(Turn, id)).lastAnswer
    ;(await tx.doc(Session, id)).turnTask = await tx.createTask(ActiveTurn, null, {
      conversationId: id,
      ownership: { kind: 'conversation' },
      abandonOnRestart: true,
    })
  }
  const endTurn = async (tx: Tx, id: ConversationId) => {
    const session = await tx.doc(Session, id)
    const task = session.turnTask
    if (task === undefined) return
    delete session.turnTask
    await tx.signal(task, TurnEnded, 'end', true)
  }
  const edit = (id: ConversationId, change: (session: Partial<AcpSession>) => void) =>
    commit(async (tx) => change(await tx.doc(Session, id)))
  const report = (error: unknown) => host.notice(`ACP: ${String(error)}`)
  const run = (work: Promise<unknown>) =>
    inProcess('ACP work belongs to its local CLI process and is not replayed', work.catch(report))
  const endPermission = (agent: Live, outcome: Json = { outcome: 'cancelled' }) => {
    agent.permission?.answer(outcome)
    delete agent.permission
  }
  const flush = (id: ConversationId, agent: Live) => {
    agent.flush.cancel()
    const updates = agent.updates.splice(0)
    if (!updates.length) return Promise.resolve()
    return commit(async (tx) => {
      for (const update of updates) await apply(tx, id, update, host.metadata)
    })
  }
  const fail = (
    id: ConversationId,
    error: unknown,
    requestId?: string,
  ): Promise<EntryId | undefined> => {
    if (closed || holds.has(id)) return Promise.resolve(undefined)
    return commit(async (tx) => {
      await endTurn(tx, id)
      const session = await tx.doc(Session, id)
      if (session.status !== 'offline') session.status = 'error'
      delete session.permission
      session.error = errorText(error)
      await settleTurn(tx, id)
      const answer = (await appendAssistant(tx, id, [], 'error', session.error)).id
      await recordDelivery(tx, id, requestId, 'error', answer, session.error)
      return answer
    })
  }

  async function markOffline(tx: Tx, id: ConversationId, turnStarted = true) {
    await endTurn(tx, id)
    const session = await tx.doc(Session, id)
    session.status = 'offline'
    delete session.permission
    const answer = turnStarted ? await settleTurn(tx, id) : undefined
    const deliveries = await tx.doc(Deliveries, id)
    for (const item of Object.values(deliveries.items))
      if (item.status === 'running') {
        item.status = 'interrupted'
        if (answer !== undefined) item.answer = answer
        item.error = interruptedRestart
      }
  }

  function cancelAgent(agent: Live) {
    endPermission(agent)
    if (agent.sessionId) agent.rpc.notify('session/cancel', { sessionId: agent.sessionId })
  }

  async function stopAgent(agent: Live) {
    if (agent.stopping) return agent.finished
    agent.stopping = true
    cancelAgent(agent)
    agent.child.kill()
    const cancelDeadline = deadline(1500, () => agent.child.kill('SIGKILL'))
    try {
      await agent.mcp.endTurn()
      await agent.finished
    } finally {
      cancelDeadline()
    }
  }

  async function stopSession(id: ConversationId) {
    const prompt = prompts.get(id)
    if (prompt) prompt.stopped = true
    const agent = live.get(id)
    if (agent) return stopAgent(agent)
    await commit(async (tx) => {
      const session = await tx.doc(Session, id)
      if (!prompt && session.turnTask === undefined) return
      if (session.status !== 'running' && session.status !== 'connecting') return
      await endTurn(tx, id)
      const wasRunning = session.status === 'running'
      session.status = 'offline'
      delete session.permission
      if (wasRunning) {
        await settleTurn(tx, id)
        const answer = (await appendAssistant(tx, id, [], 'aborted', 'Stopped')).id
        await recordDelivery(tx, id, prompt?.requestId, 'interrupted', answer, 'Stopped')
      }
    })
    if (prompts.get(id) === prompt) prompts.delete(id)
  }

  async function stop(ids: readonly ConversationId[]): Promise<Disposable> {
    for (const id of ids) holds.set(id, (holds.get(id) ?? 0) + 1)
    const release = () => {
      for (const id of ids) {
        const count = holds.get(id)!
        if (count === 1) holds.delete(id)
        else holds.set(id, count - 1)
      }
    }
    try {
      await Promise.all(ids.map(stopSession))
      return { [Symbol.dispose]: release }
    } catch (error) {
      release()
      throw error
    }
  }
  async function included(tx: Tx, id: ConversationId, blocked: Pick<Set<ConversationId>, 'has'>) {
    if (blocked.has(id)) return true
    for (let caller = (await tx.doc(Session, id)).caller; caller !== undefined;) {
      if (blocked.has(caller)) return true
      caller = (await tx.conversation(caller))?.owner?.conversationId
    }
    return false
  }

  async function affected(
    tx: Tx,
    blocked: Set<ConversationId>,
    candidates: Iterable<ConversationId> = new Set([...live.keys(), ...prompts.keys()]),
  ) {
    const ids: ConversationId[] = []
    for (const id of candidates) if (await included(tx, id, blocked)) ids.push(id)
    return ids
  }

  host.implement(ExternalSessions, {
    async stop(ids) {
      const delegated = await commit((tx) => affected(tx, new Set(ids)))
      return stop([...new Set([...ids, ...delegated])])
    },
  })

  host.onOpen(async (opened) => {
    shutdown = new AbortController()
    opened.defer(async () => {
      closed = true
      shutdown.abort()
      ;(await stop([...new Set([...live.keys(), ...prompts.keys()])]))[Symbol.dispose]()
    })
    const ids = await commit(async (tx) => {
      const all: ConversationId[] = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanConversations({}, 256, cursor)
        all.push(...page.items.map(({ id }) => id))
        cursor = page.next
      } while (cursor !== undefined)
      return all
    })
    for (const id of ids) {
      const status = (await host.harness().snapshot(Session, id, context))?.status
      if (!status || status === 'offline') continue
      const turnStarted = (await host.harness().snapshot(Turn, id, context)) !== undefined
      await commit((tx) => markOffline(tx, id, turnStarted))
    }
    closed = false
  })

  const StopConcluded = defineEffect<{ ids: ConversationId[] }, null>(
    'acp.stop-concluded',
    async ({ ids }) => {
      const concluded = await commit(async (tx) =>
        affected(tx, await conversations.concludedIn(tx), ids),
      )
      ;(await stop(concluded))[Symbol.dispose]()
      return null
    },
    async (_tx, _input, outcome) => {
      if (!outcome.ok) report(outcome.error)
    },
  )
  host.react(
    'stop-concluded',
    [Concluded],
    async (tx, event) => {
      const ids = await affected(tx, new Set(event.data.conversations))
      if (!ids.length) return
      await tx.createTask(
        StopConcluded,
        { ids },
        {
          conversationId: ROOT_CONVERSATION_ID,
          ownership: { kind: 'conversation' },
          background: true,
        },
      )
    },
    { from: 'now' },
  )

  async function admit(tx: Tx, id: ConversationId) {
    if (closed || (await included(tx, id, holds))) throw new Error(offline)
    if (await included(tx, id, await conversations.concludedIn(tx)))
      throw new Error('This ACP conversation or its caller is concluded')
  }

  async function connect(id: ConversationId, prompt?: Prompt, signal?: AbortSignal) {
    const check = () => {
      signal?.throwIfAborted()
      if (closed || holds.has(id) || prompt?.stopped) throw new Error(offline)
    }
    check()
    const existing = live.get(id)
    if (existing?.stopping) throw new Error(offline)
    if (existing?.sessionId) return existing
    if (existing) throw new Error('Antigravity is still connecting')
    if (await workspaces.get(id, context)) {
      const kept = await workspaces.ready(id, context)
      check()
      const workspace = await workspaces.get(id, context)
      if (kept || workspace?.state !== 'ready')
        throw new Error(
          kept?.reason ?? workspace?.error ?? `The worktree is ${workspace?.state ?? 'missing'}`,
        )
    }
    const conversation = await host.harness().conversation(id, context)
    const cwd = (await conversation?.agent(context))?.cwd ?? host.projectRoot
    const { sessionId: previous, skipPermissions } = await commit(async (tx) => {
      await admit(tx, id)
      const state = await tx.doc(Session, id)
      return { sessionId: state.sessionId, skipPermissions: state.skipPermissions }
    })
    const mcp = await openMcp(
      host,
      id,
      () => flush(id, agent),
      (tx) => admit(tx, id),
      shutdown.signal,
    )
    let child
    try {
      check()
      child = spawn(
        command(),
        ['acp', ...(skipPermissions ? ['--dangerously-skip-permissions'] : [])],
        { cwd, stdio: ['pipe', 'pipe', 'ignore'] },
      )
    } catch (error) {
      await mcp.close()
      throw error
    }
    const rpc = connectRpc(child.stdout, child.stdin, {
      disconnect: () => child.kill(),
      notify(method, params) {
        const request = record(params)
        if (method !== 'session/update' || live.get(id) !== agent) return
        if (agent.sessionId && request.sessionId !== agent.sessionId) return
        const update = record(request.update)
        if (agent.loading && update.sessionUpdate !== 'config_option_update') return
        const turn = prompts.get(id)
        if (turn && update.sessionUpdate === 'agent_message_chunk') {
          const content = record(update.content)
          if (content.type === 'text') turn.response += str(content.text)
        } else if (turn && update.sessionUpdate === 'tool_call') {
          if (turn.response.trim()) turn.lastResponse = turn.response
          turn.response = ''
        }
        if (
          (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') &&
          typeof update.toolCallId === 'string'
        ) {
          if (
            str(update.name).startsWith('mcp_ultimate_') ||
            str(update.title).startsWith('Run mcp_ultimate_')
          )
            agent.mirroredTools.add(update.toolCallId)
          if (agent.mirroredTools.has(update.toolCallId)) return
        }
        agent.updates.push(update)
        agent.flush()
      },
      async request(method, params) {
        if (method !== 'session/request_permission')
          throw new RpcError(-32601, `${method} is not supported by Ultimate`)
        const request = record(params)
        if (
          agent.stopping ||
          live.get(id) !== agent ||
          !agent.sessionId ||
          request.sessionId !== agent.sessionId
        )
          throw new Error(offline)
        if (agent.permission) throw new Error('Another permission is pending')
        const tool = record(request.toolCall)
        const ask: PermissionAsk = {
          id: randomUUID(),
          title: str(tool.title, 'Antigravity asks for permission'),
          options: (Array.isArray(request.options) ? request.options : []).flatMap((raw) => {
            const option = record(raw)
            if (typeof option.optionId !== 'string' || typeof option.name !== 'string') return []
            return [{ optionId: option.optionId, name: option.name, kind: str(option.kind) }]
          }),
        }
        const outcome = new Promise<Json>((answer) => (agent.permission = { ask, answer }))
        await flush(id, agent)
        await edit(id, (session) => {
          if (agent.permission?.ask === ask) session.permission = ask
        })
        return { outcome: await outcome }
      },
    })
    const exited = new Promise<void>((resolve) => child.once('close', () => resolve()))
    const agent: Live = {
      child,
      rpc,
      mcp,
      loading: false,
      updates: [],
      mirroredTools: new Set(),
      flush: batch(120, () => run(flush(id, agent))),
      finished: exited.then(async () => {
        rpc.close(new Error(offline))
        endPermission(agent)
        try {
          await mcp.close().catch(report)
          await flush(id, agent).catch(report)
          await commit((tx) => markOffline(tx, id))
        } finally {
          live.delete(id)
        }
      }),
    }
    live.set(id, agent)
    child.on('error', (error) => rpc.close(error))
    run(agent.finished)
    const abort = () => run(stopAgent(agent))
    const setupFailure = (error: unknown): never => {
      if (signal?.aborted || agent.stopping || prompt?.stopped || prompt?.cancelled) throw error
      throw new Error(`${errorText(error)}. ${setup}`, { cause: error })
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      check()
      const init = record(
        await rpc
          .request('initialize', {
            protocolVersion: 1,
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
            clientInfo: { name: 'ultimate', title: 'Ultimate', version: '1' },
          })
          .catch(setupFailure),
      )
      let session: Record<string, unknown>
      if (previous) {
        if (record(init.agentCapabilities).loadSession !== true)
          throw new Error('Antigravity cannot reload this session')
        agent.loading = true
        session = record(
          await rpc
            .request('session/load', { sessionId: previous, cwd, mcpServers: mcp.servers })
            .catch(setupFailure),
        )
        agent.loading = false
        agent.sessionId = previous
      } else {
        session = record(
          await rpc.request('session/new', { cwd, mcpServers: mcp.servers }).catch(setupFailure),
        )
        agent.sessionId = text(session, 'sessionId')
      }
      if (agent.stopping || live.get(id) !== agent) throw new Error(offline)
      await commit(async (tx) => {
        await admit(tx, id)
        const state = await tx.doc(Session, id)
        const finishedConnecting = state.status === 'connecting'
        if (finishedConnecting) await endTurn(tx, id)
        state.sessionId = agent.sessionId
        if (Array.isArray(session.configOptions))
          state.config = configOptions(session.configOptions)
        if (finishedConnecting) state.status = 'idle'
        delete state.error
      })
      return agent
    } catch (error) {
      await stopAgent(agent)
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  async function create({
    cwd,
    caller,
    skipPermissions,
    isolated,
    title,
  }: Partial<AcpStart> & { cwd: string; isolated?: boolean }) {
    const tools = await offered(
      host.harness(),
      caller ?? ROOT_CONVERSATION_ID,
      context,
      caller !== undefined,
    )
    const id = await commit(async (tx) => {
      if (closed) throw new Error(offline)
      if (caller !== undefined && (await conversations.concludedIn(tx)).has(caller))
        throw new Error('This ACP conversation or its caller is concluded')
      const ownership =
        caller === undefined
          ? ({ kind: 'ownerless' } as const)
          : ({
              kind: 'task',
              taskId: await tx.createTask(Anchor, null, {
                conversationId: caller,
                ownership: { kind: 'conversation' },
                background: true,
              }),
            } as const)
      const { id: created } = await tx.createConversation({ ownership })
      await configure(tx, created, {
        cwd,
        tools,
        modelTools: tools,
        model: null,
        compaction: { enabled: false },
      })
      Object.assign(await tx.doc(host.metadata, created), {
        title: title?.trim() || agentName,
        label: caller === undefined ? 'acp' : 'antigravity',
        external: 'antigravity',
      })
      await conversations.setAutomaticSummaries(tx, created, false)
      Object.assign(await tx.doc(Session, created), {
        status: 'connecting',
        config: [],
        ...(caller === undefined ? {} : { caller, skipPermissions }),
      } satisfies AcpSession)
      await beginTurn(tx, created)
      if (isolated) await workspaces.create(tx, created, cwd)
      return created
    })
    host.harness().resume()
    return id
  }

  const client = {
    StopConcluded,
    async start(isolated: boolean) {
      const id = await create({ isolated, cwd: host.projectRoot })
      const connecting = Promise.withResolvers<void>()
      busy.set(id, connecting.promise)
      run(
        connect(id)
          .catch((error: unknown) => fail(id, error))
          .finally(() => {
            if (busy.get(id) === connecting.promise) busy.delete(id)
            connecting.resolve()
          }),
      )
      return { id: Number(id) }
    },
    async prompt(id: ConversationId, words: string, from: PromptFrom) {
      if (!words.trim()) throw new Error('Expected prompt text')
      const signal = 'caller' in from || 'entry' in from ? from.signal : undefined
      signal?.throwIfAborted()
      if (busy.has(id) || prompts.has(id)) throw new Error('Antigravity is still working')
      const requestId = 'entry' in from ? from.requestId : undefined
      const prompt: Prompt = { stopped: false, response: '', ...(requestId ? { requestId } : {}) }
      const turnDone = Promise.withResolvers<void>()
      prompts.set(id, prompt)
      busy.set(id, turnDone.promise)
      const forget = () => {
        if (prompts.get(id) === prompt) prompts.delete(id)
        if (busy.get(id) === turnDone.promise) busy.delete(id)
        turnDone.resolve()
      }
      let entry: EntryId
      let notes: NoteBlocks[]
      try {
        const admitted = await commit(async (tx) => {
          await admit(tx, id)
          signal?.throwIfAborted()
          if (prompt.stopped) throw new Error(offline)
          const session = await tx.doc(Session, id)
          if (!session.status) throw new Error('This is not an ACP conversation')
          if ('caller' in from && session.caller !== from.caller)
            throw new Error('This Antigravity conversation belongs to a different caller')
          if (session.status === 'running' || session.status === 'connecting')
            throw new Error('Antigravity is still working')
          if (requestId) {
            const existing = (await tx.doc(Deliveries, id)).items[requestId]
            if (existing) {
              if (existing.status === 'running') {
                existing.status = 'interrupted'
                existing.error = interruptedRestart
              }
              return { existing }
            }
          }
          await endTurn(tx, id)
          const pendingNotes = await unreadNotes(tx, id, session.deliveredNote)
          const written = await tx.appendEntry(
            id,
            'entry' in from
              ? {
                  kind: from.entry.kind,
                  data: from.entry.data,
                  input: true,
                  model: [
                    {
                      role: 'user',
                      content: userModelContent(words, from.images),
                      timestamp: Date.now(),
                    },
                  ],
                }
              : {
                  kind: 'pi.user',
                  model: [{ role: 'user', content: words, timestamp: Date.now() }],
                  data:
                    'caller' in from
                      ? { source: 'agent', conversation: from.caller }
                      : { source: from.by.source, ...from.writer },
                },
          )
          if (requestId)
            (await tx.doc(Deliveries, id)).items[requestId] = {
              entry: written.id,
              status: 'running',
            }
          await beginTurn(tx, id)
          session.status = 'running'
          delete session.error
          return { entry: written.id, notes: pendingNotes }
        })
        if ('existing' in admitted && admitted.existing) {
          forget()
          return {
            entry: admitted.existing.entry,
            existing: outcomeOf(admitted.existing),
          }
        }
        entry = admitted.entry
        notes = admitted.notes
      } catch (error) {
        forget()
        throw error
      }
      const noteWatermark = notes.at(-1)?.id
      let active: Live | undefined
      let dispatched = false
      const response = () =>
        prompt.response.trim() ? prompt.response : (prompt.lastResponse ?? '')
      const interrupted = (): PromptResult => ({
        stopReason: 'interrupted',
        response: response(),
        error: 'Antigravity was stopped; the prompt was not repeated.',
      })
      const abort = () => run(stopSession(id))
      const settle = (
        stopReason: string,
        agent?: Live,
        acknowledgedNote?: EntryId,
      ): Promise<EntryId | undefined> =>
        commit(async (tx) => {
          if (prompt.stopped) return undefined
          await endTurn(tx, id)
          const session = await tx.doc(Session, id)
          session.status = agent && live.get(id) === agent ? 'idle' : 'offline'
          delete session.permission
          if (
            acknowledgedNote !== undefined &&
            (session.deliveredNote === undefined || acknowledgedNote > session.deliveredNote)
          )
            session.deliveredNote = acknowledgedNote
          let answer = await settleTurn(tx, id)
          const failure =
            stopReason === 'end_turn'
              ? undefined
              : stopReason === 'cancelled'
                ? 'Stopped'
                : `Stopped: ${stopReason}`
          if (stopReason !== 'end_turn')
            answer = (
              await appendAssistant(
                tx,
                id,
                [],
                stopReason === 'cancelled' ? 'aborted' : 'error',
                failure,
              )
            ).id
          await recordDelivery(
            tx,
            id,
            requestId,
            stopReason === 'end_turn' ? 'done' : stopReason === 'cancelled' ? 'cancelled' : 'error',
            answer,
            failure,
          )
          return answer
        })
      const finish = async (): Promise<PromptResult> => {
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
        try {
          const agent = (active = await connect(id, prompt))
          if (agent.stopping || prompt.stopped) return interrupted()
          let result: Record<string, unknown> = {}
          if (!prompt.cancelled) {
            agent.mirroredTools.clear()
            agent.mcp.startTurn()
            const blocks = promptBlocks(notes, words, 'entry' in from ? from.images : undefined)
            dispatched = true
            result = record(
              await agent.rpc.request('session/prompt', {
                sessionId: agent.sessionId!,
                prompt: blocks,
              }),
            )
          }
          if (agent.stopping || prompt.stopped) return interrupted()
          endPermission(agent)
          await flush(id, agent)
          const stopReason = prompt.cancelled ? 'cancelled' : text(result, 'stopReason')
          const tokens = record(result.usage).totalTokens
          const answer = await settle(stopReason, agent, dispatched ? noteWatermark : undefined)
          return prompt.stopped
            ? interrupted()
            : {
                stopReason,
                response: response(),
                ...(answer === undefined ? {} : { answer }),
                ...(typeof tokens === 'number' ? { tokens } : {}),
              }
        } catch (error) {
          if (prompt.stopped || closed) return interrupted()
          if (prompt.cancelled) {
            const answer = await settle('cancelled', active, dispatched ? noteWatermark : undefined)
            return {
              stopReason: 'cancelled',
              response: response(),
              ...(answer === undefined ? {} : { answer }),
            }
          }
          if (active?.stopping) return interrupted()
          const answer = await fail(id, error, requestId)
          return {
            stopReason: 'error',
            response: response(),
            ...(answer === undefined ? {} : { answer }),
            error: errorText(error),
          }
        } finally {
          try {
            signal?.removeEventListener('abort', abort)
            await active?.mcp.endTurn().catch(report)
          } finally {
            forget()
          }
        }
      }
      const done = finish()
      run(done)
      return { entry, done }
    },
    async cancel(id: ConversationId) {
      const prompt = prompts.get(id)
      if (prompt) prompt.cancelled = true
      const agent = live.get(id)
      if (!agent) return stopSession(id)
      const request = agent.permission?.ask.id
      cancelAgent(agent)
      if (!agent.sessionId) agent.child.kill()
      await agent.mcp.endTurn()
      await edit(id, (session) => {
        if (session.permission?.id === request) delete session.permission
      })
    },
    async permit(id: ConversationId, request: string, option: string | null) {
      const agent = live.get(id)
      if (!agent?.permission || agent.permission.ask.id !== request)
        throw new Error('That permission request is no longer pending')
      if (option !== null && !agent.permission.ask.options.some((one) => one.optionId === option))
        throw new Error('Antigravity did not offer that permission option')
      endPermission(
        agent,
        option === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: option },
      )
      await edit(id, (session) => {
        if (session.permission?.id === request) delete session.permission
      })
    },
    async config(id: ConversationId, option: string, value: string) {
      const agent = live.get(id)
      if (!agent?.sessionId || agent.stopping) throw new Error(offline)
      const session = await host.harness().snapshot(Session, id, context)
      if (session?.status !== 'idle') throw new Error('Antigravity is still working')
      if (
        !session.config
          ?.find((one) => one.id === option)
          ?.options.some((one) => one.value === value)
      )
        throw new Error('Antigravity did not offer that setting')
      const result = record(
        await agent.rpc.request('session/set_config_option', {
          sessionId: agent.sessionId,
          configId: option,
          value,
        }),
      )
      await edit(id, (state) => {
        if (Array.isArray(result.configOptions)) state.config = configOptions(result.configOptions)
      })
    },
  }
  const checkExternalAccess = (
    session: Partial<AcpSession>,
    input: {
      from: ConversationId | 'user' | 'remote'
      by?: UiAttribution
      via?: boolean
      note: boolean
    },
  ) => {
    const owner = host.want(TailscaleApi)?.status().owner
    if (input.by?.login && input.by.login !== owner)
      throw new Error(
        `Antigravity runs on this machine owner's own account, so only ${owner ?? "this machine's own browser"} can use it; ${input.by.login} cannot.`,
      )
    if (input.from === 'user') {
      if (!input.via && input.by?.source !== 'person') throw new Error(composerOnly)
      return
    }
    if (input.note) return
    if (input.from === 'remote')
      throw new Error('Remote tells cannot drive Antigravity directly; ask @ultimate to relay.')
    if (session.caller !== undefined && input.from !== session.caller)
      throw new Error('This Antigravity conversation belongs to a different caller')
  }
  const suspendForShutdown = (ctx: Context) => awaitWithContext(new Promise<never>(() => {}), ctx)
  host.implement(ExternalMessages, {
    async authorize(id, input, ctx) {
      const current = await host.harness().snapshot(Session, id, ctx)
      if (!current?.status) return
      checkExternalAccess(current, input)
    },
    async deliver(id, input, ctx) {
      const current = await host.harness().snapshot(Session, id, ctx)
      if (!current?.status) return undefined
      checkExternalAccess(current, input)
      if (closed || shutdown.signal.aborted) return suspendForShutdown(ctx)
      const key = deliveryKey(id, input.requestId)
      const existingDelivery = (await host.harness().snapshot(Deliveries, id, ctx))?.items[
        input.requestId
      ]
      if (existingDelivery) {
        if (input.note) return { entry: existingDelivery.entry }
        const liveTurn = inFlightDeliveries.get(key)
        if (liveTurn) return { entry: existingDelivery.entry, done: liveTurn }
        if (existingDelivery.status === 'running') {
          const updated = await commit(async (tx) => {
            const item = (await tx.doc(Deliveries, id)).items[input.requestId]
            if (item?.status === 'running') {
              item.status = 'interrupted'
              item.error = interruptedRestart
            }
            return item
          })
          return {
            entry: existingDelivery.entry,
            outcome: outcomeOf(updated ?? existingDelivery),
          }
        }
        return { entry: existingDelivery.entry, outcome: outcomeOf(existingDelivery) }
      }
      if (input.note) {
        const entry = await commit(async (tx) => {
          const existing = (await tx.doc(Deliveries, id)).items[input.requestId]
          if (existing) return existing.entry
          await admit(tx, id)
          const written = await tx.appendEntry(id, {
            kind: input.entry.kind,
            data: input.entry.data,
            model: [
              {
                role: 'user',
                content: userModelContent(input.text, input.images),
                timestamp: Date.now(),
              },
            ],
          })
          ;(await tx.doc(Deliveries, id)).items[input.requestId] = {
            entry: written.id,
            status: 'done',
          }
          return written.id
        })
        return { entry }
      }
      for (;;) {
        ctx.abortSignal?.throwIfAborted()
        if (closed || shutdown.signal.aborted) return suspendForShutdown(ctx)
        const active = busy.get(id)
        if (!active) break
        await awaitWithContext(active, ctx)
      }
      if (closed || shutdown.signal.aborted) return suspendForShutdown(ctx)
      let started: Awaited<ReturnType<typeof client.prompt>>
      try {
        started = await client.prompt(id, input.text, {
          entry: input.entry,
          requestId: input.requestId,
          images: input.images,
          signal: ctx.abortSignal,
        })
      } catch (error) {
        if (closed || shutdown.signal.aborted) return suspendForShutdown(ctx)
        throw error
      }
      if ('existing' in started && started.existing)
        return { entry: started.entry, outcome: started.existing }
      let done!: Promise<ExternalDeliveryOutcome>
      done = started.done
        .then(({ stopReason, answer, error }) => ({
          stopReason,
          ...(answer === undefined ? {} : { answer }),
          ...(error === undefined ? {} : { error }),
        }))
        .finally(() => {
          if (inFlightDeliveries.get(key) === done) inFlightDeliveries.delete(key)
        })
      inFlightDeliveries.set(key, done)
      return { entry: started.entry, done }
    },
  })
  host.implement(AcpApi, {
    async start(options, signal) {
      signal?.throwIfAborted()
      const id = await create(options)
      const connecting = Promise.withResolvers<void>()
      busy.set(id, connecting.promise)
      try {
        await connect(id, undefined, signal)
      } catch (error) {
        await fail(id, error)
        throw error
      } finally {
        if (busy.get(id) === connecting.promise) busy.delete(id)
        connecting.resolve()
      }
      return id
    },
    async prompt(id, words, caller, signal) {
      const started = await client.prompt(id, words, { caller, signal })
      const { answer: _answer, ...result } = await started.done!
      return result
    },
  })
  return client
}

const clients = new WeakMap<ExtensionHost, ReturnType<typeof makeClient>>()
const client = (ctx: ActionContext) => {
  if (ctx.by.source !== 'person') throw new Error(composerOnly)
  const owner = ctx.host.want(TailscaleApi)?.status().owner
  if (ctx.by.login && ctx.by.login !== owner)
    throw new Error(
      `Antigravity runs on this machine owner's own account, so only ${owner ?? "this machine's own browser"} can use it; ${ctx.by.login} cannot.`,
    )
  const found = clients.get(ctx.host)
  if (!found) throw new Error('ACP is not loaded')
  return found
}
const shown = (ctx: ActionContext) => {
  if (ctx.conversationId === undefined) throw new Error('No conversation is shown')
  return ctx.conversationId
}

export const userActions = ['start', 'prompt', 'cancel', 'permit', 'config']
export const actions = {
  available: implementAction(AvailableAction, (_args, { signal }) =>
    execFile('sh', ['-c', 'command -v "$1"', 'sh', command()], { signal }).then(
      () => true,
      () => false,
    ),
  ),
  start: implementAction(StartAction, (args, ctx) =>
    client(ctx).start(record(args).isolated === true),
  ),
  prompt: implementAction(PromptAction, async (args, ctx) => {
    await client(ctx).prompt(shown(ctx), text(args, 'text'), ctx)
    return null
  }),
  cancel: implementAction(CancelAction, async (_args, ctx) => {
    await client(ctx).cancel(shown(ctx))
    return null
  }),
  permit: implementAction(PermitAction, async (args, ctx) => {
    const agent = client(ctx)
    const option = record(args).option
    if (option !== null && typeof option !== 'string') throw new Error('Expected option')
    await agent.permit(shown(ctx), text(args, 'request'), option)
    return null
  }),
  config: implementAction(ConfigAction, async (args, ctx) => {
    await client(ctx).config(shown(ctx), text(args, 'option'), text(args, 'value'))
    return null
  }),
}

export default function acp(host: ExtensionHost) {
  const local = makeClient(host)
  clients.set(host, local)
  return defineExtension({
    name: 'acp',
    tasks: [local.StopConcluded, Anchor, ActiveTurn],
    hooks: [
      hook(GenerationTask, {
        refuseInput: async (_input, { tx, conversationId }) =>
          (await tx.doc(Session, conversationId)).status ? acpInput : undefined,
      }),
    ],
  })
}
