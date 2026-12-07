import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  configure,
  defineExtension,
  defineSignal,
  defineTask,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, Tx } from '@earendil-works/pi-durable'
import { lit } from '@earendil-works/pi-schema'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { implementAction } from '../../lib/actions.ts'
import { defineEffect } from '../../lib/effect.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { batch, deadline } from '../../lib/timers.shared.ts'
import { spawn, execFile } from '../../lib/spawn.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { UiAttribution, Writer } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Concluded, ConversationsApi, ExternalSessions } from '../conversations/api.ts'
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

export const docs = [Session, Turn]

const command = () => process.env.ULTIMATE_AGY_COMMAND || 'agy'
const acpInput = 'Send Antigravity prompts from its composer or the antigravity tool.'
const offline = 'Antigravity is offline'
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

type Prompt = { stopped: boolean; cancelled?: boolean; response: string; lastResponse?: string }
type PromptFrom =
  | { caller: ConversationId; signal?: AbortSignal }
  | { by: UiAttribution; writer?: Writer }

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
  const holds = new Map<ConversationId, number>()
  let closed = true
  let shutdown = new AbortController()
  const commit = <T>(change: (tx: Tx) => Promise<T>) => host.harness().commit(change, context)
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
    abort: async (_task, runtime, ctx) => {
      await client.cancel(runtime.conversationId)
      await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx)
    },
  })
  const beginTurn = async (tx: Tx, id: ConversationId) => {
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
  const fail = (id: ConversationId, error: unknown) => {
    if (closed || holds.has(id)) return Promise.resolve()
    return commit(async (tx) => {
      await endTurn(tx, id)
      const session = await tx.doc(Session, id)
      if (session.status !== 'offline') session.status = 'error'
      delete session.permission
      session.error = errorText(error)
      await settleTurn(tx, id)
      await appendAssistant(tx, id, [], 'error', session.error)
    })
  }

  async function markOffline(tx: Tx, id: ConversationId, turnStarted = true) {
    await endTurn(tx, id)
    const session = await tx.doc(Session, id)
    session.status = 'offline'
    delete session.permission
    if (turnStarted) await settleTurn(tx, id)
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
        await appendAssistant(tx, id, [], 'aborted', 'Stopped')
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
    ActiveTurn,
    async start(isolated: boolean) {
      const id = await create({ isolated, cwd: host.projectRoot })
      run(connect(id).catch((error: unknown) => fail(id, error)))
      return { id: Number(id) }
    },
    async prompt(id: ConversationId, words: string, from: PromptFrom) {
      if (!words.trim()) throw new Error('Expected prompt text')
      const signal = 'caller' in from ? from.signal : undefined
      signal?.throwIfAborted()
      if (prompts.has(id)) throw new Error('Antigravity is still working')
      const prompt: Prompt = { stopped: false, response: '' }
      prompts.set(id, prompt)
      const forget = () => {
        if (prompts.get(id) === prompt) prompts.delete(id)
      }
      try {
        await commit(async (tx) => {
          await admit(tx, id)
          signal?.throwIfAborted()
          if (prompt.stopped) throw new Error(offline)
          const session = await tx.doc(Session, id)
          if (!session.status) throw new Error('This is not an ACP conversation')
          if ('caller' in from && session.caller !== from.caller)
            throw new Error('This Antigravity conversation belongs to a different caller')
          if (session.status === 'running' || session.status === 'connecting')
            throw new Error('Antigravity is still working')
          await endTurn(tx, id)
          await tx.appendEntry(id, {
            kind: 'pi.user',
            model: [{ role: 'user', content: words, timestamp: Date.now() }],
            data:
              'caller' in from
                ? { source: 'agent', conversation: from.caller }
                : { source: from.by.source, ...from.writer },
          })
          await beginTurn(tx, id)
          session.status = 'running'
          delete session.error
        })
      } catch (error) {
        forget()
        throw error
      }
      let active: Live | undefined
      const response = () =>
        prompt.response.trim() ? prompt.response : (prompt.lastResponse ?? '')
      const interrupted = (): AcpTurnResult => ({
        stopReason: 'interrupted',
        response: response(),
        error: 'Antigravity was stopped; the prompt was not repeated.',
      })
      const abort = () => run(stopSession(id))
      const settle = (stopReason: string, agent?: Live) =>
        commit(async (tx) => {
          if (prompt.stopped) return
          await endTurn(tx, id)
          const session = await tx.doc(Session, id)
          session.status = agent && live.get(id) === agent ? 'idle' : 'offline'
          delete session.permission
          await settleTurn(tx, id)
          if (stopReason !== 'end_turn')
            await appendAssistant(
              tx,
              id,
              [],
              stopReason === 'cancelled' ? 'aborted' : 'error',
              stopReason === 'cancelled' ? 'Stopped' : `Stopped: ${stopReason}`,
            )
        })
      const finish = async (): Promise<AcpTurnResult> => {
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
        try {
          const agent = (active = await connect(id, prompt))
          if (agent.stopping || prompt.stopped) return interrupted()
          let result: Record<string, unknown> = {}
          if (!prompt.cancelled) {
            agent.mirroredTools.clear()
            agent.mcp.startTurn()
            result = record(
              await agent.rpc.request('session/prompt', {
                sessionId: agent.sessionId!,
                prompt: [{ type: 'text', text: words }],
              }),
            )
          }
          if (agent.stopping || prompt.stopped) return interrupted()
          endPermission(agent)
          await flush(id, agent)
          const stopReason = prompt.cancelled ? 'cancelled' : text(result, 'stopReason')
          const tokens = record(result.usage).totalTokens
          await settle(stopReason, agent)
          return prompt.stopped
            ? interrupted()
            : {
                stopReason,
                response: response(),
                ...(typeof tokens === 'number' ? { tokens } : {}),
              }
        } catch (error) {
          if (prompt.stopped || closed) return interrupted()
          if (prompt.cancelled) {
            await settle('cancelled', active)
            return { stopReason: 'cancelled', response: response() }
          }
          if (active?.stopping) return interrupted()
          await fail(id, error)
          return { stopReason: 'error', response: response(), error: errorText(error) }
        } finally {
          signal?.removeEventListener('abort', abort)
          await active?.mcp.endTurn()
          forget()
        }
      }
      const done = finish()
      run(done)
      return { done }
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
  host.implement(AcpApi, {
    async start(options, signal) {
      signal?.throwIfAborted()
      const id = await create(options)
      try {
        await connect(id, undefined, signal)
      } catch (error) {
        await fail(id, error)
        throw error
      }
      return id
    },
    async prompt(id, words, caller, signal) {
      return (await client.prompt(id, words, { caller, signal })).done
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
    tasks: [local.StopConcluded, local.ActiveTurn, Anchor],
    hooks: [
      hook(GenerationTask, {
        refuseInput: async (_input, { tx, conversationId }) =>
          (await tx.doc(Session, conversationId)).status ? acpInput : undefined,
      }),
    ],
  })
}
