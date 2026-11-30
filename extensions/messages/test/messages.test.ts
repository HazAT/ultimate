import type { ConversationId, Task, TaskId, EntryId } from '@earendil-works/pi-durable'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  eventHost,
  temp,
  removeTemp,
  until,
  fauxServer,
  linkDependencies,
  createTestExtensionHost,
} from '../../../test/helpers.ts'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { machineHostname } from '../../../lib/machine.ts'
import { join, resolve } from 'node:path'
import { awaitWithContext } from '@earendil-works/chord/context'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { obj } from '@earendil-works/pi-schema'
import {
  configure,
  defineExtension,
  defineTask,
  defineTool,
  InboxDoc,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  SubmissionSettled,
} from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { afterEach, expect, it } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'
import { emit } from '../../../server/events.ts'
import messagesExtension, { actions } from '../server.ts'
import { MessageEntry } from '../../entries/refs.ts'
import { sendResult } from '../delivery.ts'
import { Serving, Started } from '../addresses.ts'
import pauseExtension, { actions as pauseActions } from '../../pause/server.ts'
import { AskedCalls, Judge, Judgements, Messages, MessageSent } from '../api.ts'
import type { JudgeService, JudgeState } from '../api.ts'
import { send as sendMessage } from '../send.ts'
import { UserInputEvent } from '../../../shared/events.ts'
import type { MessagesService } from '../api.ts'
import { BranchReceipts, rootOf, startBranch } from '../../lineage/server.ts'
import type { BranchInput } from '../../lineage/server.ts'
import { Branch, Roots, Tally } from '../../lineage/api.ts'
import { Standing, Subagents } from '../../subagents/api.ts'
import { landingPending, pendingLandingCards, Workspaces } from '../../workspaces/workspaces.ts'
import { actions as conversationActions } from '../../conversations/server.ts'
import { concludedIn } from '../../conversations/projection.ts'
import { UiState } from '../../../shared/ui-state.ts'

const homes: string[] = []
const hosts: OpenHost[] = []
afterEach(async () => {
  // Take both lists before the first await: a hook still running past its timeout must not delete the next test's
  // homes (ENOENT under load).
  const closing = hosts.splice(0)
  const taken = homes.splice(0)
  for (const host of closing) await host.close()
  for (const home of taken) await removeTemp(home)
})
/** Stands in for a subagent's report on its way to the branch: asleep on its child's answer, as the real one is. */
const reporter = defineTask<{ delivered: boolean }, { phase: 'deliver' | 'report' }, null>({
  name: 'ultimate.subagent-reporter',
  version: 1,
  initial: (input) => ({ phase: input.delivered ? 'report' : 'deliver' }),
  phases: {
    deliver: (_task, runtime, caller) =>
      runtime.commit(
        () => ({
          status: 'sleeping',
          signals: [SubmissionSettled.key('settled')],
          checkpoint: { phase: 'report' },
        }),
        caller,
      ),
    report: async (_task, runtime, caller) => {
      await runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        caller,
      )
    },
  },
  abort: (_task, runtime, caller) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller),
})
const anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'messages-test.anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, caller) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        caller,
      ),
  },
  abort: (_task, runtime, caller) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller),
})
const asking = { report: async () => 1 } satisfies JudgeService

function gate() {
  let release!: () => void
  return {
    promise: new Promise<void>((done) => {
      release = done
    }),
    release: () => release(),
  }
}
async function fixture(
  replyGate?: ReturnType<typeof gate>,
  sendGate?: {
    gate: ReturnType<typeof gate>
    afterMemo: boolean
    entered: boolean
    taskId?: TaskId
    /** Only this conversation's calls wait at the gate. */
    conversation?: () => number
  },
) {
  /** Services other extensions implement here, by API name, such as pause's `messages.gate`. */
  const provided = new Map<string, unknown>()
  const home = await temp('ultimate-messages-')
  homes.push(home)
  await mkdir(join(home, 'agents'), { recursive: true })
  await writeFile(
    join(home, 'agents/coordinator.md'),
    await readFile(resolve('agents/coordinator.md'), 'utf8'),
  )
  const prepared = await prepareHarness({
    home,
    ultimateRoot: home,
    userHome: home,
    faux: fauxProvider(),
  })
  let opened: OpenHost
  let service!: MessagesService
  let hold = gate()
  let holding = false
  let resendExpired = false
  const events = eventHost(() => opened.harness, 'messages')
  const openers: (() => Promise<void>)[] = []
  const closers: (() => Promise<void>)[] = []
  const provider = ({ name }: { name: string }) =>
    provided.has(name)
      ? provided.get(name)
      : name === 'subagents'
        ? {
            residents: async () => [{ name: 'scout', description: 'Search' }],
            // Like the real service: only resident names resolve.
            standing: async (agent: string) => {
              if (agent !== 'scout') throw new Error(`Unknown standing agent @${agent}`)
              return recipient.id
            },
          }
        : name === 'workspaces'
          ? {
              doc: Workspaces,
              landingPending,
              pendingLandingCards,
              settleLanded: async () => {},
              get: async () => undefined,
              git: async () => '',
            }
          : name === 'conversations'
            ? { concludedIn }
            : name === 'lineage'
              ? {
                  rootOf: (id: number, ctx: Context) => rootOf(host, id as ConversationId, ctx),
                  branch: (input: BranchInput, ctx: Context) => startBranch(host, input, ctx),
                }
              : undefined
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    ...prepared,
    resource: (key: string, create: () => unknown) =>
      resources.get(key) ?? resources.set(key, create()).get(key),
    metadata: Metadata,
    emit,
    react: events.react,
    harness: () => opened.harness,
    // Messages also implements workspaces' branches point; the tests call its own service.
    implement: (api: { name: string }, value: MessagesService) => {
      if (api.name === 'messages') service = value
    },
    want: provider,
    need: provider,
    onOpen: (callback: () => Promise<void>) => openers.push(callback),
    onClose: (cleanup: () => Promise<void>) => closers.push(cleanup),
    notice: (message: string) => {
      throw new Error(message)
    },
    conversations: () => [],
    doc: () => undefined,
  })
  let backend = messagesExtension(host)
  if (sendGate)
    backend = {
      ...backend,
      tools: backend.tools!.map((tool) => ({
        ...tool,
        execute: (...[input, api, ctx]: Parameters<typeof tool.execute>) =>
          tool.execute(
            input,
            {
              ...api,
              memo: async (name: string, value: JsonValue | Context, memoContext?: Context) => {
                if (memoContext === undefined) return api.memo(name, value as Context)
                if (
                  !['message-id', 'branch-id'].includes(name) ||
                  (sendGate.conversation && sendGate.conversation() !== api.conversationId)
                )
                  return api.memo(name, value as JsonValue, memoContext)
                sendGate.taskId = api.taskId
                if (!sendGate.afterMemo) {
                  sendGate.entered = true
                  await awaitWithContext(sendGate.gate.promise, memoContext)
                }
                const result = await api.memo(name, value as JsonValue, memoContext)
                if (sendGate.afterMemo) {
                  sendGate.entered = true
                  await awaitWithContext(sendGate.gate.promise, memoContext)
                }
                return result
              },
            },
            ctx,
          ),
      })),
    }
  prepared.registry.install(
    replyGate
      ? {
          ...backend,
          tasks: backend.tasks!.map((t) => {
            const task = t as unknown as Task<JsonValue, { phase: string }, JsonValue, object>
            return {
              definition: {
                ...task.definition,
                phases: {
                  ...task.definition.phases,
                  reply: async (...args: Parameters<typeof task.definition.phases.reply>) => {
                    await awaitWithContext(replyGate.promise, args[2])
                    await task.definition.phases.reply(...args)
                  },
                },
              },
            }
          }),
        }
      : backend,
  )
  prepared.registry.install(
    defineExtension({
      name: 'test-hold',
      tasks: [anchor, reporter],
      tools: [
        defineTool({
          name: 'hold',
          description: 'Hold the current run',
          parameters: obj({}),
          // Waiting has no side effects; replay simply waits on the same test gate.
          replay: 'safe',
          async execute(_input, _api, ctx) {
            holding = true
            await awaitWithContext(hold.promise, ctx)
            return { output: [{ type: 'text', text: 'released' }] }
          },
        }),
        defineTool({
          name: 'noop',
          description: 'Like a remember call beside an ask; a background entry lands mid-round',
          parameters: obj({}),
          replay: 'safe',
          execute: async (_input, api, ctx) => {
            await opened.harness.commit(async (tx) => {
              await tx.appendEntry(api.conversationId, { kind: 'test.background' })
            }, ctx)
            return { output: [{ type: 'text', text: 'ok' }] }
          },
        }),
      ],
    }),
  )
  const observed: string[] = []
  const transcripts: string[] = []
  const route: FauxResponseFactory = (transcript) => {
    prepared.faux!.appendResponses([route])
    transcripts.push(JSON.stringify(transcript.messages))
    const last = transcript.messages.findLast((m) => m.role !== 'system')!
    const text =
      typeof last.content === 'string'
        ? last.content
        : last.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
    observed.push(text)
    const command = text.startsWith('Message from') ? text.split('\n')[1] : text
    if (last.role === 'user' && command.startsWith('BRANCH '))
      return fauxAssistantMessage([fauxToolCall('branch', JSON.parse(command.slice(7)))], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && command.startsWith('SEND ')) {
      const {
        to,
        text: body,
        images,
        questions = [{ text: 'Go?', kind: 'confirm' }],
        ...rest
      } = JSON.parse(command.slice(5))
      return fauxAssistantMessage(
        [
          to === 'user'
            ? fauxToolCall('ask', { text: body, questions, ...(images ? { images } : {}) })
            : fauxToolCall('message', { to, text: body, ...(images ? { images } : {}), ...rest }),
        ],
        { stopReason: 'toolUse' },
      )
    }
    if (last.role === 'user' && text === 'MESSAGEQUESTIONS')
      return fauxAssistantMessage(
        [
          fauxToolCall('message', {
            to: 'user',
            text: 'Pick one',
            questions: [{ text: 'Go?', kind: 'confirm' }],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && text === 'MESSAGEUSER')
      return fauxAssistantMessage([fauxToolCall('message', { to: 'user', text: 'Landed' })], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('ASKBESIDE'))
      return fauxAssistantMessage(
        [
          fauxToolCall('ask', {
            text: 'Landed: ship it?',
            questions: [{ text: 'Ship?', kind: 'confirm' }],
          }),
          fauxToolCall('noop', {}),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('ASKHOLD'))
      return fauxAssistantMessage(
        [
          fauxToolCall('ask', { text: 'Held card', questions: [{ text: 'Ok?', kind: 'confirm' }] }),
          fauxToolCall('hold', {}),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('ASKTWICE'))
      return fauxAssistantMessage(
        [
          // A provider that numbers calls by slot reuses an earlier admitted ask's id.
          fauxToolCall('ask', { text: 'Rejected card', questions: [] }, { id: 'slot0' }),
          fauxToolCall('noop', {}),
          fauxToolCall('ask', {
            text: 'Shown card',
            questions: [{ text: 'Ship?', kind: 'confirm' }],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('ASKANDREPLY'))
      return fauxAssistantMessage(
        [
          fauxToolCall('message', { to: '#1', text: 'Sibling reply' }),
          fauxToolCall('ask', {
            text: 'Card text',
            questions: [{ text: 'Ship?', kind: 'confirm' }],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && (text === 'HOLD' || text.includes('\nHOLD')))
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    if (last.role === 'user' && (text === 'ANSWERHOLD' || text === 'FAILHOLD'))
      return (async () => {
        holding = true
        await hold.promise
        return text === 'FAILHOLD'
          ? fauxAssistantMessage('', {
              stopReason: 'error',
              errorMessage: 'invalid model configuration',
            })
          : fauxAssistantMessage('Done, report sent')
      })()
    // A branch answers its starter's request by message and keeps working in the same round, as with a submit.
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('REPLYTHENWORK'))
      return fauxAssistantMessage(
        [
          fauxToolCall('message', { to: '#1', text: 'Built; landing follows' }),
          fauxToolCall('hold', {}),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('PROVIDERERROR'))
      return fauxAssistantMessage('', {
        stopReason: 'error',
        errorMessage: 'Claude Code upstream connection lost before a response',
      })
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('NOANSWER'))
      return fauxAssistantMessage([])
    // A branch's reply that keeps @ultimate busy, so another branch's reply steers into the same run.
    if (last.role === 'user' && text.startsWith('Reply from #') && text.includes('STALL'))
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    if (last.role === 'user' && text.startsWith('Automation ') && text.includes('REPLYLOCAL'))
      return fauxAssistantMessage(
        [fauxToolCall('message', { to: `#${recipient.id}`, text: 'Approved' })],
        { stopReason: 'toolUse' },
      )
    // @ultimate answers a branch's reply with only a question to the user.
    if (
      last.role === 'user' &&
      (text.startsWith('Reply from #') || text.startsWith('Automation ')) &&
      text.includes('TELLUSER')
    )
      return fauxAssistantMessage(
        [
          fauxToolCall('ask', {
            text: 'Correction',
            questions: [{ text: 'Go?', kind: 'confirm' }],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    const fromBranch = /^(Reply|Message) from #(\d+)/.exec(text)
    const userAlongside = /^USERWITH #(\d+)/.exec(text)
    if (last.role === 'user' && userAlongside)
      return fauxAssistantMessage(
        [
          fauxToolCall('message', {
            to: `#${userAlongside[1]}`,
            text: 'Ask the user. My picks: 1a',
          }),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && fromBranch && resendExpired && text.includes('Not delivered:'))
      return fauxAssistantMessage(
        [fauxToolCall('message', { to: `#${fromBranch[2]}`, text: 'Resent correction' })],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && fromBranch && fromBranch[2] !== '1' && text.includes('MSGBACK'))
      return fauxAssistantMessage(
        [fauxToolCall('message', { to: `#${fromBranch[2]}`, text: 'Ask the user. My picks: 1a' })],
        { stopReason: 'toolUse' },
      )
    // @ultimate (#1) answers a branch's reply or report only to weigh in: any other final answer would go down to it.
    if (
      last.role === 'user' &&
      fromBranch &&
      fromBranch[2] !== '1' &&
      (fromBranch[1] === 'Reply' || text.includes('\nOne-way message:')) &&
      !text.includes('WEIGH')
    )
      return fauxAssistantMessage([])
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('\nASK'))
      return fauxAssistantMessage([fauxText('Scope changed. Proceed?\n1. Yes\n2. No')])
    return fauxAssistantMessage([fauxText(last.role === 'toolResult' ? 'Done' : `Answer: ${text}`)])
  }
  prepared.faux!.setResponses([route])
  const open = async () => {
    opened = await prepared.open()
    const current = opened
    const close = current.close.bind(current)
    current.close = async () => {
      // afterEach may already own this host; never splice(-1) out of the next test's list.
      const index = hosts.indexOf(current)
      if (index !== -1) hosts.splice(index, 1)
      for (const cleanup of closers) await cleanup()
      await events.stop()
      await close()
    }
    hosts.push(opened)
    await events.start()
    for (const opener of openers) await opener()
    return opened
  }
  await open()
  const recipient = await opened!.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const agent = await opened!.root.agent(context)
  await opened!.harness.commit(
    (tx) => configure(tx, recipient.id, { model: agent.model, tools: agent.tools }),
    context,
  )
  await opened!.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
  }, context)
  const log = () => opened.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const action = () => ({ host, signal: new AbortController().signal }) as ActionContext
  const send = async (to: string, text = 'Hello', extra = {}) => {
    await (
      await opened.root.submit(
        { type: 'input', content: `SEND ${JSON.stringify({ to, text, ...extra })}` },
        context,
      )
    ).wait(context)
  }
  return {
    host,
    provided,
    get opened() {
      return opened
    },
    recipient,
    send,
    log,
    action,
    service: () => service,
    open,
    get hold() {
      return hold
    },
    holdAgain: () => {
      hold = gate()
      holding = false
    },
    holding: () => holding,
    resendExpired: () => {
      resendExpired = true
    },
    reactorsSettled: events.settled,
    observed,
    transcripts,
  }
}
async function replies(f: Awaited<ReturnType<typeof fixture>>) {
  const view = await f.opened.root.context(context)
  const entries = view.entries.filter((e) => e.kind === 'board.reply')
  return entries
}
it('wakes an idle recipient and returns one typed reply; one-way messages return nothing', async () => {
  const f = await fixture()
  await f.send(`#${f.recipient.id}`)
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.map((m) => [m.from, m.to, m.state])).toEqual([
    [1, f.recipient.id, 'answered'],
    [f.recipient.id, 1, 'delivered'],
  ])
  await f.send(String(f.recipient.id), 'One way', { reply: false })
  await until(async () => (await f.log())!.messages.at(-1)?.state === 'delivered')
  await f.recipient.waitForIdle(context)
  expect(await replies(f)).toHaveLength(1)
  expect(f.observed.some((t) => t.includes('One way'))).toBe(true)
  // Each post is one event, without its text; the reply is no post. #1 is @ultimate, which steers by default.
  const sent = await eventHost(() => f.opened.harness, 'test').eventLog.recent({
    events: [MessageSent],
  })
  const [first, , oneWay] = (await f.log())!.messages
  expect(sent.map((event) => event.data)).toEqual([
    { message: oneWay.id, from: 1, to: f.recipient.id, reply: false, steer: true },
    { message: first.id, from: 1, to: f.recipient.id, reply: true, steer: true },
  ])
  expect(JSON.stringify(sent)).not.toContain('One way')
})
it('records a one-way input answer without returning it to the sender', async () => {
  const f = await fixture()
  await f.send(String(f.recipient.id), 'One-way update', { reply: false })
  await until(async () => (await f.log())!.messages[0]?.state === 'delivered')
  await f.recipient.waitForIdle(context)
  expect(f.observed).toContain(
    'Message from #1 (@ultimate):\nOne-way update\nOne-way message: #1 (@ultimate) expects no answer, and your answer here is not sent to it. If it needs to hear from you, message it.',
  )
  await until(async () => (await f.log())!.messages[0]?.answer !== undefined)
  const log = (await f.log())!
  expect(log.messages).toHaveLength(1)
  expect(log.messages[0]).toMatchObject({ state: 'delivered', reply: false })
  const view = await f.recipient.context(context)
  expect(view.entries.find((e) => e.id === log.messages[0].answer)?.kind).toBe('pi.assistant')
  expect(await replies(f)).toHaveLength(0)
})
async function worker(f: Awaited<ReturnType<typeof fixture>>) {
  const agent = await f.opened.root.agent(context)
  const childId = await f.opened.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: ROOT_CONVERSATION_ID,
      background: true,
    })
    const { id } = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })
    await configure(tx, id, { model: agent.model, tools: agent.tools })
    ;(await tx.doc(Subagents, ROOT_CONVERSATION_ID)).agents[String(id)] = {
      conversationId: id,
      agent: 'worker',
      background: true,
      reported: [],
    }
    return id
  }, context)
  return (await f.opened.harness.conversation(childId, context))!
}
it('places an idle parent update as a note without starting a run', async () => {
  const f = await fixture()
  const child = await worker(f)
  await (
    await child.submit(
      { type: 'input', content: 'SEND {"to":"#1","text":"Progress","reply":false}' },
      context,
    )
  ).wait(context)
  await until(async () => (await f.log())!.messages[0]?.state === 'delivered')
  const view = await f.opened.root.context(context)
  const note = view.entries.find((e) => e.kind === 'board.message')!
  expect(note.data).toMatchObject({ from: child.id, reply: false, delivery: 'note' })
  expect(note.input).not.toBe(true)
  expect(view.entries.filter((e) => e.id > note.id && e.kind === 'pi.assistant')).toHaveLength(0)
  const page = await f.host.scanSubmissions(
    { conversationId: ROOT_CONVERSATION_ID },
    100,
    undefined,
    context,
  )
  expect(page.items.find((s) => s.requestId === 'board:1')).toMatchObject({ type: 'write' })
  expect((await f.log())!.messages[0].answer).toBeUndefined()
})
it('places a busy parent note at its next boundary for the model to read', async () => {
  const f = await fixture()
  const child = await worker(f)
  await f.opened.root.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  await (
    await child.submit(
      { type: 'input', content: 'SEND {"to":"#1","text":"Busy progress","reply":false}' },
      context,
    )
  ).wait(context)
  await until(async () => (await f.log())!.messages.length === 1)
  const page = await f.host.scanSubmissions(
    { conversationId: ROOT_CONVERSATION_ID },
    100,
    undefined,
    context,
  )
  expect(page.items.find((s) => s.requestId === 'board:1')).toMatchObject({
    type: 'write',
    status: 'queued',
  })
  f.hold.release()
  await f.opened.root.waitForIdle(context)
  await until(async () => (await f.log())!.messages[0]?.state === 'delivered')
  expect(
    f.transcripts.some((t) =>
      t.includes(`Note from #${child.id} (one-way update, no answer goes back):\\nBusy progress`),
    ),
  ).toBe(true)
})
it('still wakes a parent for a worker question and returns its typed reply', async () => {
  const f = await fixture()
  const child = await worker(f)
  await (
    await child.submit(
      { type: 'input', content: 'SEND {"to":"#1","text":"Question?","reply":true}' },
      context,
    )
  ).wait(context)
  await until(async () => (await f.log())!.messages[0]?.state === 'answered')
  await child.waitForIdle(context)
  const parentView = await f.opened.root.context(context)
  expect(parentView.entries.find((e) => e.kind === 'board.message')?.data).toMatchObject({
    reply: true,
    delivery: 'followUp',
  })
  await until(async () => {
    const current = await child.context(context)
    const replied = current.entries.some((e) => e.kind === 'board.reply')
    return replied
  })
  const view = await child.context(context)
  expect(view.entries.find((e) => e.kind === 'board.reply')?.data).toMatchObject({
    from: 1,
    re: 1,
  })
})
/** The recipient's tool results, as text. */
async function toolResults(f: Awaited<ReturnType<typeof fixture>>) {
  const view = await f.recipient.context(context)
  const results = view.entries
    .filter((e) => e.kind === 'pi.tool-result')
    .map((e) => JSON.stringify(e.model))
  return results
}
it('turns a message to a sender it owes an answer into that answer, once, with images', async () => {
  const f = await fixture()
  const command = 'SEND ' + JSON.stringify({ to: '#1', text: 'Ready', images: 'latest' })
  await submitWithImages(
    f,
    'SEND ' + JSON.stringify({ to: '@scout', text: command, images: 'latest' }),
    2,
  )
  await until(async () => (await replies(f)).length === 1)
  await f.recipient.waitForIdle(context)
  await f.opened.root.waitForIdle(context)
  const [asked, answer] = (await f.log())!.messages
  expect((await f.log())!.messages).toHaveLength(2)
  expect(asked).toMatchObject({ from: 1, to: f.recipient.id, state: 'answered' })
  expect(answer).toMatchObject({
    from: f.recipient.id,
    to: 1,
    text: 'Ready',
    re: asked.id,
    reply: false,
    state: 'delivered',
    images: { count: 2 },
  })
  const [reply] = await replies(f)
  expect(reply.data).toMatchObject({ id: answer.id, re: asked.id, text: 'Ready', images: 2 })
  expect(imagesIn(reply)).toEqual([png(0), png(1)])
  // The tool result ends the run: no final answer restates it, and delivery sends nothing more.
  expect((await toolResults(f)).at(-1)).toContain(`Sent as your answer to message ${asked.id}.`)
  const view = await f.recipient.context(context)
  expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
  expect(f.observed.filter((t) => t.startsWith('Reply from'))).toHaveLength(1)
})
it("turns @ultimate's message to the user it owes an answer into that answer and ends the run", async () => {
  const f = await fixture()
  const owe = (text: string) =>
    f.opened.harness.commit(async (tx) => {
      const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
      log.messages.push({
        id: log.next++,
        from: 'user',
        to: 1 as ConversationId,
        text,
        at: 0,
        reply: true,
        state: 'delivered',
      })
    }, context)
  await owe('Q')
  await f.send('user', 'Report')
  const [first, report] = (await f.log())!.messages
  expect(first.state).toBe('answered')
  expect(report).toMatchObject({ to: 'user', re: first.id, text: 'Report', state: 'delivered' })
  const ended = await f.opened.root.context(context)
  expect(ended.entries.at(-1)?.kind).toBe('pi.tool-result')
  // With questions it is the answer too, and stays open itself.
  await owe('Q2')
  await f.send('user', 'Next', { questions: [{ text: 'Ready?', kind: 'confirm' }] })
  const [, , second, next] = (await f.log())!.messages
  expect(second.state).toBe('answered')
  expect(next).toMatchObject({ to: 'user', re: second.id, reply: true, state: 'delivered' })
  expect(next.questions).toHaveLength(1)
  // Its card reads the result as a sent message, so the answer card shows under it.
  const view = await f.opened.root.context(context)
  const results = view.entries.filter((e) => e.kind === 'pi.tool-result')
  expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
  expect(JSON.stringify(results.at(-1)?.model)).toContain(`Asked as message ${next.id}.`)
})
// omarchy-config #42: the user's card reply was still queued behind the run, and the questions were refused.
it("never lets the user's queued reply block @ultimate's message to them", async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.push({
      id: log.next++,
      from: 'user',
      to: 1 as ConversationId,
      text: '1a',
      at: 0,
      reply: true,
      state: 'sent',
    })
  }, context)
  await f.send('user', 'Assessment', { questions: [{ text: 'Go?', kind: 'confirm' }] })
  const [queued, assessment] = (await f.log())!.messages
  expect(queued.state).toBe('sent')
  expect(assessment).toMatchObject({ to: 'user', reply: true, state: 'delivered' })
  expect(assessment.re).toBeUndefined()
  expect(assessment.questions).toHaveLength(1)
})
it.each([false, true])('replays a converted answer once (afterMemo: %s)', async (afterMemo) => {
  const sendGate = { gate: gate(), afterMemo, entered: false, conversation: () => 0 }
  const f = await fixture(undefined, sendGate)
  sendGate.conversation = () => f.recipient.id
  await f.opened.root.submit(
    {
      type: 'input',
      content: 'SEND ' + JSON.stringify({ to: '@scout', text: 'SEND {"to":"#1","text":"Ready"}' }),
    },
    context,
  )
  await until(() => sendGate.entered)
  await f.opened.close()
  await f.open()
  sendGate.gate.release()
  await until(async () => (await replies(f)).length === 1)
  await (await f.opened.harness.conversation(f.recipient.id, context))!.waitForIdle(context)
  await f.opened.root.waitForIdle(context)
  expect((await f.log())!.messages).toMatchObject([
    { id: 1, state: 'answered' },
    { id: 2, re: 1, text: 'Ready', state: 'delivered' },
  ])
  expect((await f.log())!.next).toBe(3)
  expect(await replies(f)).toHaveLength(1)
})
it('lets an agent ask the sender again once its answer went back', async () => {
  const f = await fixture()
  await f.send('@scout')
  await until(async () => (await replies(f)).length === 1)
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: '#1', text: 'After answer' }) },
      context,
    )
  ).wait(context)
  await until(async () => (await f.log())!.messages.length === 4)
  expect((await f.log())!.messages[2]).toMatchObject({
    from: f.recipient.id,
    to: 1,
    text: 'After answer',
    state: 'answered',
  })
})
it('allows one-way updates to the sender while answering', async () => {
  const f = await fixture()
  await f.send('@scout', 'SEND ' + JSON.stringify({ to: '#1', text: 'Progress', reply: false }))
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages).toMatchObject([
    { from: 1, to: f.recipient.id, state: 'answered' },
    { from: f.recipient.id, to: 1, text: 'Progress', reply: false, state: 'delivered' },
    { from: f.recipient.id, to: 1, re: 1 },
  ])
})
it('lets a standing agent message the user and ends its run with it', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).writer = f.recipient.id
  }, context)
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: 'user', text: 'Draft ready' }) },
      context,
    )
  ).wait(context)
  expect((await f.log())!.messages).toMatchObject([
    { from: f.recipient.id, to: 'user', text: 'Draft ready', state: 'delivered' },
  ])
  const view = await f.recipient.context(context)
  expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
})
it('lets an ownerless conversation without a parent or starter message the user', async () => {
  const f = await fixture()
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: 'user', text: 'Design ready' }) },
      context,
    )
  ).wait(context)
  expect((await f.log())!.messages).toMatchObject([
    { from: f.recipient.id, to: 'user', text: 'Design ready', state: 'delivered' },
  ])
})
it('resolves a standing address and returns unanswered inputs as failure replies', async () => {
  const f = await fixture()
  await f.send('@scout', 'NOANSWER')
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages).toMatchObject([
    { to: f.recipient.id, state: 'failed', error: expect.stringContaining('without an answer') },
    { from: f.recipient.id, to: 1, re: 1, state: 'failed' },
  ])
  expect((await replies(f))[0].data).toMatchObject({ failed: true })
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).scout = f.recipient.id
  }, context)
  expect(await actions.addresses({}, f.action())).toMatchObject({
    agents: [{ name: 'scout', description: 'Search', id: f.recipient.id }],
  })
})
it('tells the sender a Stop as stopped, not failed', async () => {
  const f = await fixture()
  await f.send(`#${f.recipient.id}`, 'HOLD')
  await until(f.holding)
  // The person presses Stop in the recipient: its run is aborted before it answers.
  const run = (await f.opened.harness.snapshot(LiveDoc, f.recipient.id, context))!.run!.taskId
  await f.opened.harness.abortTask(run, context)
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages).toMatchObject([
    { to: f.recipient.id, state: 'stopped', error: 'was stopped by the user before it answered' },
    { from: f.recipient.id, to: 1, re: 1, state: 'stopped' },
  ])
  expect((await replies(f))[0].data).toMatchObject({ failed: true, stopped: true })
  expect(f.observed).toContainEqual(
    expect.stringContaining(`to your message 1 (stopped):\nwas stopped by the user`),
  )
})
it('delivers to a retired standing agent by id without refreshing it', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).retired = f.recipient.id
  }, context)
  await f.send(`#${f.recipient.id}`, 'Still there?', { reply: false })
  await until(async () => (await f.log())!.messages.at(-1)?.state !== 'sent')
  expect((await f.log())!.messages.at(-1)).toMatchObject({
    to: f.recipient.id,
    state: 'delivered',
  })
})
it('answers questions to the user through answer cards or input in the sender conversation', async () => {
  const f = await fixture()
  f.provided.set(Judge.name, asking)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.recipient.id
  }, context)
  const ask = async (text: string) => {
    await (
      await f.recipient.submit(
        { type: 'input', content: 'SEND ' + JSON.stringify({ to: 'user', text }) },
        context,
      )
    ).wait(context)
    return (await f.log())!.messages.at(-1)!
  }
  const state = async (id: number) => (await f.log())!.messages.find((m) => m.id === id)?.state

  // Asking typed into the recipient leaves that question open: only later input answers it.
  const replied = await ask('Which option?')
  expect(replied).toMatchObject({ to: 'user', reply: true, state: 'delivered' })
  await f.service().answer(replied.id, 'Option 1', context)
  await f.opened.harness.waitForIdle(context)
  expect(await state(replied.id)).toBe('answered')

  // A report is a plain final answer: it leaves nothing open in the Inbox.
  const before = (await f.log())!.messages.length
  await (await f.recipient.submit({ type: 'input', content: 'Landed' }, context)).wait(context)
  expect((await f.log())!.messages).toHaveLength(before)

  // Two open questions: answering one leaves the other open, and typing anywhere answers neither.
  const first = await ask('Which command?')
  const second = await ask('Approve the preview?')
  await f.service().answer(first.id, 'Q: Which command?\nA: Both', context, {
    device: 'phone safari',
    login: 'alice@example.com',
  })
  await f.opened.harness.waitForIdle(context)
  expect(await state(first.id)).toBe('answered')
  expect(await state(second.id)).toBe('delivered')
  // With two cards open the answer reads as the answer to its own: the asker never has to guess which.
  await until(async () =>
    f.observed.some((t) =>
      t.includes(`Answer to message ${first.id}:\nQ: Which command?\nA: Both`),
    ),
  )
  expect(f.observed.filter((t) => t.includes(`Answer to message ${second.id}`))).toEqual([])
  // Each answer is the user's input to the asker, recorded once with its reply's message and never its text.
  const inputs = await eventHost(() => f.opened.harness, 'test').eventLog.recent({
    events: [UserInputEvent],
  })
  const answer = (await f.log())!.messages.find((m) => m.from === 'user' && m.re === first.id)!
  expect(inputs.map((event) => event.data)).toEqual([
    {
      conversation: f.recipient.id,
      kind: 'answer',
      message: answer.id,
      length: 'Q: Which command?\nA: Both'.length,
      device: 'phone safari',
      login: 'alice@example.com',
    },
    {
      conversation: f.recipient.id,
      kind: 'answer',
      message: expect.any(Number),
      length: 'Option 1'.length,
    },
  ])
  expect(JSON.stringify(inputs)).not.toContain('Which command')
  // The answer is placed with who clicked it, so the asker's hooks can name the sender; the other answer carries none.
  const delivered = (await f.recipient.context(context)).entries.filter(
    (entry) => MessageEntry.is(entry) && entry.data.from === 'user',
  )
  expect(delivered.map((entry) => MessageEntry.is(entry) && entry.data.login)).toEqual([
    undefined,
    'alice@example.com',
  ])
  await (await f.recipient.submit({ type: 'input', content: 'Yes' }, context)).wait(context)
  await (await f.opened.root.submit({ type: 'input', content: 'Elsewhere' }, context)).wait(context)
  await f.opened.close()
  await f.open()
  expect(await state(second.id)).toBe('delivered')
})
it('refuses a message to the user, and an ask from a script', async () => {
  const f = await fixture()
  await (
    await f.opened.root.submit({ type: 'input', content: 'MESSAGEUSER' }, context)
  ).wait(context)
  expect((await f.log())!.messages).toEqual([])
  expect(f.observed).toContainEqual(expect.stringContaining('call ask'))
})
// solidcraft #32904: message with questions failed with "questions: unknown field", naming no way to ask.
it('refuses questions on message, naming the ask tool', async () => {
  const f = await fixture()
  await (
    await f.opened.root.submit({ type: 'input', content: 'MESSAGEQUESTIONS' }, context)
  ).wait(context)
  expect((await f.log())!.messages).toEqual([])
  expect(f.observed).toContainEqual(expect.stringContaining('with the ask tool'))
})
// #1179859: a landing report sent with message beside remember did not end the run, and the final answer repeated it.
it('ends the run with an ask beside other calls, and its text answers the agent that woke the run', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.recipient.id
  }, context)
  await f.send(`#${f.recipient.id}`, 'ASKBESIDE')
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.map((m) => [m.from, m.to, m.text])).toEqual([
    [1, f.recipient.id, 'ASKBESIDE'],
    [f.recipient.id, 'user', 'Landed: ship it?'],
    [f.recipient.id, 1, 'Landed: ship it?'],
  ])
  const view = await f.recipient.context(context)
  expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
  expect(f.observed.filter((t) => t === 'Done')).toEqual([])
})
it.each([
  ['ASKTWICE', 'Shown card'],
  ['ASKANDREPLY', 'Card text'],
])('answers the waking agent with the card the user saw (%s)', async (command, card) => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(AskedCalls, f.recipient.id)).calls.push('slot0')
  }, context)
  await f.send(`#${f.recipient.id}`, command)
  await until(async () => (await replies(f)).length === 1)
  await f.opened.harness.waitForIdle(context)
  const log = (await f.log())!.messages
  expect(log.filter((m) => m.to === 'user').map((m) => m.text)).toEqual([card])
  expect(log.filter((m) => m.to === 1).map((m) => m.text)).toEqual([card])
})
// Review of 01ad71f4: input queued during the ask's round landed after its results, and a transcript scan for them
// sent the waking agent "ended its turn without an answer".
it('answers the waking agent with the ask when input queued during its round lands after it', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.recipient.id
  }, context)
  await f.send(`#${f.recipient.id}`, 'ASKHOLD')
  await until(f.holding)
  await f.recipient.submit({ type: 'input', content: 'Later input' }, context)
  f.hold.release()
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.find((m) => m.to === 1)).toMatchObject({
    text: 'Held card',
    state: expect.not.stringMatching(/failed/),
  })
})
it('atomically admits only one answer-card reply through the Messages service', async () => {
  const f = await fixture()
  f.provided.set(Judge.name, asking)
  await f.send('user', 'Keep it running?')
  const id = (await f.log())!.messages.at(-1)!.id
  const results = await Promise.allSettled([
    f.service().answer(id, 'Q: Keep it running?\nA: Yes', context),
    f.service().answer(id, 'Q: Keep it running?\nA: No', context),
  ])
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(
    String(
      (results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason,
    ),
  ).toContain('These questions are no longer open')
  expect(
    (await f.log())!.messages.filter((message) => message.re === id && message.from === 'user'),
  ).toHaveLength(1)
  expect((await f.log())!.messages.find((message) => message.id === id)?.state).toBe('answered')
})

it('lets a subagent message only the conversation that started it', async () => {
  const f = await fixture()
  const agent = await f.opened.root.agent(context)
  const child = (subagent: boolean) =>
    f.opened.harness.commit(async (tx) => {
      const owner = await tx.createTask(anchor, null, {
        ownership: { kind: 'conversation' },
        conversationId: ROOT_CONVERSATION_ID,
        background: true,
      })
      const { id } = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })
      await configure(tx, id, { model: agent.model, tools: agent.tools })
      if (subagent)
        (await tx.doc(Subagents, ROOT_CONVERSATION_ID)).agents[String(id)] = {
          conversationId: id,
          agent: 'worker',
          background: true,
          reported: [],
        }
      return id
    }, context)
  const send = async (from: ConversationId, to: string) => {
    const conversation = await f.opened.harness.conversation(from, context)
    await (
      await conversation!.submit(
        {
          type: 'input',
          content: 'SEND ' + JSON.stringify({ to, text: `To ${to}`, reply: false }),
        },
        context,
      )
    ).wait(context)
  }

  const workerId = await child(true)
  await send(workerId, 'user')
  expect(f.observed.join('\n')).toContain(
    'A subagent answers the conversation that started it: give your final answer, or message #1.',
  )
  await send(workerId, `#${f.recipient.id}`)
  await send(workerId, '#1')
  expect(f.observed.filter((text) => text.includes('message only #1'))).toHaveLength(1)
  expect((await f.log())!.messages.map((m) => [m.from, m.to])).toEqual([[workerId, 1]])
  const view = await (await f.opened.harness.conversation(workerId, context))!.context(context)
  expect(JSON.stringify(view.entries)).toContain('Use message only to update #1')

  const run = await child(false)
  await send(run, 'user')
  expect((await f.log())!.messages.at(-1)).toMatchObject({ from: run, to: 'user' })
})
it('refuses self, unknown ids, tally roots and unknown names with valid names', async () => {
  const f = await fixture()
  await f.send('999')
  await f.send('@missing')
  expect(f.observed.join('\n')).toContain('Unknown conversation')
  expect(f.observed.join('\n')).toContain('@scout')
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.push(f.recipient.id)
    ;(await tx.doc(Tally, f.recipient.id)).since = 2 as EntryId
  }, context)
  await f.send(String(f.recipient.id))
  expect(f.observed.join('\n')).toContain('use note')
  await f.send('#1')
  const view = await f.opened.root.context(context)
  expect(JSON.stringify(view.entries)).toContain('cannot message yourself')
})
it('loads existing version-1 logs with the unused read mark', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    Object.assign(await tx.doc(Messages, ROOT_CONVERSATION_ID), { readUpTo: 7 })
  }, context)
  await f.opened.close()
  await f.open()
  await f.send('user', 'Still loadable')
  expect((await f.log())!.messages).toMatchObject([{ text: 'Still loadable' }])
})
it('bounds the log and exposes no user posting action', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    for (let id = 1; id <= 300; id++)
      log.messages.push({
        id,
        from: 1 as ConversationId,
        to: 2 as ConversationId,
        text: String(id),
        at: id,
        reply: false,
        state: 'delivered',
      })
    log.next = 301
  }, context)
  await f.send('user', 'The newest')
  expect((await f.log())!.messages).toHaveLength(300)
  expect((await f.log())!.messages[0].id).toBe(2)
  expect((await f.log())!.messages.at(-1)).toMatchObject({ id: 301, text: 'The newest' })
  expect(actions).not.toHaveProperty('post')
  expect(actions).not.toHaveProperty('read')
})
it('queues a busy recipient as follow-up, or steers its current run; @ultimate steers by default', async () => {
  // The fixture's sender, #1, is @ultimate unless the case hands that role to another conversation.
  const cases = [
    { extra: { steer: false }, ultimate: true, steer: false },
    { extra: { steer: true }, ultimate: false, steer: true },
    { extra: {}, ultimate: true, steer: true },
    { extra: {}, ultimate: false, steer: false },
  ]
  for (const { extra, ultimate, steer } of cases) {
    const f = await fixture()
    if (!ultimate)
      await f.opened.harness.commit(async (tx) => {
        ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = 999 as ConversationId
      }, context)
    await f.recipient.submit({ type: 'input', content: 'HOLD' }, context)
    await until(f.holding)
    await f.send(String(f.recipient.id), 'Busy message', extra)
    const page = await f.host.scanSubmissions(
      { conversationId: f.recipient.id },
      100,
      undefined,
      context,
    )
    expect(page.items.find((s) => s.requestId === 'board:1')).toMatchObject({ status: 'queued' })
    expect(f.observed.some((t) => t.startsWith('Message from') && t.includes('Busy message'))).toBe(
      false,
    )
    f.hold.release()
    await until(async () => (await replies(f)).length === 1)
    expect(f.observed.some((t) => t.startsWith('Message from') && t.includes('Busy message'))).toBe(
      true,
    )
    const view = await f.recipient.context(context)
    expect(view.entries.find((e) => e.kind === 'board.message')?.data).toMatchObject({
      delivery: steer ? 'steer' : 'followUp',
    })
    const delivered = f.observed.findIndex(
      (t) => t.startsWith('Message from') && t.includes('Busy message'),
    )
    const released = f.observed.indexOf('released')
    expect(steer ? released === -1 : released < delivered).toBe(true)
  }
})
it('expires a steer that reaches its recipient only after its run ended, and tells the sender', async () => {
  // RevenueHunt #766889/769585: a coordinator's correction queued while its worker wrote its final report started the
  // worker's next run after the report, and the worker began undoing its own committed work.
  for (const reply of [true, false]) {
    const f = await fixture()
    await f.recipient.submit({ type: 'input', content: 'ANSWERHOLD' }, context)
    await until(f.holding)
    await f.send(`#${f.recipient.id}`, 'Late correction', { steer: true, reply })
    await until(
      async () =>
        (await f.opened.harness.snapshot(InboxDoc, f.recipient.id, context))!.items.length === 1,
    )
    f.hold.release()
    await until(async () => (await replies(f)).length === 1)
    await f.opened.harness.waitForIdle(context)
    expect(
      f.observed.some((t) => t.startsWith('Message from') && t.includes('Late correction')),
    ).toBe(false)
    const view = await f.recipient.context(context)
    expect(view.entries.filter((e) => e.kind === 'board.message')).toEqual([])
    expect(view.entries.filter((e) => e.kind === 'pi.assistant')).toHaveLength(1)
    expect((await f.log())!.messages[0]).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('the run this steer was meant for ended'),
    })
    expect((await replies(f))[0].data).toMatchObject({ re: 1, failed: true, echo: true })
  }
})
it('expires a steer left queued behind the input that starts the next run', async () => {
  const f = await fixture()
  await f.recipient.submit({ type: 'input', content: 'ANSWERHOLD' }, context)
  await until(f.holding)
  await f.recipient.submit({ type: 'input', content: 'HOLD', whenBusy: 'steer' }, context)
  await f.send(`#${f.recipient.id}`, 'Late correction', { steer: true, reply: false })
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.recipient.id, context))!.items.length === 2,
  )
  const answering = f.hold
  f.holdAgain()
  answering.release()
  await until(f.holding)
  f.hold.release()
  await until(async () => (await replies(f)).length === 1)
  await f.opened.harness.waitForIdle(context)
  expect(
    f.observed.some((t) => t.startsWith('Message from') && t.includes('Late correction')),
  ).toBe(false)
  expect((await f.log())!.messages[0]).toMatchObject({ state: 'failed' })
})
it('expires a steer whose run failed when the recipient next takes input', async () => {
  // A failed run keeps its queued inputs; the steer meant for it is refused at the boundary that places them.
  const f = await fixture()
  await f.recipient.submit({ type: 'input', content: 'FAILHOLD' }, context)
  await until(f.holding)
  await f.recipient.submit(
    { type: 'input', content: 'Kept follow-up', whenBusy: 'followUp' },
    context,
  )
  await f.send(`#${f.recipient.id}`, 'Late correction', { steer: true, reply: false })
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.recipient.id, context))!.items.length === 2,
  )
  f.hold.release()
  await until(
    async () =>
      (await f.opened.harness.snapshot(LiveDoc, f.recipient.id, context))?.runFailure !== undefined,
  )
  await (await f.recipient.submit({ type: 'input', content: 'Next' }, context)).wait(context)
  await until(async () => (await f.log())!.messages[0].state === 'failed')
  expect((await f.log())!.messages[0].error).toContain('Not delivered')
  const userInputs = (await f.recipient.context(context)).entries.flatMap((e) =>
    e.model?.[0]?.role === 'user' ? [JSON.stringify(e.model[0].content)] : [],
  )
  expect(userInputs.some((t) => t.includes('Kept follow-up'))).toBe(true)
  expect(userInputs.some((t) => t.includes('Late correction'))).toBe(false)
})
it("resends an expired steer as an ordinary message, not as @ultimate's routed answer", async () => {
  // Review of this change: the failure notice counted as the branch's own output, so @ultimate's resend was routed
  // one-way and ended its run.
  const f = await fixture()
  f.resendExpired()
  const b = await branched(f)
  await b.branch.submit({ type: 'input', content: 'ANSWERHOLD' }, context)
  await until(f.holding)
  await f.send(`#${b.id}`, 'Late correction', { steer: true })
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, b.id as ConversationId, context))!.items.length ===
      1,
  )
  f.hold.release()
  await until(async () =>
    (await f.log())!.messages.some((m) => m.from === 1 && m.text === 'Resent correction'),
  )
  await b.settled()
  const resent = (await f.log())!.messages.find((m) => m.text === 'Resent correction')!
  expect([resent.reply, resent.routed]).toEqual([true, undefined])
})
it('delivers one answer to several messages once, and closes each', async () => {
  // #590386 answered messages 434, 435 and 436 in one run; its answer reached @ultimate three times
  // (#574726/590616, /590626, /590637), and @ultimate answered each.
  const f = await fixture()
  await f.recipient.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  // Pi places one steer per tool round: the first two keep the run going, so one final answer settles all three.
  for (const text of ['First\nHOLD', 'Second\nHOLD', 'Third'])
    await f.send(String(f.recipient.id), text, { reply: true, steer: true })
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.recipient.id, context))!.items.length === 3,
  )
  f.hold.release()
  await until(async () =>
    (await f.log())!.messages.every((m) => m.from !== 1 || m.state === 'answered'),
  )
  await f.opened.harness.waitForIdle(context)
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      (t) => t.record.kind !== 'board.delivery',
    ),
  )
  const log = (await f.log())!.messages
  expect(log.filter((m) => m.from === 1).map((m) => m.state)).toEqual([
    'answered',
    'answered',
    'answered',
  ])
  expect(log.filter((m) => m.from === f.recipient.id)).toHaveLength(1)
  expect(await replies(f)).toHaveLength(1)
})
it('replies once to two requests from the same local asker delegated in one run', async () => {
  const f = await fixture()
  const send = (text: string) =>
    sendMessage(f.host, f.recipient.id, { to: '#1', text, steer: true }, context)
  const first = await send('First\nHOLD')
  await until(f.holding)
  const firstHold = f.hold
  const second = await send('Second\nHOLD')
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, ROOT_CONVERSATION_ID, context))!.items.length ===
      1,
  )
  f.holdAgain()
  firstHold.release()
  await until(f.holding)
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A1'), context)
  const owners = (await f.opened.harness.snapshot(Serving, ROOT_CONVERSATION_ID, context))!.owners
  expect(Object.keys(owners).map(Number)).toEqual([first, second])
  f.hold.release()
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      ({ record }) => !['board.delivery', 'board.route'].includes(record.kind),
    ),
  )
  expect(
    (await f.log())!.messages.filter((m) => m.id === first || m.id === second).map((m) => m.state),
  ).toEqual(['answered', 'answered'])
  const received = (await f.recipient.context(context)).entries.filter(
    (entry) => entry.kind === 'board.reply',
  )
  expect(received).toHaveLength(1)
})

async function codemodeFixture() {
  const home = await temp('ultimate-messages-actions-')
  homes.push(home)
  await mkdir(join(home, 'extensions/messages'), { recursive: true })
  await mkdir(join(home, 'extensions/codemode'), { recursive: true })
  await mkdir(join(home, 'web'))
  await linkDependencies(home)
  await writeFile(
    join(home, 'extensions/messages/server.ts'),
    `export { default, actions, docs } from ${JSON.stringify(resolve('extensions/messages/server.ts'))}`,
  )
  await writeFile(
    join(home, 'extensions/codemode/server.ts'),
    `export { default, docs } from ${JSON.stringify(resolve('extensions/codemode/server.ts'))}`,
  )
  // Messages needs the core's subagents and workspaces; stand-ins with no standing agents and no worktrees.
  await mkdir(join(home, 'extensions/core-stand-ins'), { recursive: true })
  await writeFile(
    join(home, 'extensions/core-stand-ins/server.ts'),
    `import { ConversationsApi } from ${JSON.stringify(resolve('extensions/conversations/api.ts'))}
import { SubagentsApi } from ${JSON.stringify(resolve('extensions/subagents/api.ts'))}
import { WorkspacesApi } from ${JSON.stringify(resolve('extensions/workspaces/api.ts'))}
import { landingPending, pendingLandingCards, Workspaces } from ${JSON.stringify(resolve('extensions/workspaces/workspaces.ts'))}
export default (host) => {
  host.implement(SubagentsApi, { residents: async () => [] })
  host.implement(WorkspacesApi, { doc: Workspaces, landingPending, pendingLandingCards, settleLanded: async () => {}, get: async () => undefined })
  host.implement(ConversationsApi, { concludedIn: async () => new Set() })
  return { name: 'core-stand-ins' }
}
`,
  )
  await writeFile(
    join(home, 'vite.config.ts'),
    "import { defineConfig } from 'vite-plus'; export default defineConfig({ root: 'web', optimizeDeps: { noDiscovery: true } })",
  )
  await writeFile(join(home, 'web/index.html'), '<html>Messages actions</html>')
  return fauxServer({
    home: join(home, 'state'),
    ultimateRoot: home,
    projectRoot: home,
    userHome: home,
    faux: fauxProvider(),
    port: 0,
  })
}
it('keeps sequential and parallel message calls distinct within one codemode script; ask only directly', async () => {
  const server = await codemodeFixture()
  try {
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = server.root.id
    }, context)
    const other = await server.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const to = `#${other.id}`
    const questions = [{ text: 'Go?', kind: 'confirm' }]
    server.host.faux!.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            'codemode',
            {
              code: `
          await tools.message({to: '${to}', text: 'Sequential 1', reply: false});
          await tools.message({to: '${to}', text: 'Sequential 2', reply: false});
          await Promise.all([
            tools.message({to: '${to}', text: 'Parallel 1', reply: false}),
            tools.message({to: '${to}', text: 'Parallel 2', reply: false})
          ]);
          return await tools.ask({text: 'Scripted', questions: ${JSON.stringify(questions)}}).catch((e) => e.message);
        `,
            },
            { id: 'script' },
          ),
        ],
        { stopReason: 'toolUse' },
      ),
      fauxAssistantMessage([fauxToolCall('ask', { text: 'Direct', questions }, { id: 'm' })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage('Complete'),
    ])
    await (
      await server.root.submit({ type: 'input', content: 'Send four messages' }, context)
    ).wait(context)
    const log = await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)
    expect(log?.messages.map((m) => m.text).toSorted()).toEqual([
      'Direct',
      'Parallel 1',
      'Parallel 2',
      'Sequential 1',
      'Sequential 2',
    ])
    expect(new Set(log?.messages.map((m) => m.id)).size).toBe(5)
    // Each message records the call that sent it: the script's nested call, or the direct call's own id.
    expect(log?.messages.slice(0, 2).map((m) => [m.text, m.call])).toEqual([
      ['Sequential 1', 'script/c1'],
      ['Sequential 2', 'script/c2'],
    ])
    expect(
      log?.messages
        .slice(2, 4)
        .map((m) => m.call)
        .toSorted(),
    ).toEqual(['script/c3', 'script/c4'])
    expect(log?.messages.at(-1)).toMatchObject({ text: 'Direct', call: 'm', to: 'user' })
    // Questions are recorded by call too, so the reel finds them once the log is trimmed.
    expect((await server.harness.snapshot(AskedCalls, server.root.id, context))?.calls).toEqual([
      'm',
    ])
    // A script cannot end the run, so ask is refused there; the direct ask ended it, before 'Complete'.
    const view = await server.root.context(context)
    expect(JSON.stringify(view.entries)).toContain('call it directly, not from a script')
    expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
  } finally {
    await server.vite.watcher.close()
    await server.close()
  }
})
it('replays interrupted sends once, both before and after memoizing the message id', async () => {
  for (const afterMemo of [false, true]) {
    const sendGate = { gate: gate(), afterMemo, entered: false }
    const f = await fixture(undefined, sendGate)
    await f.opened.root.submit(
      { type: 'input', content: 'SEND {"to":"user","text":"One item"}' },
      context,
    )
    await until(() => sendGate.entered)
    expect((await f.log())!.messages).toHaveLength(1)
    await f.opened.close()
    await f.open()
    sendGate.gate.release()
    await f.opened.root.waitForIdle(context)
    expect((await f.log())!.messages).toMatchObject([{ id: 1, to: 'user', text: 'One item' }])
    expect((await f.log())!.next).toBe(2)
    const view = await f.opened.root.context(context)
    const result = view.entries.findLast((e) => e.kind === 'pi.tool-result')!
    expect(JSON.stringify(result)).toContain('Asked as message 1.')
  }
})
it.each([false, true])(
  'replays a branch interrupted around memoization (afterMemo: %s)',
  async (afterMemo) => {
    const pause = {
      gate: gate(),
      afterMemo,
      entered: false,
      taskId: undefined as TaskId | undefined,
    }
    const f = await fixture(undefined, pause)
    const tool = (await f.opened.root.agent(context)).deferred.find(
      (candidate) => candidate.name === 'branch',
    )!
    await f.opened.harness.commit(async (tx) => {
      ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots = [1 as ConversationId]
      await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
    }, context)
    await f.opened.root.submit(
      {
        type: 'input',
        content: 'BRANCH ' + JSON.stringify({ prompt: 'Explore durably', isolated: false }),
      },
      context,
    )
    await until(() => pause.entered || f.observed.length > 1)
    expect(f.observed).toEqual([expect.stringContaining('BRANCH ')])
    expect(pause.entered).toBe(true)
    const branches = async () => {
      const conversations = await f.opened.harness.commit(
        (tx) => tx.scanConversations({}, 100),
        context,
      )
      const ids = []
      for (const conversation of conversations.items) {
        if (
          (await f.opened.harness.snapshot(Branch, conversation.id, context))?.branch?.intent ===
          'Explore durably'
        )
          ids.push(conversation.id)
      }
      return ids
    }
    const created = await branches()
    expect(created).toHaveLength(1)
    expect(pause.taskId).toBeDefined()
    const receipt = await f.opened.harness.snapshot(BranchReceipts, pause.taskId!, context)
    expect(Object.values(receipt!.branches)).toEqual(created)
    expect((await f.log())?.messages ?? []).toHaveLength(0)
    await f.opened.close()
    await f.open()
    pause.gate.release()
    await until(async () => (await replies(f)).length === 1)
    expect(await branches()).toEqual(created)
    await f.opened.root.waitForIdle(context)
    expect(await f.opened.harness.snapshot(BranchReceipts, pause.taskId!, context)).toBeUndefined()
    expect((await f.log())!.messages.filter((message) => message.to === created[0])).toMatchObject([
      { from: 1, text: 'Explore durably' },
    ])
    expect(
      (await f.log())!.messages.filter(
        (message) => message.from === created[0] && message.re !== undefined,
      ),
    ).toHaveLength(1)
  },
)
const png = (n: number) => ({
  type: 'image' as const,
  mimeType: 'image/png',
  data: `iVBORw0KGgo${n}AAAA`,
})
async function submitWithImages(
  f: Awaited<ReturnType<typeof fixture>>,
  text: string,
  count: number,
) {
  const submission = await f.opened.root.submit(
    {
      type: 'input',
      content: [{ type: 'text', text }, ...Array.from({ length: count }, (_, i) => png(i))],
    },
    context,
  )
  await submission.wait(context)
  return (await submission.status(context)).entry!
}
async function placed(f: Awaited<ReturnType<typeof fixture>>, id: number, message: number) {
  const view = await (await f.opened.harness.conversation(id as ConversationId, context))!.context(
    context,
  )
  const entry = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id: number }).id === message,
  )
  return entry
}
const imagesIn = (entry: { model?: readonly { content: unknown }[] } | undefined) => {
  const content = entry?.model?.[0]?.content
  return Array.isArray(content) ? content.filter((p) => p.type === 'image') : []
}
it('forwards images from the sender to a message recipient, by latest in this turn or entry id', async () => {
  const f = await fixture()
  const to = `#${f.recipient.id}`
  await submitWithImages(f, `SEND ${JSON.stringify({ to, text: 'See this', images: 'latest' })}`, 2)
  await until(async () => (await f.log())!.messages[0]?.state === 'answered')
  const first = (await f.log())!.messages[0]
  expect(first.images).toMatchObject({ count: 2 })
  const entry = await placed(f, f.recipient.id, first.id)
  expect(entry?.data).toMatchObject({ images: 2 })
  expect(imagesIn(entry)).toEqual([png(0), png(1)])
  // A later input without images (a branch for an unrelated request once carried an old screenshot this way):
  // `latest` is refused, its error names the entry with the older images, and only that id forwards them.
  await f.send(to, 'Again', { images: 'latest' })
  expect(f.observed.join('\n')).toContain(
    `found no images in this turn (your current input and the tool results since); entry ${first.images!.entry} has images: pass images: ${first.images!.entry}`,
  )
  await f.send(to, 'By id', { images: first.images!.entry })
  await until(async () => (await f.log())!.messages.filter((m) => m.images).length === 2)
  const messages = (await f.log())!.messages
  expect(messages.map((m) => m.text)).not.toContain('Again')
  const byId = messages.find((m) => m.text === 'By id')!
  await until(async () => (await placed(f, f.recipient.id, byId.id)) !== undefined)
  expect(imagesIn(await placed(f, f.recipient.id, byId.id))).toEqual([png(0), png(1)])
})
it('refuses image references that do not resolve or exceed the limits', async () => {
  const f = await fixture()
  const to = `#${f.recipient.id}`
  await f.send(to, 'None yet', { images: 'latest' })
  expect(f.observed.join('\n')).toContain(
    'found no images in this turn (your current input and the tool results since); no earlier entry has images either',
  )
  await f.send(to, 'Missing', { images: 99999 })
  expect(f.observed.join('\n')).toContain('entry 99999 is not in this conversation')
  const plain = await submitWithImages(f, 'plain', 0)
  await f.send(to, 'Plain', { images: plain })
  expect(f.observed.join('\n')).toContain(`entry ${plain} has no images`)
  await submitWithImages(f, `SEND ${JSON.stringify({ to, text: 'Too many', images: 'latest' })}`, 5)
  expect(f.observed.join('\n')).toContain('has 5 images; at most 4 go along')
  expect((await f.log())?.messages ?? []).toHaveLength(0)
})
it("lets @ultimate's message to the user carry its images", async () => {
  const f = await fixture()
  const shot = await submitWithImages(
    f,
    `SEND ${JSON.stringify({ to: 'user', text: 'Look', images: 'latest' })}`,
    1,
  )
  expect((await f.log())!.messages).toMatchObject([
    { from: 1, to: 'user', text: 'Look', images: { entry: shot, count: 1 } },
  ])
})
const result = (images: object[]) => [
  {
    role: 'toolResult',
    toolCallId: 'shot',
    toolName: 'screenshot',
    content: [{ type: 'text', text: 'PNG' }, ...images],
    isError: false,
    timestamp: Date.now(),
  },
]
it("forwards tool-result images by id, not an earlier turn's as latest, and checks every image", async () => {
  const f = await fixture()
  const to = `#${f.recipient.id}`
  const write = (model: object[]) =>
    f.opened.harness.commit(
      async (tx) =>
        (await tx.appendEntry(ROOT_CONVERSATION_ID, { kind: 'test.entry', model } as never)).id,
      context,
    )
  const shot = await write(result([png(7)]))
  // The screenshot came before this input, in an earlier turn: latest refuses it, its id forwards it.
  await f.send(to, 'Stale', { images: 'latest' })
  expect(f.observed.join('\n')).toContain(`entry ${shot} has images: pass images: ${shot}`)
  await f.send(to, 'Screenshot', { images: shot })
  // The reply reaches the sender before the next send, so it does not steer into that send's run.
  await until(async () => (await f.log())?.messages[1]?.state === 'delivered')
  const message = (await f.log())!.messages[0]
  expect(message.images).toEqual({ entry: shot, count: 1 })
  expect(imagesIn(await placed(f, f.recipient.id, message.id))).toEqual([png(7)])
  const big = 'A'.repeat(Math.ceil(((2 * 1024 * 1024 + 3) / 3) * 4))
  const oversized = await write(result([{ type: 'image', mimeType: 'image/png', data: big }]))
  await f.send(to, 'Big', { images: oversized })
  const svg = await write(result([{ type: 'image', mimeType: 'image/svg+xml', data: 'AAAA' }]))
  await f.send(to, 'Svg', { images: svg })
  expect(f.observed.join('\n')).toContain(
    `entry ${oversized} has an unsupported image or one over 2 MiB`,
  )
  expect(f.observed.join('\n')).toContain(`entry ${svg} has an unsupported image or one over 2 MiB`)
  // Another conversation's entry is not this sender's to forward.
  const elsewhere = await f.opened.harness.commit(
    async (tx) =>
      (
        await tx.appendEntry(f.recipient.id, {
          kind: 'test.entry',
          model: result([png(1)]),
        } as never)
      ).id,
    context,
  )
  await f.send(to, 'Elsewhere', { images: elsewhere })
  expect(f.observed.join('\n')).toContain(`entry ${elsewhere} is not in this conversation`)
  expect((await f.log())!.messages.filter((m) => m.from === 1)).toHaveLength(1)
})
async function enableBranch(f: Awaited<ReturnType<typeof fixture>>) {
  const tool = (await f.opened.root.agent(context)).deferred.find(
    (candidate) => candidate.name === 'branch',
  )
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots = [1 as ConversationId]
    if (tool) await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
  }, context)
}
async function branched(f: Awaited<ReturnType<typeof fixture>>, prompt = 'Explore') {
  await enableBranch(f)
  await f.opened.root.submit(
    { type: 'input', content: 'BRANCH ' + JSON.stringify({ prompt, isolated: false }) },
    context,
  )
  const before = (await replies(f)).length
  await until(async () => (await replies(f)).length === before + 1)
  await f.opened.root.waitForIdle(context)
  const id = (await f.log())!.messages.findLast((m) => m.from === 1 && m.to !== 'user')!
    .to as number
  const branch = (await f.opened.harness.conversation(id as ConversationId, context))!
  await branch.waitForIdle(context)
  const from = async () => (await f.log())!.messages.filter((m) => m.from === id)
  // Routing runs in background tasks, which idle waits skip: absence holds only once they settled.
  const settled = async () => {
    await f.opened.harness.waitForIdle(context)
    await until(async () =>
      (await f.opened.harness.inspect(context)).tasks.every(
        (t) => t.record.kind !== 'board.route' && t.record.kind !== 'board.delivery',
      ),
    )
  }
  const later = async (content: string) => {
    await (
      await branch.submit(
        { type: 'input', content, entry: { kind: 'test.wake', data: {} } },
        context,
      )
    ).wait(context)
    await settled()
  }
  await settled()
  return { id, branch, from, later, settled }
}
it("applies the coordinator definition's denied tools to a new branch, for the model and for scripts", async () => {
  const f = await fixture()
  const coordinator = join(f.host.ultimateRoot, 'agents/coordinator.md')
  await writeFile(
    coordinator,
    (await readFile(coordinator, 'utf8')).replace('---\n', '---\ndenyTools: [hold]\n'),
  )
  expect((await f.opened.root.agent(context)).tools.map((tool) => tool.name)).toContain('hold')
  const b = await branched(f)
  const agent = await b.branch.agent(context)
  expect(agent.tools.map((tool) => tool.name)).toContain('message')
  expect(agent.tools.map((tool) => tool.name)).not.toContain('hold')
  expect(agent.callable.map((tool) => tool.name)).not.toContain('hold')
})
it('lets a branch ask the user directly and leaves passive question and answer notes for @ultimate', async () => {
  const f = await fixture()
  const b = await branched(f)
  const entries = async (kind: string) => {
    const view = await f.opened.root.context(context)
    const found = view.entries.filter((entry) => entry.kind === kind)
    return found
  }
  const before = await f.opened.root.context(context)
  const generations = before.entries.filter((entry) => entry.kind === 'pi.assistant').length
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Choose the implementation',
        questions: [{ text: 'Use the smaller change?', kind: 'confirm' }],
      }),
  )
  const question = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  expect(question).toMatchObject({
    reply: true,
    state: 'delivered',
    questions: [{ kind: 'confirm' }],
  })
  await until(async () => (await entries('board.asked')).length === 1)
  const [asked] = await entries('board.asked')
  expect(asked.data).toMatchObject({ message: question.id, from: b.id })
  expect(asked.input).not.toBe(true)
  expect(JSON.stringify(asked.model)).toContain('Use the smaller change?')
  expect(
    (await f.opened.harness.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run,
  ).toBeUndefined()
  const after = await f.opened.root.context(context)
  expect(after.entries.filter((entry) => entry.kind === 'pi.assistant')).toHaveLength(generations)

  const text = 'Q: Use the smaller change?\nA: Yes'
  await f.service().answer(question.id, text, context)
  await until(async () => (await entries('board.answered')).length === 1)
  await b.settled()
  const [answered] = await entries('board.answered')
  expect(answered.data).toMatchObject({ message: question.id, from: b.id })
  expect(answered.input).not.toBe(true)
  expect(JSON.stringify(answered.model)).toContain('A: Yes')
  const reply = (await f.log())!.messages.find((m) => m.from === 'user' && m.re === question.id)!
  expect(reply).toMatchObject({ to: b.id, text, state: 'answered', entry: expect.any(Number) })
  expect(f.observed).toContainEqual(
    expect.stringContaining(`Message from user:\nAnswer to message ${question.id}:\n${text}`),
  )
  // A card answer is a decision @ultimate acts on (a dream branch stalled when it arrived as a note).
  const toStarter = (await b.from()).filter((m) => m.to === 1 && m.text.includes('A: Yes'))
  expect(toStarter).toEqual([expect.objectContaining({ report: true })])
  await until(
    async () =>
      (await entries('pi.assistant')).length > generations &&
      (await f.opened.harness.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run === undefined,
  )
  expect(f.observed).toContainEqual(expect.stringContaining('A: Yes'))
  expect(await entries('board.asked')).toHaveLength(1)
  expect(await entries('board.answered')).toHaveLength(1)
})
it("keeps the user's answer answered when the branch's run on it ends with a provider error", async () => {
  const f = await fixture()
  f.provided.set('subagents.failures', { holds: (reason: string) => reason === 'model_error' })
  const b = await branched(f)
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Pick one',
        questions: [{ text: 'A?', kind: 'confirm' }],
      }),
  )
  const question = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  await f.service().answer(question.id, 'Q: A?\nA: Yes PROVIDERERROR', context)
  await b.settled()
  await b.later('Continue after the provider error')
  const messages = (await f.log())!.messages
  expect(messages.find((m) => m.from === 'user' && m.re === question.id)).toMatchObject({
    state: 'answered',
  })
  expect(messages.filter((m) => m.from === b.id && m.to === 'user')).toEqual([
    expect.objectContaining({ id: question.id, state: 'answered' }),
  ])
})
it('points a branch question and its answer at the standing agent that started the branch', async () => {
  const f = await fixture()
  const b = await branched(f)
  const triage = f.recipient
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).triage = triage.id
    ;(await tx.doc(Started, b.id as ConversationId)).by = triage.id
  }, context)
  const kinds = async (id: ConversationId) =>
    (await (await f.opened.harness.conversation(id, context))!.context(context)).entries.map(
      (entry) => entry.kind,
    )
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Pick one',
        questions: [{ text: 'A?', kind: 'confirm' }],
      }),
  )
  const question = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  await f.service().answer(question.id, 'Q: A?\nA: Yes', context)
  await until(async () => (await kinds(triage.id)).includes('board.answered'))
  expect(await kinds(triage.id)).toContain('board.asked')
  expect(await kinds(ROOT_CONVERSATION_ID)).not.toContain('board.asked')
  expect(await kinds(ROOT_CONVERSATION_ID)).not.toContain('board.answered')
})
it('forwards images into a new branch with its prompt', async () => {
  const f = await fixture()
  const tool = (await f.opened.root.agent(context)).deferred.find((t) => t.name === 'branch')!
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots = [1 as ConversationId]
    await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
  }, context)
  await submitWithImages(
    f,
    'BRANCH ' + JSON.stringify({ prompt: 'Fix this card', isolated: false, images: 'latest' }),
    1,
  )
  await until(async () => (await replies(f)).length === 1)
  const message = (await f.log())!.messages[0]
  expect(message.images?.count).toBe(1)
  const entry = await placed(f, message.to as number, message.id)
  expect(imagesIn(entry)).toEqual([png(0)])
})
it('creates nothing when a branch call fails on its images', async () => {
  const f = await fixture()
  await enableBranch(f)
  await (
    await f.opened.root.submit(
      {
        type: 'input',
        content:
          'BRANCH ' +
          JSON.stringify({ prompt: 'Fix this card', isolated: false, images: 'latest' }),
      },
      context,
    )
  ).wait(context)
  await f.opened.root.waitForIdle(context)
  const view = await f.opened.root.context(context)
  expect(JSON.stringify(view.entries.findLast((e) => e.kind === 'pi.tool-result'))).toContain(
    'found no images in this turn',
  )
  expect(view.entries.filter((e) => e.kind === 'lineage.branched')).toEqual([])
  const conversations = await f.opened.harness.commit(
    (tx) => tx.scanConversations({}, 100),
    context,
  )
  for (const conversation of conversations.items)
    expect(
      (await f.opened.harness.snapshot(Branch, conversation.id, context))?.branch,
    ).toBeUndefined()
  expect((await f.log())?.messages ?? []).toEqual([])
})
it("routes a branch's later final answer to its starter once, waking it when the branch stopped idle", async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.later('Landed abc123')
  await until(async () => (await b.from()).length === 2)
  await until(async () => (await f.log())!.messages.at(-1)?.answer !== undefined)
  await f.opened.root.waitForIdle(context)
  const [, routed] = await b.from()
  expect(routed).toMatchObject({ to: 1, text: 'Answer: Landed abc123', reply: false, report: true })
  const view = await f.opened.root.context(context)
  const input = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === routed.id,
  )
  expect([input?.data, input?.input]).toEqual([
    expect.objectContaining({ delivery: 'followUp' }),
    true,
  ])
  expect(f.observed).toContain(
    `Message from #${b.id}:\nAnswer: Landed abc123\nOne-way message: #${b.id} expects no answer, and your answer here is not sent to it. If it needs to hear from you, message it.`,
  )
  // A reopen replays nothing: the answer was routed exactly once.
  await f.opened.close()
  await f.open()
  await b.settled()
  expect(await b.from()).toHaveLength(2)
})
it("routes a branch's final answer as its report after it answered its starter's request mid-run", async () => {
  // ultimate-eval 20261115t1854 #106 replied to @ultimate's task and submitted in one round, then stopped later; its
  // landing card promised a report, and the final answer went nowhere, so @ultimate slept for 9 minutes.
  const f = await fixture()
  const started = branched(f, 'Build it, REPLYTHENWORK')
  await until(f.holding)
  f.hold.release()
  const b = await started
  expect((await b.from()).filter((m) => m.to === 1).map((m) => [m.text, m.re, m.report])).toEqual([
    ['Built; landing follows', 1, undefined],
    ['Done', undefined, true],
  ])
})
it("leaves a branch's final answer as a note while its work is under way", async () => {
  const f = await fixture()
  const b = await branched(f)
  // The branch has a submission in the lander's queue: its answer is an update, not a report.
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.push({
      conversationId: b.id,
    } as never)
  }, context)
  await b.later('Submitted; waiting on the lander')
  await until(async () => (await b.from()).length === 2)
  const [, routed] = await b.from()
  expect(routed).toMatchObject({ reply: false })
  expect(routed.report).toBeUndefined()
  const view = await f.opened.root.context(context)
  const note = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === routed.id,
  )
  expect([note?.data, note?.input]).toEqual([
    expect.objectContaining({ delivery: 'note' }),
    undefined,
  ])
  expect(view.entries.filter((e) => e.id > note!.id && e.kind === 'pi.assistant')).toHaveLength(0)
})
it('leaves the final answer of a branch its landing concluded as a note, since the landing woke the starter', async () => {
  const f = await fixture()
  const b = await branched(f)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [b.id]
  }, context)
  // Its answer is routed after the lander concluded it: the starter already woke with the landing card.
  await b.later('Done')
  await until(async () => (await b.from()).length === 2)
  const [, routed] = await b.from()
  expect(routed).toMatchObject({ reply: false })
  expect(routed.report).toBeUndefined()
})
it("leaves a branch's answer as a note while a subagent's report is still on its way", async () => {
  const f = await fixture()
  const b = await branched(f)
  // The child answered, but its report is not yet an input of the branch (#431701's gap), and it is older than
  // 120 reports that finished since (#433005).
  const pending = await f.opened.harness.commit(
    (tx) =>
      tx.createTask(
        reporter,
        { delivered: false },
        {
          conversationId: b.id as ConversationId,
          ownership: { kind: 'conversation' },
          background: true,
        },
      ),
    context,
  )
  await f.opened.harness.commit(async (tx) => {
    for (let i = 0; i < 120; i++)
      await tx.createTask(
        reporter,
        { delivered: true },
        {
          conversationId: b.id as ConversationId,
          ownership: { kind: 'conversation' },
          background: true,
        },
      )
  }, context)
  // Only the undelivered report stays live, asleep.
  await until(async () => {
    const live = (await f.opened.harness.inspect(context)).tasks.filter(
      ({ record }) => record.kind === reporter.definition.name,
    )
    return live.length === 1 && live[0].state.kind === 'sleeping'
  })
  await b.later('Waiting on the scout')
  await until(async () => (await b.from()).length === 2)
  expect((await b.from())[1].report).toBeUndefined()
  await f.opened.harness.abortTask(pending, context)
})
it("lets the judge leave a branch's back-and-forth with the user as a note, and reports when it cannot judge", async () => {
  // The user talked with a branch in its conversation; each answer woke @ultimate for a turn that did nothing.
  const f = await fixture()
  const b = await branched(f)
  const asked: JudgeState[] = []
  let verdict: () => Promise<number> = async () => 0.2
  f.provided.set(Judge.name, {
    ...asking,
    report: async (state) => {
      asked.push(state)
      return verdict()
    },
  } satisfies JudgeService)
  const delivered = async (id: number) =>
    (await f.opened.root.context(context)).entries.find(
      (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === id,
    )
  const judgements = async () =>
    (await f.opened.harness.snapshot(Judgements, b.id as ConversationId, context))?.answers
  const say = async (content: string) => {
    await (await b.branch.submit({ type: 'input', content }, context)).wait(context)
    await b.settled()
    const message = (await b.from()).findLast((m) => m.to === 1)!
    const answer = (await b.branch.context(context)).entries.findLast(
      (e) => e.kind === 'pi.assistant',
    )!.id
    return { message, answer, entry: await delivered(message.id) }
  }
  const generations = async () =>
    (await f.opened.root.context(context)).entries.filter((e) => e.kind === 'pi.assistant').length
  const before = await generations()

  const note = await say('What does + Legacy mean?')
  expect(note.message).toMatchObject({
    text: 'Answer: What does + Legacy mean?',
    reply: false,
    judged: { answer: note.answer, report: 0.2 },
  })
  expect(note.message.report).toBeUndefined()
  expect(asked.at(-1)).toEqual({
    branch_said_before: expect.stringMatching(/^Answer: Message from #1 \(@ultimate\):\nExplore/),
    inputs: [{ from: 'user typed in the branch', text: 'What does + Legacy mean?' }],
    final_answer: 'Answer: What does + Legacy mean?',
  })
  expect([note.entry?.data, note.entry?.input]).toEqual([
    expect.objectContaining({ delivery: 'note', judged: note.message.judged }),
    undefined,
  ])
  expect(await generations()).toBe(before)

  // A failed or malformed verdict (no key, a 402 pause, a bad score) must not swallow an answer the starter needed,
  // and a provider's error body stays out of the transcript.
  const wakes = async (content: string, error: string) => {
    const { message, answer, entry } = await say(content)
    expect(message).toMatchObject({ report: true, judged: { answer, error } })
    expect([entry?.data, entry?.input]).toEqual([
      expect.objectContaining({ delivery: 'followUp' }),
      true,
    ])
    expect((await judgements())?.[answer]).toEqual(message.judged)
  }
  verdict = async () => {
    throw new Error('TypeSafe 402')
  }
  await wakes('1a 2b, go', 'TypeSafe 402')
  verdict = async () => -1
  await wakes('ship it', 'invalid verdict')

  // A verdict that comes late holds back the branch's newer answer: both reach the starter in answer order.
  let releaseGo: ((p: number) => void) | undefined
  verdict = async () => new Promise<number>((done) => (releaseGo = done))
  await (await b.branch.submit({ type: 'input', content: 'go' }, context)).wait(context)
  await until(async () => releaseGo !== undefined)
  verdict = async () => 0.9
  await (await b.branch.submit({ type: 'input', content: 'hold' }, context)).wait(context)
  const sent = async (text: string) => (await b.from()).find((m) => m.text === `Answer: ${text}`)
  releaseGo!(0.95)
  await b.settled()
  const go = (await sent('go'))!
  const hold = (await sent('hold'))!
  expect([go.report, hold.report, go.id < hold.id]).toEqual([true, true, true])
  // A note the judge chose is never promoted into a report when the branch later answers another's question.
  verdict = async () => 0.1
  await say('chat')
  verdict = async () => 0.9
  await sendMessage(
    f.host,
    f.recipient.id,
    { to: `#${b.id}`, text: 'Which port?', reply: true },
    context,
  )
  await until(async () =>
    (await f.log())!.messages.some(
      (m) => m.from === b.id && m.to === f.recipient.id && m.text.includes('Which port?'),
    ),
  )
  await b.settled()
  expect((await b.from()).filter((m) => m.text === 'Answer: chat')).toEqual([
    expect.objectContaining({ judged: expect.objectContaining({ report: 0.1 }) }),
  ])

  // A reply that only answers a sibling's question while the judge weighs a result leaves that result a report.
  let releaseResult: ((p: number) => void) | undefined
  verdict = async () => new Promise<number>((done) => (releaseResult = done))
  await (await b.branch.submit({ type: 'input', content: 'result' }, context)).wait(context)
  await until(async () => releaseResult !== undefined)
  await sendMessage(
    f.host,
    f.recipient.id,
    { to: `#${b.id}`, text: 'Which host?', reply: true },
    context,
  )
  await until(async () =>
    (await f.log())!.messages.some(
      (m) => m.from === b.id && m.to === f.recipient.id && m.text.includes('Which host?'),
    ),
  )
  releaseResult!(0.9)
  await b.settled()
  expect((await sent('result'))!).toMatchObject({ report: true, judged: { report: 0.9 } })

  // A crash while Jev answers never asks it again: the restarted route reports without a verdict.
  const calls = asked.length
  let hung!: () => void
  const hanging = new Promise<void>((done) => (hung = done))
  verdict = async () => {
    hung()
    return new Promise<number>(() => {})
  }
  await b.branch.submit({ type: 'input', content: 'all done?' }, context)
  await hanging
  await f.opened.close()
  verdict = async () => 0
  await f.open()
  await until(async () => (await b.from()).at(-1)?.text === 'Answer: all done?')
  await f.opened.harness.waitForIdle(context)
  expect(asked).toHaveLength(calls + 1)
  expect((await b.from()).at(-1)).toMatchObject({ report: true, judged: { error: 'interrupted' } })
})
it("judges and sends a branch's answers in answer order, and a report judged while it is busy waits for its next report", async () => {
  const f = await fixture()
  const b = await branched(f)
  const pending: ((p: number) => void)[] = []
  f.provided.set(Judge.name, {
    ...asking,
    report: async () => new Promise<number>((done) => pending.push(done)),
  } satisfies JudgeService)
  const say = async (content: string) =>
    (await b.branch.submit({ type: 'input', content }, context)).wait(context)
  const sent = async (text: string) => (await b.from()).find((m) => m.text === `Answer: ${text}`)

  // The newer answer is not judged until the older one is sent, so verdicts cannot come back out of order.
  await say('nice')
  await until(async () => pending.length === 1)
  await say('result')
  const waitsOnOlderRoute = async () =>
    (await f.opened.harness.inspect(context)).tasks.some(
      (t) =>
        t.record.kind === 'board.route' &&
        t.record.conversationId === b.id &&
        t.record.state.status === 'waiting' &&
        t.record.state.on.length === 2,
    )
  await until(async () => pending.length === 2 || (await waitsOnOlderRoute()))
  expect(pending).toHaveLength(1)
  pending[0](0.1)
  await until(async () => pending.length === 2)
  pending[1](0.9)
  await b.settled()
  const [nice, newer] = [(await sent('nice'))!, (await sent('result'))!]
  expect([nice.report, newer.report, nice.id < newer.id]).toEqual([undefined, true, true])

  // A result judged while the branch answers a sibling goes as a note, and is promoted once that reply is sent.
  await say('late result')
  await until(async () => pending.length === 3)
  await sendMessage(f.host, f.recipient.id, { to: `#${b.id}`, text: 'HOLD', reply: true }, context)
  await until(f.holding)
  pending[2](0.9)
  await until(async () => (await sent('late result')) !== undefined)
  expect((await sent('late result'))!.report).toBeUndefined()
  f.hold.release()
  await b.settled()
  const toStarter = (await b.from()).filter((m) => m.to === 1)
  expect(toStarter.filter((m) => m.text === 'Answer: late result' && m.report)).toEqual([
    expect.objectContaining({ judged: expect.objectContaining({ report: 0.9 }) }),
  ])
})
it("places a branch's one-way message to its starter as a note", async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.later(
    'SEND ' + JSON.stringify({ to: '#1', text: 'Progress: scouts running', reply: false }),
  )
  const sent = (await b.from()).find((m) => m.text === 'Progress: scouts running')!
  const view = await f.opened.root.context(context)
  const note = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === sent.id,
  )
  expect(note?.data).toMatchObject({ delivery: 'note' })
  expect(note?.input).toBeUndefined()
})
it("routes @ultimate's final answer to a branch's reply back to the branch, once", async () => {
  // #468703 replied with its decisions; @ultimate's weigh-in, a final answer to that reply, stayed in its own transcript.
  const f = await fixture()
  const b = await branched(f, 'Explore, then WEIGH')
  await until(async () => (await f.log())!.messages.some((m) => m.from === 1 && m.routed))
  await b.settled()
  await b.branch.waitForIdle(context)
  await b.settled()
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const toBranch = (await f.log())!.messages.filter((m) => m.from === 1 && m.to === b.id)
  expect(toBranch.map((m) => [m.reply, m.routed])).toEqual([
    [true, undefined],
    [false, expect.any(Number)],
  ])
  expect(toBranch[1].text).toContain('Reply from')
  // The branch woke, and its answer to the routed weigh-in is an echo: a note to @ultimate.
  expect((await b.from()).map((m) => [m.re, m.report, m.echo])).toEqual([
    [1, undefined, undefined],
    [undefined, undefined, true],
  ])
})
it("ends @ultimate's run when it answers a branch's reply with a message, so no final answer reaches the user", async () => {
  // #1099431/1196271: @ultimate's weigh-in for #1195653 was a final answer, shown to the user in its transcript.
  const f = await fixture()
  const b = await branched(f, 'Explore, then MSGBACK')
  await f.opened.root.waitForIdle(context)
  await b.settled()
  await b.branch.waitForIdle(context)
  await b.settled()
  const toBranch = (await f.log())!.messages.filter((m) => m.from === 1 && m.to === b.id)
  expect(toBranch.map((m) => [m.reply, m.routed !== undefined, m.text])).toEqual([
    [true, false, expect.stringContaining('MSGBACK')],
    [false, true, 'Ask the user. My picks: 1a'],
  ])
  const view = await f.opened.root.context(context)
  const reply = view.entries.findLast((e) => e.kind === 'board.reply')!
  const answers = view.entries.filter(
    (e) => e.id > reply.id && e.kind === 'pi.assistant' && e.model?.[0]?.role === 'assistant',
  )
  expect(answers.map((e) => (e.model![0] as { stopReason: string }).stopReason)).toEqual([
    'toolUse',
  ])
  expect((await b.from()).at(-1)).toMatchObject({ echo: true })
})
it("leaves a branch's answer to @ultimate's routed answer as a note that does not wake @ultimate", async () => {
  // #590943/599476 "OK, holding quietly." woke @ultimate (#574726/599490), whose answer went down; the branch's
  // "Holding." (#590943/599498) woke @ultimate again (#574726/599502). It happened four times.
  const f = await fixture()
  const b = await branched(f)
  await b.later('OK, holding quietly. WEIGH')
  await f.opened.root.waitForIdle(context)
  await b.settled()
  await b.branch.waitForIdle(context)
  await b.settled()
  const [, report, echo] = await b.from()
  expect([report.report, echo?.echo, echo?.report]).toEqual([true, true, undefined])
  const view = await f.opened.root.context(context)
  const note = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === echo.id,
  )!
  expect([note.data, note.input]).toEqual([
    expect.objectContaining({ delivery: 'note' }),
    undefined,
  ])
  expect(view.entries.filter((e) => e.id > note.id && e.kind === 'pi.assistant')).toHaveLength(0)
})
async function branchWorkedOnRequest(f: Awaited<ReturnType<typeof fixture>>) {
  await enableBranch(f)
  const branch = 'BRANCH ' + JSON.stringify({ prompt: 'Build\nHOLD', isolated: false })
  await f.send('@scout', 'SEND ' + JSON.stringify({ to: '#1', text: branch }), { reply: false })
  await until(async () => (await f.log())!.messages.some((m) => m.from === 1 && m.re !== undefined))
  await f.opened.root.waitForIdle(context)
  await until(f.reactorsSettled)
  const log = (await f.log())!.messages
  const asked = log.find((m) => m.from === f.recipient.id && m.to === 1)!
  const id = log.find((m) => m.from === 1 && m.text.startsWith('Build'))!.to as ConversationId
  const toAsker = async () =>
    (await f.log())!.messages.filter((m) => m.from === 1 && m.to === f.recipient.id && m.re)
  return { asked, id, toAsker }
}
it('sends no failure notice for a concluded branch that reported', async () => {
  const f = await fixture()
  const { asked, id, toAsker } = await branchWorkedOnRequest(f)
  const before = await toAsker()
  await sendMessage(f.host, id, { to: '#1', text: 'Built', reply: false }, context, {
    report: true,
    note: false,
  })
  await until(f.reactorsSettled)
  await f.opened.root.waitForIdle(context)
  await conversationActions.conclude({ ids: [id] }, f.action())
  await until(f.reactorsSettled)
  await f.opened.harness.waitForIdle(context)
  expect(await toAsker()).toEqual(before)
  const { owners } = (await f.opened.harness.snapshot(Serving, ROOT_CONVERSATION_ID, context))!
  expect(owners[asked.id]).toBeUndefined()
})
it("does not count an expired steer's notice as the result a branch owes another agent", async () => {
  // Review of this change: tracked as the branch's pending output, the notice held off the "already reported" check
  // when the branch was concluded, and its settling told the asker that no result would come.
  const f = await fixture()
  const { asked, id } = await branchWorkedOnRequest(f)
  await until(f.holding)
  await sendMessage(
    f.host,
    ROOT_CONVERSATION_ID,
    { to: `#${id}`, text: 'Late correction', steer: true },
    context,
    {
      callId: 'late',
    },
  )
  await until(
    async () => (await f.opened.harness.snapshot(InboxDoc, id, context))!.items.length === 1,
  )
  const run = (await f.opened.harness.snapshot(LiveDoc, id, context))!.run!.taskId
  await f.opened.harness.abortTask(run, context)
  await f.opened.harness.waitForTask(run, context)
  f.holdAgain()
  await f.opened.root.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  const branch = (await f.opened.harness.conversation(id, context))!
  await branch.submit({ type: 'input', content: 'Next' }, context)
  await until(async () =>
    (await f.log())!.messages.some((m) => m.from === id && m.echo && m.state === 'failed'),
  )
  const notice = (await f.log())!.messages.find((m) => m.from === id && m.echo)!
  const submission = async () =>
    f.opened.harness.commit(
      (tx) => tx.submissionByRequest(ROOT_CONVERSATION_ID, `board-reply:${notice.id}`),
      context,
    )
  await until(async () => (await submission()) !== undefined)
  const { owners } = (await f.opened.harness.snapshot(Serving, ROOT_CONVERSATION_ID, context))!
  expect(owners[asked.id].pending).not.toContain((await submission())!.id)
  f.hold.release()
})
it('tells the asker a concluded branch that never reported ended without a result', async () => {
  const f = await fixture()
  const { asked, id, toAsker } = await branchWorkedOnRequest(f)
  await conversationActions.conclude({ ids: [id] }, f.action())
  await until(f.reactorsSettled)
  await f.opened.harness.waitForIdle(context)
  expect((await toAsker()).at(-1)).toMatchObject({
    state: 'failed',
    text: `Branch #${id}, which worked on your message ${asked.id}, was concluded without reporting to @ultimate; no result will come from it.`,
  })
})
it("sends @ultimate's answer to a branch it concluded to the agent whose request the branch worked on", async () => {
  // danielgriesser.com: @writer asked @ultimate for a briefing, got "I've started branch #14919", and the briefing,
  // @ultimate's answer to the branch's reply after concluding it (#13859/15161), reached no one.
  const f = await fixture()
  const tool = (await f.opened.root.agent(context)).deferred.find((t) => t.name === 'branch')!
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots = [1 as ConversationId]
    await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
  }, context)
  const branch = 'BRANCH ' + JSON.stringify({ prompt: 'Research STALL', isolated: false })
  await f.send('@scout', 'SEND ' + JSON.stringify({ to: '#1', text: branch }), { reply: false })
  await until(f.holding)
  const log = (await f.log())!.messages
  const asked = log.find((m) => m.from === f.recipient.id && m.to === 1)!
  const id = log.find((m) => m.from === 1 && m.text.startsWith('Research'))!.to as number
  // @ultimate's early answer settled the request already.
  expect(log.find((m) => m.re === asked.id)).toMatchObject({ from: 1, to: f.recipient.id })
  const reply = (await f.opened.root.context(context)).entries.findLast(
    (e) => e.kind === 'board.reply',
  )!
  expect(reply.model![0].content).toContain(
    `#${id} works on #${f.recipient.id}'s message ${asked.id}.`,
  )
  await conversationActions.conclude(
    { ids: [id] },
    { ...f.action(), conversationId: ROOT_CONVERSATION_ID },
  )
  f.hold.release()
  await until(async () =>
    (await f.log())!.messages.some((m) => m.from === 1 && m.to === f.recipient.id && m.routed),
  )
  expect((await f.log())!.messages.filter((m) => m.from === 1 && m.routed)).toEqual([
    expect.objectContaining({
      to: f.recipient.id,
      reply: false,
      text: `Result of #${id}, which worked on your message ${asked.id}:\n\nDone`,
    }),
  ])
})
it.each(['automations.fired', 'automations.finished'])(
  "sends @ultimate's answer to a run its automation woke (%s) to the agent whose request the automation served",
  async (kind) => {
    // ultimate-eval #53: @ultimate answered "I've started the A/B" to another Ultimate's request and made automation A8;
    // the result, written in the run A8's fire woke (#53/5281), reached no one.
    const f = await fixture()
    await f.send('@scout', 'SEND ' + JSON.stringify({ to: '#1', text: 'Run the A/B\nHOLD' }), {
      reply: false,
    })
    await until(f.holding)
    await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A8'), context)
    f.hold.release()
    const request = async () =>
      (await f.log())!.messages.find((m) => m.from === f.recipient.id && m.to === 1)
    // @ultimate's early answer ("started") settles the request.
    await until(async () => {
      const id = (await request())?.id
      return id !== undefined && (await f.log())!.messages.some((m) => m.re === id)
    })
    const asked = (await request())!
    const fired = (tellUser = false) =>
      f.opened.root.submit(
        {
          type: 'input',
          // It asks the user: that ask is the run's answer, and it reaches the asker too.
          content: `Automation A8 "ab done" fired: AB-DONE${tellUser ? ' TELLUSER' : ''}`,
          entry: {
            kind,
            data: {
              id: 'A8',
              name: 'ab done',
              text: 'AB-DONE',
            },
          },
        },
        context,
      )
    await (await fired(true)).wait(context)
    await until(async () =>
      (await f.log())!.messages.some((m) => m.from === 1 && m.to === f.recipient.id && m.routed),
    )
    await (await fired()).wait(context)
    await f.opened.root.waitForIdle(context)
    expect((await f.log())!.messages.filter((m) => m.from === 1 && m.routed)).toEqual([
      expect.objectContaining({
        to: f.recipient.id,
        reply: false,
        text: `Result of automation A8 "ab done", which worked on your message ${asked.id}:\n\nCorrection`,
      }),
    ])
  },
)
it.each([
  { concluded: false, delivery: 'steer', input: true, runs: 1 },
  { concluded: true, delivery: 'note', input: undefined, runs: 0 },
])(
  'delivers a result to its asker as a note only once the asker is concluded (concluded: $concluded)',
  async ({ concluded, delivery, input, runs }) => {
    // #71022 landed, then @ultimate's result for its earlier request woke it: it answered and stayed open.
    const f = await fixture()
    await f.send('@scout', 'SEND ' + JSON.stringify({ to: '#1', text: 'Run the A/B\nHOLD' }), {
      reply: false,
    })
    await until(f.holding)
    await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A8'), context)
    f.hold.release()
    await f.opened.root.waitForIdle(context)
    if (concluded)
      await f.opened.harness.commit(async (tx) => {
        ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [
          f.recipient.id,
        ]
      }, context)
    await (
      await f.opened.root.submit(
        {
          type: 'input',
          content: 'Automation A8 "ab done" fired: AB-DONE',
          entry: {
            kind: 'automations.fired',
            data: { id: 'A8', name: 'ab done', text: 'AB-DONE' },
          },
        },
        context,
      )
    ).wait(context)
    const routed = async () =>
      (await f.log())!.messages.find((m) => m.to === f.recipient.id && m.routed !== undefined)
    await until(async () => (await routed())?.state === 'delivered')
    await f.recipient.waitForIdle(context)
    const { id, text } = (await routed())!
    expect(text).toContain('Result of automation A8')
    const view = await f.recipient.context(context)
    const entry = view.entries.find(
      (e) => e.kind === 'board.message' && (e.data as { id?: number }).id === id,
    )!
    expect([entry.data, entry.input]).toEqual([expect.objectContaining({ delivery }), input])
    expect(view.entries.filter((e) => e.id > entry.id && e.kind === 'pi.assistant')).toHaveLength(
      runs,
    )
  },
)
it("routes the answer of a run an automation woke to the branches whose report the automation's creating run read", async () => {
  // #626775: @ultimate read the branch's reply, made check-back A3 and told it to hold; the branch held (an echo). A3's
  // run answered with the A/B result in prose, which reached no one, and the branch waited 44 minutes.
  const f = await fixture()
  const started = branched(f, 'Fixed it, STALL')
  await until(f.holding)
  const id = (await f.log())!.messages.findLast((m) => m.from === 1 && m.to !== 'user')!.to
  const created = await f.opened.harness.commit(
    (tx) => f.service().owed(tx, 1 as ConversationId),
    context,
  )
  expect(created).toEqual({ branches: [id] })
  f.hold.release()
  const b = await started
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const fired = async (branches?: ConversationId[]) => {
    await (
      await f.opened.root.submit(
        {
          type: 'input',
          content: 'Automation A3 "check-back" fired: AB-DONE',
          entry: {
            kind: 'automations.fired',
            data: {
              id: 'A3',
              name: 'check-back',
              text: 'AB-DONE',
              ...(branches ? { branches } : {}),
            },
          },
        },
        context,
      )
    ).wait(context)
    await f.opened.root.waitForIdle(context)
    await b.settled()
  }
  const routed = async () =>
    (await f.log())!.messages.filter((m) => m.from === 1 && m.to === b.id && m.routed)
  const before = (await routed()).length
  await fired(created.branches)
  expect((await routed()).slice(before).map((m) => m.text)).toEqual([
    'Answer: Automation A3 "check-back" fired: AB-DONE',
  ])
  // The branch's answer to it is an echo: it wakes no one, so nothing loops.
  await b.branch.waitForIdle(context)
  await b.settled()
  expect((await b.from()).at(-1)).toMatchObject({ echo: true })
  expect(await routed()).toHaveLength(before + 1)
  // A fire that carries no branches answers only where it was asked.
  await fired()
  expect(await routed()).toHaveLength(before + 1)
  // Once @ultimate has the last word with the branch, the branch no longer waits on it: a fire routes nothing.
  await f.send(`#${b.id}`, 'NOANSWER Here is the result already.', { reply: false })
  await b.settled()
  await fired(created.branches)
  expect(await routed()).toHaveLength(before + 1)
})
it("routes @ultimate's answer to a branch whose reply it read even when it messaged the user first", async () => {
  // omarchy-config #69721: @ultimate read #70136's assessment and only messaged the user; the run ended there, no
  // answer went down, and #70136 waited 35 minutes.
  const f = await fixture()
  const b = await branched(f, 'Explore, then TELLUSER')
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const log = (await f.log())!.messages
  expect(log.filter((m) => m.from === 1).map((m) => [m.to, m.routed !== undefined])).toEqual([
    [b.id, false],
    ['user', false],
    [b.id, true],
  ])
})
it("routes @ultimate's final answer to every branch whose reply shared its run", async () => {
  // omarchy-config: #45921's reply started @ultimate's run, #46397's steered into it 14 s later; the weigh-in reached
  // neither, and both branches waited on it.
  const f = await fixture()
  const a = await branched(f)
  const b = await branched(f)
  const ask = (to: number, text: string) =>
    sendMessage(f.host, 1 as ConversationId, { to: `#${to}`, text, reply: true }, context, {
      requestId: `ask:${to}`,
    })
  await ask(a.id, 'STALL')
  await until(f.holding)
  await ask(b.id, 'WEIGH')
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.length > 0,
  )
  f.hold.release()
  await until(
    async () => (await f.log())!.messages.filter((m) => m.from === 1 && m.routed).length === 2,
  )
  await b.settled()
  const routed = (await f.log())!.messages.filter((m) => m.from === 1 && m.routed)
  expect(new Set(routed.map((m) => m.to))).toEqual(new Set([a.id, b.id]))
  expect(routed[0].text).toContain(`answers #${a.id} and #${b.id} together`)
})
it("keeps @ultimate's run when its message answers only one of two branches whose replies woke it", async () => {
  // Review of 2e1582d: a message to one branch ended a run that also owed another branch its answer.
  const f = await fixture()
  const a = await branched(f)
  const b = await branched(f)
  const ask = (to: number, text: string) =>
    sendMessage(f.host, 1 as ConversationId, { to: `#${to}`, text, reply: true }, context, {
      requestId: `ask:${to}`,
    })
  await ask(a.id, 'STALL')
  await until(f.holding)
  const asked = await ask(b.id, 'MSGBACK WEIGH')
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.length > 0,
  )
  f.hold.release()
  await until(
    async () =>
      (await f.log())!.messages.filter((m) => m.from === 1 && m.to === a.id && m.routed).length ===
      1,
  )
  await b.settled()
  const toBranches = (await f.log())!.messages.filter((m) => m.from === 1 && m.id > asked)
  expect(toBranches.map((m) => [m.to, m.reply, m.routed !== undefined, m.text])).toEqual([
    [b.id, true, false, 'Ask the user. My picks: 1a'],
    [a.id, false, true, 'Done'],
  ])
})
it("ends @ultimate's run when its message pays a branch's lone request", async () => {
  // Review of e004ace: the request no longer counted as the run's only input, so @ultimate went on to a final answer.
  const f = await fixture()
  const b = await branched(f)
  await sendMessage(f.host, b.id as ConversationId, { to: '#1', text: 'MSGBACK?' }, context)
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const answers = (await f.log())!.messages.filter(
    (m) => m.from === 1 && m.to === b.id && m.re !== undefined,
  )
  expect(answers.map((m) => [m.text, m.routed])).toEqual([
    ['Ask the user. My picks: 1a', undefined],
  ])
  const view = await f.opened.root.context(context)
  const sent = view.entries.findIndex(
    (e) => e.kind === 'pi.tool-result' && JSON.stringify(e.model).includes('Sent as your answer'),
  )
  expect(view.entries.slice(sent + 1).find((e) => e.kind !== 'pi.system')?.kind).toBe(
    'board.message',
  )
})
it("keeps @ultimate's run for the user's input when its message answers a branch's request in it", async () => {
  // Review of 8f163a0: a message paying a branch's request ended a run the user's input shared.
  const f = await fixture()
  const b = await branched(f)
  await sendMessage(f.host, b.id as ConversationId, { to: '#1', text: 'Decide?\nHOLD' }, context)
  await until(f.holding)
  await f.opened.root.submit(
    { type: 'input', content: `USERWITH #${b.id}`, whenBusy: 'steer' },
    context,
  )
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.length === 1,
  )
  f.hold.release()
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const view = await f.opened.root.context(context)
  const sent = view.entries.findIndex(
    (e) =>
      e.kind === 'pi.tool-result' &&
      (e.model?.[0] as { toolName?: string })?.toolName === 'message',
  )
  expect(view.entries.slice(sent + 1).find((e) => e.kind !== 'pi.system')).toMatchObject({
    kind: 'pi.assistant',
    model: [expect.objectContaining({ stopReason: 'stop' })],
  })
})
it("routes @ultimate's final answer to a branch whose reply shared its run with other inputs", async () => {
  // #567641: #566457's reply shared @ultimate's run with a landing card and two one-way messages from another
  // project's Ultimate; the weigh-in reached no one and the branch waited 36 minutes.
  const f = await remoteFixture()
  const b = await branched(f)
  await sendMessage(
    f.host,
    1 as ConversationId,
    { to: `#${b.id}`, text: 'STALL', reply: true },
    context,
    {
      requestId: 'ask',
    },
  )
  await until(f.holding)
  const queued = async () =>
    (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.length
  await f.opened.root.submit(
    {
      type: 'input',
      whenBusy: 'steer',
      entry: { kind: 'workspaces.lander-report', data: { id: 'another-tree' } },
      content: 'Landed',
    },
    context,
  )
  for (const key of ['bug', 'addendum'])
    await actions.remote({ key, text: 'FYI', reply: false, from }, f.action())
  await until(async () => (await queued()) === 3)
  f.hold.release()
  await until(async () => (await f.log())!.messages.some((m) => m.from === 1 && m.routed))
  await b.settled()
  expect((await f.log())!.messages.filter((m) => m.from === 1 && m.routed)).toMatchObject([
    { to: b.id, reply: false },
  ])
})
it("does not route an answer to the starter's reply-enabled message", async () => {
  const f = await fixture()
  const b = await branched(f)
  expect(await b.from()).toMatchObject([{ re: 1 }])
  await f.send(`#${b.id}`, 'Status?')
  await until(async () => (await replies(f)).length === 2)
  await b.settled()
  expect((await b.from()).map((m) => m.re)).toEqual([1, 3])
})
it("does not route a branch's answer to a sibling's question to its starter", async () => {
  // #18872 answered sibling #18345's question; the answer went back to #18345 and, a second time, to @ultimate.
  const f = await fixture()
  const b = await branched(f)
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: `#${b.id}`, text: 'Hook?' }) },
      context,
    )
  ).wait(context)
  await until(async () => (await b.from()).length === 2)
  await b.settled()
  const question = (await f.log())!.messages.find((m) => m.text === 'Hook?')!
  expect((await b.from()).map((m) => [m.to, m.re])).toEqual([
    [1, 1],
    [f.recipient.id, question.id],
  ])
})
it('still wakes the starter when a sibling question queued behind the last work run ends it', async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.branch.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: `#${b.id}`, text: 'Hook?' }) },
      context,
    )
  ).wait(context)
  f.hold.release()
  await until(async () => (await b.from()).some((m) => m.to === f.recipient.id))
  await b.settled()
  const toStarter = (await b.from()).filter((m) => m.to === 1).slice(1)
  // However the two runs' routes interleave, the starter ends with one report, and never the answer to the sibling.
  expect(toStarter.filter((m) => m.report)).toHaveLength(1)
  expect(toStarter.at(-1)?.report).toBe(true)
  expect(toStarter.some((m) => m.text.startsWith(`Answer: Message from #${f.recipient.id}`))).toBe(
    false,
  )
})
it("routes an answer to the starter's one-way message, waking it for a decision without a loop", async () => {
  const f = await fixture()
  const b = await branched(f)
  await f.send(`#${b.id}`, 'New scope\nASK', { reply: false })
  await until(async () => (await b.from()).length === 2)
  await b.settled()
  await f.opened.root.waitForIdle(context)
  await b.settled()
  const routed = (await b.from())[1]
  expect(routed).toMatchObject({
    to: 1,
    reply: false,
    text: 'Scope changed. Proceed?\n1. Yes\n2. No',
  })
  expect(routed.re).toBeUndefined()
  // @ultimate woke and answered; that answer is to a one-way message, so nothing goes back to the branch.
  const root = await f.opened.root.context(context)
  const input = root.entries.find((e) => e.kind === 'board.message' && e.input === true)
  expect(input?.data).toMatchObject({ id: routed.id, delivery: 'followUp' })
  expect(root.entries.at(-1)?.kind).toBe('pi.assistant')
  expect((await f.log())!.messages.filter((m) => m.to === b.id)).toHaveLength(2)
  expect(await b.from()).toHaveLength(2)
})
it("routes a branch's answer to its starter's reply, so the starter hears how it went on", async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.later('SEND ' + JSON.stringify({ to: '#1', text: 'Approve?' }))
  // The asking run's own final answer is a note: it still waits on the reply. @ultimate answers, the reply wakes the
  // branch, and the branch's answer to it, with nothing left under way, is its report.
  await until(async () => (await b.from()).length === 4)
  await b.settled()
  expect((await b.from()).map((m) => [m.text, m.report])).toEqual([
    [expect.stringContaining('Explore'), undefined],
    ['Approve?', undefined],
    ['Done', undefined],
    [expect.stringContaining('Reply from'), true],
  ])
})
it('recovers once after input placement, before the recipient settles', async () => {
  const f = await fixture()
  await f.send(String(f.recipient.id), 'HOLD')
  await until(f.holding)
  await f.opened.close()
  await f.open()
  f.hold.release()
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.filter((m) => m.re === 1)).toHaveLength(1)
})
it('recovers once after the answer is recorded but before reply submission', async () => {
  const g = gate()
  const f = await fixture(g)
  await f.send(String(f.recipient.id))
  await until(async () => (await f.log())!.messages.length === 2)
  expect(await replies(f)).toHaveLength(0)
  await f.opened.close()
  await f.open()
  g.release()
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.filter((m) => m.re === 1)).toHaveLength(1)
})

/** The pause extension's actions over the fixture's harness. */
function pauser(f: Awaited<ReturnType<typeof fixture>>) {
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    harness: () => f.opened.harness,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    onOpen: () => {},
    onClose: () => {},
    implement: () => {},
    conversations: () => [],
  })
  pauseExtension(host)
  return (name: keyof typeof pauseActions) =>
    pauseActions[name](null, { host } as unknown as ActionContext)
}
it('reaches Paused · safe while a delivery waits for its held recipient to answer', async () => {
  const f = await fixture()
  const pause = pauser(f)
  // A one-way message whose recipient runs two steps: a held tool call, then its answer.
  await f.send(`#${f.recipient.id}`, 'HOLD', { reply: false })
  await until(f.holding)
  const pausing = await pause('pause')
  expect(pausing.running.map((task) => task.what)).toEqual(['hold'])
  f.hold.release()
  // The tool ends; the recipient's next step is held, so its delivery sleeps until the input settles on Play.
  await until(async () => (await pause('state')).running.length === 0)
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.some(
      ({ record, state }) => record.kind === 'board.delivery' && state.kind === 'sleeping',
    ),
  )
  expect((await f.log())!.messages[0].state).toBe('delivered')
  await pause('play')
  await f.recipient.waitForIdle(context)
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      ({ record }) => record.kind !== 'board.delivery',
    ),
  )
})
/** Another Ultimate on this machine, as an HTTP server that records the actions posted to it and answers `answer`. */
async function otherUltimate(answer: (path: string, body: JsonValue) => [number, unknown]) {
  const posted: { path: string; body: JsonValue }[] = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    const body = (JSON.parse(raw) as { args: JsonValue }).args
    posted.push({ path: request.url ?? '', body })
    const [status, json] = answer(request.url ?? '', body)
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  servers.push(server)
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, posted }
}
const servers: Server[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})
/** A fixture whose @ultimate is conversation 1 and whose machine also runs `poe2-rust` at `url`. */
async function remoteFixture(url?: string) {
  const f = await fixture()
  f.provided.set('subagents', {
    residents: async () => [{ name: 'ultimate', description: 'Ultimate' }],
    standing: async () => ROOT_CONVERSATION_ID,
  })
  Object.assign(f.host, {
    projects: async () => [
      { name: 'ultimate', current: true },
      { name: 'poe2-rust', current: false, ...(url ? { running: { url } } : {}) },
    ],
  })
  return f
}
// The sender runs on this machine, so its answer routes back to the local poe2-rust instance.
const from = { project: 'poe2-rust', machine: machineHostname() }
it("delivers another Ultimate's message to @ultimate only, labelled as it, once per key", async () => {
  const other = await otherUltimate(() => [200, { result: 7 }])
  const f = await remoteFixture(other.url)
  const post = { key: 'k1', text: 'Start a branch that adds X', reply: true, from }
  const id = await actions.remote(post, f.action())
  // A repeated post (a retry, a replay) returns the first delivery and delivers nothing new.
  expect(await actions.remote(post, f.action())).toBe(id)
  await until(async () => (await f.log())!.messages.some((m) => m.to === 'remote'))
  const messages = (await f.log())!.messages
  expect(messages.filter((m) => m.from === 'remote')).toMatchObject([
    { id, to: ROOT_CONVERSATION_ID, reply: true, remote: { ...from, key: 'k1' } },
  ])
  // Only @ultimate's own conversation got it, and it reads who sent it, never the user.
  expect(f.observed.filter((text) => text.includes('Start a branch that adds X'))).toHaveLength(1)
  const delivered = f.observed.find((text) => text.includes('Start a branch'))!
  expect(delivered).toContain(
    `Message from @ultimate@poe2-rust on ${machineHostname()} (another project's Ultimate, not the user):`,
  )
  expect(f.observed.some((text) => text.includes('Start a branch') && text !== delivered)).toBe(
    false,
  )
  // Its answer goes back over the same route, as a reply to that key.
  await until(() => other.posted.length === 1)
  expect(other.posted[0]).toMatchObject({
    path: '/api/extensions/messages/actions/remoteReply',
    body: { key: 'k1', failed: false },
  })
  expect((other.posted[0].body as { text: string }).text).toContain('Start a branch that adds X')
  await until(async () =>
    (await f.log())!.messages.some((m) => m.to === 'remote' && m.state === 'delivered'),
  )
  expect((await f.log())!.messages.find((m) => m.from === 'remote')!.state).toBe('answered')
})
it("returns another Ultimate's answer as a reply once, and refuses a reply to a reply", async () => {
  const other = await otherUltimate((path) =>
    path.endsWith('/remote') ? [200, { result: 41 }] : [500, { error: 'unexpected' }],
  )
  const f = await remoteFixture(other.url)
  const told = await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Did the landing work?' }, context)
  expect(told.delivered).toBe(41)
  const key = (other.posted[0].body as { key: string }).key
  expect(other.posted[0].body).toMatchObject({
    text: 'Did the landing work?',
    reply: true,
    from: { project: 'ultimate' },
  })
  const answer = { key, text: 'Yes, landed abc.', failed: false }
  const reply = await actions.remoteReply(answer, f.action())
  // A replayed answer delivers once.
  expect(await actions.remoteReply(answer, f.action())).toBe(reply)
  await until(async () => (await replies(f)).length === 1)
  await f.opened.root.waitForIdle(context)
  expect(await replies(f)).toHaveLength(1)
  const messages = (await f.log())!.messages
  expect(messages.find((m) => m.id === told.message)).toMatchObject({
    to: 'remote',
    state: 'answered',
    remote: { project: 'poe2-rust', id: 41, key },
  })
  // The reply expects none: @ultimate's answer to it goes nowhere, so two Ultimates cannot loop.
  expect(messages.find((m) => m.id === reply)).toMatchObject({ from: 'remote', reply: false })
  expect(other.posted).toHaveLength(1)
  for (const unknown of ['unknown', 'constructor'])
    await expect(
      actions.remoteReply({ key: unknown, text: 'Hi', failed: false }, f.action()),
    ).rejects.toThrow('No message from this Ultimate that expects a reply has that key')
  // A one-way tell takes no answer.
  await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'FYI', reply: false }, context)
  const oneWay = (other.posted[1].body as { key: string }).key
  await expect(
    actions.remoteReply({ key: oneWay, text: 'Thanks', failed: false }, f.action()),
  ).rejects.toThrow('No message from this Ultimate that expects a reply has that key')
})
it('keeps an answer that arrived before the post to another Ultimate failed', async () => {
  // The other Ultimate takes the message and answers it, then the connection drops before its response arrives.
  let f!: Awaited<ReturnType<typeof remoteFixture>>
  let answered: number | undefined
  const server = createServer(async (request) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    const { key } = (JSON.parse(raw) as { args: { key: string } }).args
    answered = await actions.remoteReply(
      { key, text: 'Yes, landed abc.', failed: false },
      f.action(),
    )
    request.socket.destroy()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  servers.push(server)
  f = await remoteFixture(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  await expect(
    f
      .service()
      .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Did the landing work?' }, context),
  ).rejects.toThrow('poe2-rust on this machine did not answer')
  const told = (await f.log())!.messages.find((m) => m.to === 'remote')!
  expect(told.state).toBe('answered')
  expect(told.error).toBeUndefined()
  // The answer is still known by its key: a repeated answer returns it instead of being refused.
  const key = told.remote!.key
  expect(
    await actions.remoteReply({ key, text: 'Yes, landed abc.', failed: false }, f.action()),
  ).toBe(answered)
  await until(async () => (await replies(f)).length === 1)
  await f.opened.root.waitForIdle(context)
})
it('takes a late answer after the log dropped its message, and keys named like object properties', async () => {
  const other = await otherUltimate(() => [200, { result: 3 }])
  const f = await remoteFixture(other.url)
  const told = await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Ping' }, context)
  // Later traffic pushed the message out of the bounded log.
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages = log.messages.filter((m) => m.id !== told.message)
  }, context)
  const key = (other.posted[0].body as { key: string }).key
  const reply = await actions.remoteReply({ key, text: 'Pong', failed: false }, f.action())
  await until(async () => (await replies(f)).length === 1)
  expect((await f.log())!.messages.find((m) => m.id === reply)).toMatchObject({
    from: 'remote',
    re: told.message,
  })
  // A key such as `constructor` is a new message, not an inherited entry.
  const id = await actions.remote(
    { key: 'constructor', text: 'Hello', reply: false, from },
    f.action(),
  )
  expect(typeof id).toBe('number')
  expect((await f.log())!.messages.find((m) => m.id === id)).toMatchObject({ from: 'remote' })
})
it('posts a tell a crash cut off once, after the restart, and settles it delivered', async () => {
  // Before the post was a task, a crash between logging and posting left the message `sent` with nothing to post it.
  const keys: string[] = []
  const firstPostHangs = gate()
  const other = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    keys.push((JSON.parse(raw) as { args: { key: string } }).args.key)
    if (keys.length === 1) await firstPostHangs.promise
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"result":12}')
  })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  servers.push(other)
  const f = await remoteFixture(`http://127.0.0.1:${(other.address() as AddressInfo).port}`)
  const telling = f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Crash me' }, context)
  const outcome = telling.then(
    () => 'told',
    () => 'cut off',
  )
  await until(() => keys.length === 1)
  await f.opened.close()
  expect(await outcome).toBe('cut off')
  await f.open()
  f.opened.harness.resume()
  await until(async () =>
    (await f.log())!.messages.some((m) => m.to === 'remote' && m.state === 'delivered'),
  )
  firstPostHangs.release()
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])
  expect((await f.log())!.messages.find((m) => m.to === 'remote')).toMatchObject({
    remote: { project: 'poe2-rust', id: 12 },
  })
})
it('stops an outstanding tell with its conversation and marks it failed', async () => {
  const neverAnswers = gate()
  const other = createServer(async (request, response) => {
    for await (const chunk of request) void chunk
    await neverAnswers.promise
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"result":1}')
  })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  servers.push(other)
  const f = await remoteFixture(`http://127.0.0.1:${(other.address() as AddressInfo).port}`)
  const telling = f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Stop me' }, context)
  const outcome = telling.then(
    () => 'told',
    (error: Error) => error.message,
  )
  await until(async () => !!(await f.log())?.messages.some((m) => m.to === 'remote'))
  await f.opened.root.abort(context)
  expect(await outcome).not.toBe('told')
  neverAnswers.release()
  expect((await f.log())!.messages.find((m) => m.to === 'remote')).toMatchObject({
    state: 'failed',
    error: 'stopped',
  })
})
it('refuses telling back an Ultimate whose question is open, and only @ultimate tells', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  // @ultimate is busy, so the question stays open while it is told back.
  await f.opened.root.submit({ type: 'input', content: 'HOLD' }, context)
  await until(() => f.holding())
  await actions.remote({ key: 'q', text: 'Proceed?', reply: true, from }, f.action())
  await expect(
    f.service().tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Yes' }, context),
  ).rejects.toThrow('is sent back automatically')
  f.hold.release()
  await expect(
    f.service().tell(f.recipient.id, { project: 'poe2-rust', text: 'Hi' }, context),
  ).rejects.toThrow("Only @ultimate tells another project's Ultimate")
})
it('names the project when another Ultimate cannot be reached, and marks the message failed', async () => {
  const closed = await otherUltimate(() => [200, {}])
  servers.pop()!.close()
  const f = await remoteFixture(closed.url)
  await expect(
    f.service().tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Hi' }, context),
  ).rejects.toThrow(`poe2-rust on this machine did not answer at ${closed.url}`)
  expect((await f.log())!.messages.at(-1)).toMatchObject({ to: 'remote', state: 'failed' })
  const stopped = await remoteFixture()
  await expect(
    stopped.service().tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Hi' }, context),
  ).rejects.toThrow('poe2-rust is not running on this machine')
})
it('hands a concluded branch’s remote request to the automation created while reading its reply', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  await enableBranch(f)
  const key = 'branch-check-back'
  const request = await actions.remote(
    {
      key,
      text: 'BRANCH ' + JSON.stringify({ prompt: 'Inspect STALL', isolated: false }),
      reply: true,
      from,
    },
    f.action(),
  )
  await until(f.holding)
  await until(() => other.posted.length === 1)
  expect(other.posted[0].body).toMatchObject({ key, interim: expect.any(Number) })
  const id = (await f.log())!.messages.find((m) => m.from === 1 && m.text === 'Inspect STALL')!.to
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A2'), context)
  await conversationActions.conclude(
    { ids: [id] },
    { ...f.action(), conversationId: ROOT_CONVERSATION_ID },
  )
  f.hold.release()
  await until(() => other.posted.length === 2)
  expect(other.posted[1].body).toMatchObject({ key, interim: expect.any(Number) })
  await fireAutomation(f, 'A2', 'matrix complete')
  await until(() => other.posted.length === 3)
  expect(other.posted[2].body).toMatchObject({
    key,
    failed: false,
    text: expect.stringContaining(`worked on your message ${request}`),
  })
  expect(other.posted[2].body).not.toHaveProperty('interim')
})

async function fireAutomation(
  f: Awaited<ReturnType<typeof remoteFixture>>,
  id: string,
  text: string,
  whenBusy: 'steer' | 'followUp' = 'followUp',
) {
  const submission = await f.opened.harness.commit(
    (tx) =>
      f.service().submitFire(
        tx,
        f.opened.root,
        {
          type: 'input',
          whenBusy,
          content: `Automation ${id} "matrix" fired: ${text}`,
          entry: { kind: 'automations.fired', data: { id, name: 'matrix', text } },
        },
        { id, name: 'matrix' },
      ),
    context,
  )
  return (await f.opened.harness.submission(submission, context))!
}

it('sends only the final result when a tell replies in the original request’s run', async () => {
  const asker = await otherUltimate(() => [200, { result: 1 }])
  const target = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(target.url)
  const projects = f.host.projects.bind(f.host)
  Object.assign(f.host, {
    projects: async () => [
      ...(await projects()),
      { name: 'asker', current: false, running: { url: asker.url } },
    ],
  })
  const key = 'original-request'
  await actions.remote(
    { key, text: 'Relay this\nHOLD', reply: true, from: { ...from, project: 'asker' } },
    f.action(),
  )
  await until(f.holding)
  await f.service().tell(ROOT_CONVERSATION_ID, { project: from.project, text: 'Check it' }, context)
  const tellKey = (target.posted[0].body as { key: string }).key
  await actions.remoteReply({ key: tellKey, text: 'Fast result', failed: false }, f.action())
  await until(async () =>
    (await f.log())!.messages.some(
      (m) => m.from === 'remote' && m.text === 'Fast result' && m.state === 'delivered',
    ),
  )
  f.hold.release()
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      ({ record }) => !['board.route', 'board.delivery', 'board.settle'].includes(record.kind),
    ),
  )
  expect(asker.posted.map(({ body }) => body)).toEqual([
    expect.objectContaining({
      key,
      failed: false,
      text: expect.stringMatching(/Result of tell[\s\S]*Fast result/),
    }),
  ])
  expect(asker.posted[0].body).not.toHaveProperty('interim')
})

it('a cancelled queued fire does not fail the request while the first fire can answer', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const key = 'cancelled-second-fire'
  const request = await actions.remote(
    { key, text: 'Do work\nHOLD', reply: true, from },
    f.action(),
  )
  await until(f.holding)
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A1'), context)
  f.hold.release()
  await until(() => other.posted.length === 1)
  f.holdAgain()
  const first = await fireAutomation(f, 'A1', 'First result\nHOLD')
  await until(f.holding)
  const second = await fireAutomation(f, 'A1', 'Never read')
  expect((await second.status(context)).status).toBe('queued')
  expect(await second.abort(context)).toBe('aborted')
  await until(async () => {
    const owner = (await f.opened.harness.snapshot(Serving, ROOT_CONVERSATION_ID, context))?.owners[
      request
    ]
    return owner?.pending.length === 1 && owner.pending[0] === first.id
  })
  expect(other.posted).toHaveLength(1)
  f.hold.release()
  await until(() => other.posted.length === 2)
  expect(other.posted[1].body).toMatchObject({
    key,
    failed: false,
    text: expect.stringContaining('Result of automation A1'),
  })
  expect(other.posted[1].body).not.toHaveProperty('interim')
  expect(
    (await f.log())!.messages.filter((m) => m.remote?.key === key && m.state === 'failed'),
  ).toEqual([])
})

it('answers an owned request when a message pays a local request in the run that read the fire', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const key = 'tool-terminated'
  await actions.remote({ key, text: 'Job\nHOLD', reply: true, from }, f.action())
  await until(f.holding)
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A1'), context)
  f.hold.release()
  await until(() => other.posted.length === 1)
  f.holdAgain()
  const local = await sendMessage(
    f.host,
    f.recipient.id,
    { to: '#1', text: 'Approve this?\nHOLD' },
    context,
  )
  await until(f.holding)
  const fire = await fireAutomation(f, 'A1', 'REPLYLOCAL', 'steer')
  f.hold.release()
  expect(await fire.wait(context)).toMatchObject({ status: 'done' })
  await until(() => other.posted.length === 2)
  expect((await f.log())!.messages).toContainEqual(
    expect.objectContaining({ re: local, text: 'Approved' }),
  )
  expect(other.posted[1].body).toMatchObject({
    key,
    failed: false,
    text: expect.stringContaining('Result of automation A1'),
  })
  expect(
    (await f.log())!.messages.filter((m) => m.remote?.key === key && m.state === 'failed'),
  ).toHaveLength(0)
})

it('lets a pending branch report settle a concluded branch without failing on earlier progress', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  await enableBranch(f)
  const key = 'report-pending'
  const request = await actions.remote(
    {
      key,
      text: 'BRANCH ' + JSON.stringify({ prompt: 'Progress STALL', isolated: false }),
      reply: true,
      from,
    },
    f.action(),
  )
  await until(f.holding)
  await until(() => other.posted.length === 1)
  const branch = (await f.log())!.messages.find((m) => m.from === 1 && m.text === 'Progress STALL')!
    .to as ConversationId
  f.hold.release()
  await until(async () => {
    const owner = (await f.opened.harness.snapshot(Serving, ROOT_CONVERSATION_ID, context))?.owners[
      request
    ]
    return owner?.owner.kind === 'branch' && owner.owner.id === branch && !owner.pending.length
  })
  expect(other.posted).toHaveLength(1)
  f.holdAgain()
  await sendMessage(
    f.host,
    branch,
    { to: '#1', text: 'Finished WEIGH\nHOLD', reply: false },
    context,
    { report: true, note: false },
  )
  await until(f.holding)
  await conversationActions.conclude({ ids: [branch] }, f.action())
  await until(f.reactorsSettled)
  expect(other.posted).toHaveLength(1)
  f.hold.release()
  await until(() => other.posted.length === 2)
  expect(other.posted[1].body).toMatchObject({
    key,
    failed: false,
    text: expect.stringContaining(`Result of #${branch}`),
  })
  expect(other.posted[1].body).not.toHaveProperty('interim')
})

it('a one-way update from the remote asker gives its request to the replacement automation', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const key = 'replace-matrix'
  await actions.remote({ key, text: 'Run the matrix\nHOLD', reply: true, from }, f.action())
  await until(f.holding)
  const create = (id: string) =>
    f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, id), context)
  await create('A1')
  f.hold.release()
  await until(() => other.posted.length === 1)
  f.holdAgain()
  await actions.remote(
    {
      key: 'change-plan',
      text: 'Stop the old matrix and start the new one\nHOLD',
      reply: false,
      from,
    },
    f.action(),
  )
  await until(f.holding)
  await create('A2')
  f.hold.release()
  await until(() => other.posted.length === 2)
  await (await fireAutomation(f, 'A1', 'old matrix stopped')).wait(context)
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      (t) => !['board.route', 'board.delivery'].includes(t.record.kind),
    ),
  )
  expect(other.posted.map((p) => p.body)).toEqual(
    Array(2).fill(expect.objectContaining({ key, interim: expect.any(Number) })),
  )
  await fireAutomation(f, 'A2', 'new matrix complete')
  await until(() => other.posted.length === 3)
  expect(other.posted[2].body).toMatchObject({
    key,
    failed: false,
    text: expect.stringContaining('new matrix complete'),
  })
  expect(other.posted[2].body).not.toHaveProperty('interim')
})

async function startRelay() {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const b = await branched(f)
  const ask = await b.branch.submit(
    {
      type: 'input',
      content:
        'SEND ' + JSON.stringify({ to: '#1', text: 'Relay to the evaluation project\nHOLD' }),
    },
    context,
  )
  await until(f.holding)
  const request = (await f.log())!.messages.findLast((m) => m.from === b.id && m.reply)!
  await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: from.project, text: 'Run evaluation' }, context)
  const key = (other.posted[0].body as { key: string }).key
  f.hold.release()
  await ask.wait(context)
  await b.settled()
  expect((await f.log())!.messages.find((m) => m.re === request.id)).toMatchObject({ to: b.id })
  return { f, b, key, request }
}

it('relays a tell’s final result to the branch through its reply-expected request', async () => {
  const { f, b, key, request } = await startRelay()
  const text = 'Evaluation passed'
  await actions.remoteReply({ key, text, failed: false }, f.action())
  await until(() => f.observed.some((s) => s.includes(text)))
  await b.settled()
  expect((await f.log())!.messages.filter((m) => m.routed && m.to === b.id)).toContainEqual(
    expect.objectContaining({
      reply: false,
      text: expect.stringMatching(
        `Result of .+, which worked on your message ${request.id}:[\\s\\S]+${text}`,
      ),
    }),
  )
})

it('fails a tell-owned branch request once, even when the remote failure is replayed', async () => {
  const { f, b, key, request } = await startRelay()
  const text = 'Evaluation aborted'
  await actions.remoteReply({ key, text, failed: true }, f.action())
  await actions.remoteReply({ key, text, failed: true }, f.action())
  await until(() => f.observed.some((s) => s.includes(text)))
  await b.settled()
  expect(
    (await f.log())!.messages.filter((m) => m.state === 'failed' && m.re === request.id),
  ).toEqual([
    expect.objectContaining({
      to: b.id,
      reply: false,
      text: expect.stringContaining('no result will come from it'),
    }),
  ])
})

it("keeps another Ultimate's request open through interim answers and closes it with the served result", async () => {
  // ultimate-eval #53: "I've started the A/B" used up the reply, and the result 14 min later reached no one.
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const request = await actions.remote(
    { key: 'ab', text: 'Run the A/B\nHOLD', reply: true, from },
    f.action(),
  )
  await until(f.holding)
  const handOn = (id: string) =>
    f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, id), context)
  await handOn('A8')
  f.hold.release()
  const posted = (n: number) => until(() => other.posted.length === n)
  await posted(1)
  expect(other.posted[0].body).toMatchObject({
    key: 'ab',
    failed: false,
    interim: expect.any(Number),
  })
  const fire = async (id: string, text: string) => {
    const fired = await f.opened.root.submit(
      {
        type: 'input',
        content: `Automation ${id} "ab" fired: ${text}`,
        entry: {
          kind: 'automations.fired',
          data: { id, name: 'ab', text },
        },
      },
      context,
    )
    return fired
  }
  // A fire that finds the job still running hands the request on to a new check-back: still interim.
  f.holdAgain()
  await fire('A8', 'still running\nHOLD')
  await until(f.holding)
  await handOn('A9')
  f.hold.release()
  await posted(2)
  expect(other.posted[1].body).toMatchObject({ key: 'ab', interim: expect.any(Number) })
  await fire('A9', 'done')
  await posted(3)
  expect(other.posted[2].body).toMatchObject({ key: 'ab', failed: false })
  expect(other.posted[2].body).not.toHaveProperty('interim')
  expect((other.posted[2].body as { text: string }).text).toContain(
    `Result of automation A9 "ab", which worked on your message ${request}`,
  )
  await f.opened.root.waitForIdle(context)
  expect(other.posted).toHaveLength(3)
})
it('takes interim replies as notes and wakes the asker once, with the result', async () => {
  const other = await otherUltimate(() => [200, { result: 9 }])
  const f = await remoteFixture(other.url)
  const told = await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Run the A/B' }, context)
  const key = (other.posted[0].body as { key: string }).key
  await actions.remoteReply({ key, text: 'Started', failed: false, interim: 5 }, f.action())
  // A replayed interim delivers once.
  await actions.remoteReply({ key, text: 'Started', failed: false, interim: 5 }, f.action())
  await actions.remoteReply({ key, text: 'Still running', failed: false, interim: 6 }, f.action())
  await until(async () => (await replies(f)).length === 2)
  await f.opened.root.waitForIdle(context)
  const view = await f.opened.root.context(context)
  expect(view.entries.filter((e) => e.kind === 'pi.assistant')).toHaveLength(0)
  expect((await f.log())!.messages.find((m) => m.id === told.message)!.state).toBe('delivered')
  await actions.remoteReply({ key, text: 'A/B passed', failed: false }, f.action())
  await until(async () => (await replies(f)).length === 3)
  await f.opened.root.waitForIdle(context)
  const after = await f.opened.root.context(context)
  expect(after.entries.filter((e) => e.kind === 'pi.assistant')).toHaveLength(1)
  expect((await f.log())!.messages.find((m) => m.id === told.message)!.state).toBe('answered')
})
it('wakes @ultimate with the cause when its answer cannot reach the other Ultimate', async () => {
  const closed = await otherUltimate(() => [200, {}])
  servers.pop()!.close()
  const f = await remoteFixture(closed.url)
  await actions.remote({ key: 'down', text: 'Status?', reply: true, from }, f.action())
  await until(async () =>
    (await f.log())!.messages.some((m) => m.to === 'remote' && m.state === 'failed'),
  )
  await until(async () =>
    (await replies(f)).some((e) => (e.data as { failed?: boolean }).failed === true),
  )
  const loud = (await replies(f)).find((e) => (e.data as { failed?: boolean }).failed)!
  expect(JSON.stringify(loud.model)).toContain('The reply did not reach @ultimate@poe2-rust')
  expect(f.observed.some((text) => text.includes('The reply did not reach'))).toBe(true)
})
it("keeps the answering run's early answer interim when the served result goes out first", async () => {
  // Review of 70a00e62: the result cleared the served mark, so a later "started" answer went out as the final reply.
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const request = await actions.remote(
    { key: 'race', text: 'Job\nHOLD', reply: true, from },
    f.action(),
  )
  await until(f.holding)
  await f.opened.harness.commit(async (tx) => {
    await f.service().owed(tx, ROOT_CONVERSATION_ID, 'A8')
    const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
    const { request: served } = owners[request]
    delete owners[request]
    await sendResult(f.host, tx, ROOT_CONVERSATION_ID, served, 'Result', {})
  }, context)
  await until(() => other.posted.length === 1)
  expect(other.posted[0].body).not.toHaveProperty('interim')
  f.hold.release()
  await until(() => other.posted.length === 2)
  expect(other.posted[1].body).toMatchObject({ key: 'race', interim: expect.any(Number) })
})
it('serves nothing for work that never answers back, and fails a served request whose work ended', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  await actions.remote({ key: 'job', text: 'Job\nHOLD', reply: true, from }, f.action())
  await until(f.holding)
  // A prompt-only automation runs elsewhere and never wakes @ultimate: the request is not served.
  await f.opened.harness.commit(async (tx) => {
    await f.service().owed(tx, ROOT_CONVERSATION_ID)
    expect((await tx.doc(Serving, ROOT_CONVERSATION_ID)).owners).toEqual({})
    await f.service().owed(tx, ROOT_CONVERSATION_ID, 'A8')
  }, context)
  f.hold.release()
  await until(() => other.posted.length === 1)
  expect(other.posted[0].body).toMatchObject({ interim: expect.any(Number) })
  // The run its fire woke was stopped: the asker gets a failed final at once, and only one.
  for (const _ of [1, 2])
    await f.opened.harness.commit(
      (tx) => f.service().dropped(tx, 'A8', 'Automation A8,', 'was deleted'),
      context,
    )
  await until(() => other.posted.length === 2)
  await f.opened.root.waitForIdle(context)
  expect(other.posted).toHaveLength(2)
  expect(other.posted[1].body).toMatchObject({
    key: 'job',
    failed: true,
    text: expect.stringContaining('was deleted'),
  })
})
it('does not give a failed request another owner in its answering run', async () => {
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  const key = 'deleted-before-answer'
  await actions.remote({ key, text: 'Job\nHOLD', reply: true, from }, f.action())
  await until(f.holding)
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A1'), context)
  await f.opened.harness.commit(
    (tx) => f.service().dropped(tx, 'A1', 'Automation A1,', 'was deleted'),
    context,
  )
  await f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, 'A2'), context)
  f.hold.release()
  await until(() => other.posted.length === 2)
  await (await fireAutomation(f, 'A2', 'done')).wait(context)
  await until(async () =>
    (await f.opened.harness.inspect(context)).tasks.every(
      (t) => !['board.route', 'board.delivery'].includes(t.record.kind),
    ),
  )
  expect(other.posted.map(({ body }) => body)).toEqual([
    expect.objectContaining({ key, failed: true }),
    expect.objectContaining({ key, failed: false, interim: expect.any(Number) }),
  ])
})

it('keeps a request open when a late failure report names a fire whose run handed it on', async () => {
  // Re-review of c0f0b4a5: A handed on to B, B to C; a late failure report for A's run failed the request C served.
  const other = await otherUltimate(() => [200, { result: 1 }])
  const f = await remoteFixture(other.url)
  await actions.remote({ key: 'chain', text: 'Job\nHOLD', reply: true, from }, f.action())
  await until(f.holding)
  const handOn = (id: string) =>
    f.opened.harness.commit((tx) => f.service().owed(tx, ROOT_CONVERSATION_ID, id), context)
  await handOn('A8')
  f.hold.release()
  await until(() => other.posted.length === 1)
  const fireThatHandsOn = async (id: string, next: string) => {
    f.holdAgain()
    const fired = await f.opened.root.submit(
      {
        type: 'input',
        content: `Automation ${id} "job" fired: still running\nHOLD`,
        entry: {
          kind: 'automations.fired',
          data: { id, name: 'job', text: 'running' },
        },
      },
      context,
    )
    await until(f.holding)
    await handOn(next)
    f.hold.release()
    await fired.wait(context)
  }
  await fireThatHandsOn('A8', 'A9')
  await fireThatHandsOn('A9', 'A10')
  await until(() => other.posted.length === 3)
  await f.opened.harness.commit(
    (tx) => f.service().dropped(tx, 'A8', 'The run Automation A8 woke', 'was stopped'),
    context,
  )
  // The request is still served, and no failed reply is queued for it.
  expect(
    (await f.log())!.messages.filter((m) => m.to === 'remote' && m.state === 'failed'),
  ).toEqual([])
  expect(other.posted).toHaveLength(3)
  expect(other.posted.some((p) => (p.body as { failed: boolean }).failed)).toBe(false)
})
it('fails a tell at once when the other Ultimate has no route back for its answer', async () => {
  // An asker on one machine told an Ultimate on another that had no route back: both answers failed there and the
  // requests stayed open on the asker for weeks.
  const replier = await remoteFixture()
  Object.assign(replier.host, { projects: async () => [{ name: 'my-app', current: true }] })
  const bridge = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    const args = (JSON.parse(raw) as { args: JsonValue }).args
    const [status, json] = await actions
      .remote(args, replier.action())
      .then((delivered) => [200, { result: delivered }] as const)
      .catch((error: Error) => [500, { error: error.message.slice(0, 500) }] as const)
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json))
  })
  await new Promise<void>((done) => bridge.listen(0, '127.0.0.1', done))
  servers.push(bridge)
  const asker = await remoteFixture()
  Object.assign(asker.host, {
    projects: async () => [
      { name: 'asker', current: true },
      {
        name: 'my-app',
        current: false,
        running: { url: `http://127.0.0.1:${(bridge.address() as AddressInfo).port}` },
      },
    ],
  })
  const tell = (reply: boolean) =>
    asker.service().tell(ROOT_CONVERSATION_ID, { project: 'my-app', text: 'Probe', reply }, context)
  await expect(tell(true)).rejects.toThrow(
    `my-app on ${machineHostname()} cannot answer: add asker on ${machineHostname()} to remotes in its user settings, or tell with reply: false.`,
  )
  expect((await asker.log())!.messages.at(-1)).toMatchObject({ reply: true, state: 'failed' })
  expect((await replier.log())?.messages ?? []).toEqual([])
  expect((await tell(false)).delivered).toBeGreaterThan(0)
})
it('accepts a retried request that another copy already took, though the route back is gone', async () => {
  const f = await remoteFixture()
  const routes = Promise.withResolvers<void>()
  let looked = 0
  Object.assign(f.host, {
    projects: async () => {
      looked += 1
      if (looked === 1) await routes.promise
      return [{ name: 'ultimate', current: true }]
    },
  })
  const retry = actions.remote({ key: 'twice', text: 'Probe', reply: true, from }, f.action())
  await until(() => looked === 1)
  const first = await actions.remote(
    { key: 'twice', text: 'Probe', reply: false, from },
    f.action(),
  )
  routes.resolve()
  expect(await retry).toBe(first)
})
it('lets @ultimate dismiss its open request to another project, and a late reply leaves it dismissed', async () => {
  const other = await otherUltimate(() => [200, { result: 7 }])
  const f = await remoteFixture(other.url)
  const told = await f
    .service()
    .tell(ROOT_CONVERSATION_ID, { project: 'poe2-rust', text: 'Probe' }, context)
  const settle = (args: { messageId: number; text: string; dismiss?: boolean }) =>
    actions.settle(args, { ...f.action(), conversationId: ROOT_CONVERSATION_ID })
  await expect(settle({ messageId: told.message, text: 'Answered via a relay' })).rejects.toThrow(
    'closes only with dismiss: true',
  )
  await settle({ messageId: told.message, text: 'Answered via a relay', dismiss: true })
  const key = (other.posted[0].body as { key: string }).key
  await actions.remoteReply({ key, text: 'Late', failed: false }, f.action())
  await actions.remoteReply({ key, text: 'Late note', failed: false, interim: 3 }, f.action())
  await f.opened.root.waitForIdle(context)
  expect((await f.log())!.messages.find((m) => m.id === told.message)).toMatchObject({
    state: 'dismissed',
    error: 'Answered via a relay',
  })
  expect((await f.log())!.messages.filter((m) => m.re === told.message)).toEqual([])
  expect(await replies(f)).toEqual([])
  await expect(settle({ messageId: told.message, text: 'Again', dismiss: true })).rejects.toThrow(
    'These questions are no longer open',
  )
})
