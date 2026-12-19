import type { ConversationId, TaskId } from '@earendil-works/pi-durable'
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
import { working } from '../route.ts'
import { Started } from '../addresses.ts'
import pauseExtension, { actions as pauseActions } from '../../pause/server.ts'
import { Messages, MessageSent } from '../api.ts'
import { send as sendMessage } from '../send.ts'
import { UserInputEvent } from '../../../shared/events.ts'
import type { MessagesService } from '../api.ts'
import { BranchReceipts, historyBeforeCall, startBranch } from '../../lineage/server.ts'
import type { BranchInput } from '../../lineage/server.ts'
import { Branch } from '../../lineage/api.ts'
import { Standing, Subagents } from '../../subagents/api.ts'
import { BackgroundGroups, PendingWork } from '../../coding-tools/api.ts'
import { landingPending, Workspaces } from '../../workspaces/workspaces.ts'
import { concludedIn, concludedOnceIn, ownerIn } from '../../conversations/projection.ts'
import { Concluded, Thread } from '../../conversations/api.ts'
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
/** Stands in for owed work that never settles: asleep for good. */
const asleep = defineTask<null, { phase: 'wait' }, null>({
  name: 'test.asleep',
  version: 1,
  initial: () => ({ phase: 'wait' }),
  phases: {
    wait: (_task, runtime, caller) =>
      runtime.commit(
        () => ({
          status: 'sleeping',
          signals: [SubmissionSettled.key('never')],
          checkpoint: { phase: 'wait' },
        }),
        caller,
      ),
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

function gate() {
  let release!: () => void
  return {
    promise: new Promise<void>((done) => {
      release = done
    }),
    release: () => release(),
  }
}
async function fixture(sendGate?: {
  gate: ReturnType<typeof gate>
  afterMemo: boolean
  entered: boolean
  taskId?: TaskId
  /** Only this conversation's calls wait at the gate. */
  conversation?: () => number
}) {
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
              settleLanded: async () => {},
              get: async () => undefined,
              git: async () => '',
            }
          : name === 'conversations'
            ? { concludedIn, concludedOnceIn, ownerIn }
            : name === 'lineage'
              ? {
                  historyBeforeCall: (api: Parameters<typeof historyBeforeCall>[1], ctx: Context) =>
                    historyBeforeCall(host, api, ctx),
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
  prepared.registry.install(backend)
  prepared.registry.install(
    defineExtension({
      name: 'test-hold',
      tasks: [anchor, reporter, asleep],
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
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('ASKANDMESSAGE'))
      return fauxAssistantMessage(
        [
          fauxToolCall('message', { to: `#${recipient.id}`, text: 'Progress' }),
          fauxToolCall('ask', {
            text: 'Card text',
            questions: [{ text: 'Ship?', kind: 'confirm' }],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    if (last.role === 'user' && (text === 'HOLD' || text.includes('\nHOLD')))
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    // A branch updates its starter and keeps working in the same round, as with a submit.
    if (last.role === 'user' && text.startsWith('Message from') && text.includes('NOTETHENWORK'))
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
        errorMessage: 'invalid model configuration',
      })
    if (
      last.role === 'user' &&
      text.startsWith('Message from #') &&
      command.startsWith('Answer: Message from') &&
      text.includes('HOLDONREPORT')
    )
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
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
    reactorsSettled: events.settled,
    observed,
    transcripts,
  }
}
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
})
it('leaves a note with wake: false, starting no run in the recipient', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, f.recipient.id)).title = 'Schema work'
  }, context)
  await f.send(`#${f.recipient.id}`, 'Heads-up', { wake: false })
  await until(async () => (await f.log())!.messages[0]?.state === 'delivered')
  const view = await f.recipient.context(context)
  const note = view.entries.find((e) => e.kind === 'board.message')!
  expect(note.data).toMatchObject({ from: 1, text: 'Heads-up', delivery: 'note' })
  expect(note.input).not.toBe(true)
  expect(view.entries.filter((e) => e.kind === 'pi.assistant')).toHaveLength(0)
  const results = (await f.opened.root.context(context)).entries.filter(
    (e) => e.kind === 'pi.tool-result',
  )
  // The result names the recipient, so a message to the wrong #id shows at once.
  expect(JSON.stringify(results.at(-1)?.model)).toContain(
    `Message 1 left as a note for #${f.recipient.id} · Schema work.`,
  )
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
it('forwards images in a peer’s own one-way message back to the sender', async () => {
  const f = await fixture()
  const command = 'SEND ' + JSON.stringify({ to: '#1', text: 'Ready', images: 'latest' })
  await submitWithImages(
    f,
    'SEND ' + JSON.stringify({ to: '@scout', text: command, images: 'latest' }),
    2,
  )
  await until(async () => (await f.log())?.messages[1]?.state === 'delivered')
  await f.opened.harness.waitForIdle(context)
  const messages = (await f.log())!.messages
  expect(messages).toMatchObject([
    { from: 1, to: f.recipient.id, reply: false, state: 'delivered' },
    {
      from: f.recipient.id,
      to: 1,
      text: 'Ready',
      reply: false,
      state: 'delivered',
      images: { count: 2 },
    },
  ])
  expect(messages[1].re).toBeUndefined()
  expect(imagesIn(await placed(f, 1, messages[1].id))).toEqual([png(0), png(1)])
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
it.each([false, true])(
  'replays a peer’s one-way message once (afterMemo: %s)',
  async (afterMemo) => {
    const sendGate = { gate: gate(), afterMemo, entered: false, conversation: () => 0 }
    const f = await fixture(sendGate)
    sendGate.conversation = () => f.recipient.id
    await f.opened.root.submit(
      {
        type: 'input',
        content:
          'SEND ' + JSON.stringify({ to: '@scout', text: 'SEND {"to":"#1","text":"Ready"}' }),
      },
      context,
    )
    await until(() => sendGate.entered)
    await f.opened.close()
    await f.open()
    sendGate.gate.release()
    await until(async () => (await f.log())?.messages[1]?.state === 'delivered')
    await (await f.opened.harness.conversation(f.recipient.id, context))!.waitForIdle(context)
    await f.opened.root.waitForIdle(context)
    expect((await f.log())!.messages).toMatchObject([
      { id: 1, state: 'delivered', reply: false },
      { id: 2, from: f.recipient.id, to: 1, text: 'Ready', state: 'delivered', reply: false },
    ])
    expect((await f.log())!.next).toBe(3)
    expect(
      f.observed.filter((text) => text.startsWith(`Message from #${f.recipient.id}:`)),
    ).toHaveLength(1)
  },
)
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
it('resolves a standing address', async () => {
  const f = await fixture()
  await f.send('@scout')
  await until(async () => (await f.log())?.messages[0]?.state === 'delivered')
  expect((await f.log())!.messages).toMatchObject([
    { to: f.recipient.id, state: 'delivered', reply: false },
  ])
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
/** Starts a branch with `prompt` and reads what it sends its starter. */
async function branchOn(f: Awaited<ReturnType<typeof fixture>>, prompt: string) {
  await enableBranch(f)
  await (
    await f.opened.root.submit(
      { type: 'input', content: 'BRANCH ' + JSON.stringify({ prompt, isolated: false }) },
      context,
    )
  ).wait(context)
  const id = (await f.log())!.messages.findLast((m) => m.from === 1 && m.text === prompt)!
    .to as ConversationId
  const sent = async () => (await f.log())!.messages.filter((m) => m.from === id)
  return { id, branch: (await f.opened.harness.conversation(id, context))!, sent }
}
// A branch started without `isolated` in a project root that is no Git repository failed with "Isolation needs a Git
// repository", and the agent had to start it again with `isolated: false`.
it('starts a branch without isolated in a project that is no Git repository', async () => {
  const f = await fixture()
  await enableBranch(f)
  await (
    await f.opened.root.submit(
      { type: 'input', content: 'BRANCH ' + JSON.stringify({ prompt: 'Explore' }) },
      context,
    )
  ).wait(context)
  expect((await f.log())!.messages).toContainEqual(
    expect.objectContaining({ from: 1, text: 'Explore' }),
  )
})
// #1179859: a landing report sent with message beside remember did not end the run, and the final answer repeated it.
it('ends the run with an ask beside other calls, and its text goes to the starter', async () => {
  const f = await fixture()
  const b = await branchOn(f, 'ASKBESIDE')
  await until(async () => (await b.sent()).some((m) => m.to === 1))
  expect((await b.sent()).map((m) => [m.to, m.text])).toEqual([
    ['user', 'Landed: ship it?'],
    [1, 'Landed: ship it?'],
  ])
  const view = await b.branch.context(context)
  expect(view.entries.at(-1)?.kind).toBe('pi.tool-result')
  expect(f.observed.filter((t) => t === 'Done')).toEqual([])
})
it.each([
  ['ASKTWICE', 'Shown card'],
  ['ASKANDMESSAGE', 'Card text'],
])('sends the starter the card the user saw (%s)', async (command, card) => {
  const f = await fixture()
  const b = await branchOn(f, command)
  await until(async () => (await b.sent()).some((m) => m.to === 1))
  expect((await b.sent()).filter((m) => m.to === 'user').map((m) => m.text)).toEqual([card])
  expect((await b.sent()).find((m) => m.to === 1)?.text).toBe(card)
})
// Review of 01ad71f4: input queued during the ask's round landed after its results, and a transcript scan for them
// sent the waking agent "ended its turn without an answer".
it('sends the starter the ask when input queued during its round lands after it', async () => {
  const f = await fixture()
  const b = await branchOn(f, 'ASKHOLD')
  await until(f.holding)
  await b.branch.submit({ type: 'input', content: 'Later input' }, context)
  f.hold.release()
  await until(async () => (await b.sent()).some((m) => m.to === 1))
  expect((await b.sent()).find((m) => m.to === 1)?.text).toBe('Held card')
})
it('atomically admits only one answer-card reply through the Messages service', async () => {
  const f = await fixture()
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
  expect((await f.log())!.messages.filter((m) => !m.report).map((m) => [m.from, m.to])).toEqual([
    [workerId, 1],
  ])
  const view = await (await f.opened.harness.conversation(workerId, context))!.context(context)
  expect(JSON.stringify(view.entries)).toContain('Use message only to update #1')

  const run = await child(false)
  await send(run, 'user')
  expect((await f.log())!.messages.at(-1)).toMatchObject({ from: run, to: 'user' })
})
it('refuses self, unknown ids and unknown names with valid names', async () => {
  const f = await fixture()
  await f.send('999')
  await f.send('@missing')
  expect(f.observed.join('\n')).toContain('Unknown conversation')
  expect(f.observed.join('\n')).toContain('@scout')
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
it('queues a busy recipient as follow-up, or steers its current run; @ultimate and a parent steer by default', async () => {
  // The fixture's sender, #1, is @ultimate unless the case hands that role to another conversation.
  // RevenueHunt #766889: a coordinator's correction to its busy worker, sent as a follow-up by default, arrived
  // only after the worker had reported and started its next run, which undid the worker's committed work.
  const cases = [
    { extra: { steer: false }, ultimate: true, subagent: false, steer: false },
    { extra: { steer: true }, ultimate: false, subagent: false, steer: true },
    { extra: {}, ultimate: true, subagent: false, steer: true },
    { extra: {}, ultimate: false, subagent: false, steer: false },
    { extra: {}, ultimate: false, subagent: true, steer: true },
    { extra: { steer: false }, ultimate: false, subagent: true, steer: false },
  ]
  for (const { extra, ultimate, subagent, steer } of cases) {
    const f = await fixture()
    if (!ultimate)
      await f.opened.harness.commit(async (tx) => {
        ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = 999 as ConversationId
      }, context)
    const recipient = subagent ? await worker(f) : f.recipient
    await recipient.submit({ type: 'input', content: 'HOLD' }, context)
    await until(f.holding)
    await f.send(String(recipient.id), 'Busy message', extra)
    const page = await f.host.scanSubmissions(
      { conversationId: recipient.id },
      100,
      undefined,
      context,
    )
    expect(page.items.find((s) => s.requestId === 'board:1')).toMatchObject({ status: 'queued' })
    expect(f.observed.some((t) => t.startsWith('Message from') && t.includes('Busy message'))).toBe(
      false,
    )
    f.hold.release()
    await until(async () => (await f.log())!.messages[0]?.answer !== undefined)
    expect(f.observed.some((t) => t.startsWith('Message from') && t.includes('Busy message'))).toBe(
      true,
    )
    const view = await recipient.context(context)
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
it("steers the user's answer into the asker's current run", async () => {
  // The user's rule: answering a question is never a follow-up. An answer queued for after the run
  // reached the asker only once it had finished the work the answer was meant to decide.
  const f = await fixture()
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND ' + JSON.stringify({ to: 'user', text: 'Which option?' }) },
      context,
    )
  ).wait(context)
  const question = (await f.log())!.messages.at(-1)!
  await f.recipient.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  await f.service().answer(question.id, 'Option 1', context)
  f.hold.release()
  await until(() => f.observed.some((t) => t.startsWith('Message from') && t.includes('Option 1')))
  expect(f.observed).not.toContain('released')
  const view = await f.recipient.context(context)
  expect(view.entries.findLast((e) => e.kind === 'board.message')?.data).toMatchObject({
    text: 'Option 1',
    delivery: 'steer',
  })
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
import { landingPending, Workspaces } from ${JSON.stringify(resolve('extensions/workspaces/workspaces.ts'))}
export default (host) => {
  host.implement(SubagentsApi, { residents: async () => [] })
  host.implement(WorkspacesApi, { doc: Workspaces, landingPending, settleLanded: async () => {}, get: async () => undefined })
  host.implement(ConversationsApi, { concludedIn: async () => new Set(), concludedOnceIn: async () => new Set(), ownerIn: async (_tx, id) => id })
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
    const f = await fixture(sendGate)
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
    const f = await fixture(pause)
    const tool = (await f.opened.root.agent(context)).deferred.find(
      (candidate) => candidate.name === 'branch',
    )!
    await f.opened.harness.commit(async (tx) => {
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
    await until(
      async () =>
        (await f.log())?.messages.some(
          (m) => m.from === created[0] && m.to === 1 && m.report === true,
        ) ?? false,
    )
    expect(await branches()).toEqual(created)
    await f.opened.root.waitForIdle(context)
    expect(await f.opened.harness.snapshot(BranchReceipts, pause.taskId!, context)).toBeUndefined()
    expect((await f.log())!.messages.filter((message) => message.to === created[0])).toMatchObject([
      { from: 1, text: 'Explore durably', reply: false },
    ])
    expect(
      (await f.log())!.messages.filter(
        (message) => message.from === created[0] && message.to === 1 && message.report === true,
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
  await until(async () => (await f.log())!.messages[0]?.state === 'delivered')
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
  await until(async () => (await f.log())?.messages[0]?.state === 'delivered')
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
    if (tool) await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
  }, context)
}
async function branched(f: Awaited<ReturnType<typeof fixture>>, prompt = 'Explore') {
  await enableBranch(f)
  await (
    await f.opened.root.submit(
      { type: 'input', content: 'BRANCH ' + JSON.stringify({ prompt, isolated: false }) },
      context,
    )
  ).wait(context)
  const id = (await f.log())!.messages.findLast((m) => m.from === 1 && m.text === prompt)!
    .to as ConversationId
  const branch = (await f.opened.harness.conversation(id, context))!
  const from = async () => (await f.log())!.messages.filter((m) => m.from === id)
  await until(async () => (await from()).some((m) => m.to === 1 && m.report === true))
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
    await (await branch.submit({ type: 'input', content }, context)).wait(context)
    await settled()
  }
  await settled()
  return { id, branch, from, later, settled }
}
it('refuses reply-expected messages between peers and from a branch to its starter', async () => {
  const f = await fixture()
  const error = 'message is one-way, so leave out reply: true'
  const peer = `#${f.recipient.id}`
  await f.send(peer, 'Rejected peer request', { reply: true })
  expect(f.observed).toContainEqual(expect.stringContaining(error))
  expect((await f.log())!.messages).toEqual([])

  await f.send(peer, 'Peer update', { reply: false })
  await until(async () => (await f.log())?.messages[0]?.state === 'delivered')
  const [update] = (await f.log())!.messages
  expect(update).toMatchObject({ from: 1, to: f.recipient.id, reply: false })
  const sent = await eventHost(() => f.opened.harness, 'test').eventLog.recent({
    events: [MessageSent],
  })
  expect(sent.map((event) => event.data)).toEqual([
    { message: update.id, from: 1, to: f.recipient.id, reply: false, steer: true },
  ])

  const b = await branched(f)
  const before = f.observed.length
  await b.later('SEND {"to":"#1","text":"Rejected branch request","reply":true}')
  expect(f.observed.slice(before)).toContainEqual(expect.stringContaining(error))
  expect((await b.from()).map((m) => m.text)).not.toContain('Rejected branch request')
  await b.later('SEND {"to":"#1","text":"Branch update","reply":false}')
  expect((await b.from()).find((m) => m.text === 'Branch update')).toMatchObject({
    from: b.id,
    to: 1,
    reply: false,
    state: 'delivered',
  })
})
it('stores the first branch message one-way and brings its answer to the starter as a report', async () => {
  const f = await fixture()
  const b = await branched(f)
  const messages = (await f.log())!.messages
  expect(messages).toMatchObject([
    { from: 1, to: b.id, text: 'Explore', reply: false, state: 'delivered' },
    {
      from: b.id,
      to: 1,
      text: expect.stringContaining('Answer: Message from #1 (@ultimate):\nExplore'),
      reply: false,
      report: true,
      state: 'delivered',
    },
  ])
  expect(messages[1].re).toBeUndefined()
  expect((await placed(f, 1, messages[1].id))?.input).toBe(true)
  expect(f.observed).toContainEqual(
    expect.stringContaining('Your final answer reaches #1 (@ultimate) as your report.'),
  )
})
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
    ;(await tx.doc(Started, b.id)).by = triage.id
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
it("keeps a thread's question answered inside the thread out of main", async () => {
  const f = await fixture()
  const thread = f.recipient
  await f.opened.harness.commit(async (tx) => {
    Object.assign(await tx.doc(Thread, thread.id), {
      source: ROOT_CONVERSATION_ID,
      root: ROOT_CONVERSATION_ID,
    })
  }, context)
  const kinds = async (id: ConversationId) =>
    (await (await f.opened.harness.conversation(id, context))!.context(context)).entries.map(
      (entry) => entry.kind,
    )
  const question = await sendMessage(
    f.host,
    thread.id,
    { to: 'user', text: 'Pick one', questions: [{ text: 'A?', kind: 'confirm' }] },
    context,
  )
  await actions.answer({ messageId: question, text: 'Yes', in: thread.id }, f.action())
  await until(async () => (await kinds(thread.id)).includes('pi.assistant'))
  expect(await kinds(thread.id)).toContain('board.message')
  expect(await kinds(ROOT_CONVERSATION_ID)).not.toContain('board.answered')
})
it('keeps one open card per branch: a new ask replaces the old one, still answerable, and conclusion closes both', async () => {
  const f = await fixture()
  const b = await branched(f)
  const ask = async (text: string) => {
    await b.later(
      'SEND ' +
        JSON.stringify({ to: 'user', text, questions: [{ text: `${text}?`, kind: 'confirm' }] }),
    )
    return (await b.from()).findLast((m) => m.to === 'user')!
  }
  const message = async (id: number) => (await f.log())!.messages.find((m) => m.id === id)
  const open = async () => (await f.service().openQuestions(context)).map((q) => q.message)

  const first = await ask('First')
  const second = await ask('Second')
  expect(await message(first.id)).toMatchObject({
    state: 'dismissed',
    closed: { replacedBy: second.id },
  })
  expect(await open()).toEqual([second.id])
  await expect(f.service().dismiss(first.id, context)).rejects.toThrow('no longer open')

  await f.service().answer(first.id, 'Q: First?\nA: Yes', context)
  await b.settled()
  expect(await message(first.id)).toMatchObject({ state: 'answered' })
  expect(f.observed).toContainEqual(
    expect.stringContaining(
      `Answer to message ${first.id}, which your message ${second.id} replaced:\nQ: First?\nA: Yes`,
    ),
  )
  expect(f.transcripts.join('\n')).toContain(`It replaces your open question (message ${first.id})`)

  const third = await ask('Third')
  expect(await open()).toEqual([third.id])
  await f.opened.harness.commit(async (tx) => {
    const ui = await tx.doc(UiState, ROOT_CONVERSATION_ID)
    ui['ext.conversations.concluded'] = [b.id]
    await f.host.emit(tx, Concluded, { conversations: [b.id], by: 'user' })
  }, context)
  await f.reactorsSettled()
  for (const id of [second.id, third.id])
    expect(await message(id)).toMatchObject({ state: 'dismissed', closed: { concluded: true } })
  expect(await open()).toEqual([])
  expect((await f.log())!.messages.filter((m) => m.to === b.id && m.from === 'user')).toHaveLength(
    1,
  )
})
it('forwards images into a new branch with its prompt', async () => {
  const f = await fixture()
  const tool = (await f.opened.root.agent(context)).deferred.find((t) => t.name === 'branch')!
  await f.opened.harness.commit(async (tx) => {
    await configure(tx, f.opened.root.id, { modelTools: { add: [tool] } })
  }, context)
  await submitWithImages(
    f,
    'BRANCH ' + JSON.stringify({ prompt: 'Fix this card', isolated: false, images: 'latest' }),
    1,
  )
  await until(async () => (await f.log())?.messages[0]?.state === 'delivered')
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
  const branchView = await f.opened.harness.conversation(b.id, context)
  const answer = (await branchView!.context(context)).entries.findLast(
    (e) => e.kind === 'pi.assistant',
  )
  expect(routed.routed).toBe(answer?.id)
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
it("routes a branch's final answer as its report after it updated its starter mid-run", async () => {
  // ultimate-eval 20261115t1854 #106 replied to @ultimate's task and submitted in one round, then stopped later; its
  // landing card promised a report, and the final answer went nowhere, so @ultimate slept for 9 minutes.
  const f = await fixture()
  const started = branched(f, 'Build it, NOTETHENWORK')
  await until(f.holding)
  f.hold.release()
  const b = await started
  expect((await b.from()).filter((m) => m.to === 1).map((m) => [m.text, m.re, m.report])).toEqual([
    ['Built; landing follows', undefined, undefined],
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
it("reports a branch's final answer while its background command runs", async () => {
  const f = await fixture()
  const b = await branched(f)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)).started[b.id] = ['dev-server']
  }, context)
  await b.later('Done; the dev server keeps running')
  await until(async () => (await b.from()).length === 2)
  expect((await b.from())[1]).toMatchObject({ report: true })
})
it("leaves a branch's final answer as a note while its pending test runs, then reports once it ends", async () => {
  const f = await fixture()
  const b = await branched(f)
  const generations = async () =>
    (await f.opened.root.context(context)).entries.filter((e) => e.kind === 'pi.assistant').length
  const before = await generations()
  const run = await f.opened.harness.commit(async (tx) => {
    const task = await tx.createTask(asleep, null, {
      conversationId: ROOT_CONVERSATION_ID,
      ownership: { kind: 'conversation' },
      background: true,
    })
    ;(await tx.doc(PendingWork, ROOT_CONVERSATION_ID)).pending[b.id] = { [String(task)]: 'test' }
    return task
  }, context)
  await b.later('Waiting on tests…')
  await until(async () => (await b.from()).length === 2)
  await f.opened.root.waitForIdle(context)
  const [, whileRunning] = await b.from()
  expect(whileRunning).toMatchObject({ reply: false })
  expect(whileRunning.report).toBeUndefined()
  const note = await placed(f, 1, whileRunning.id)
  expect([note?.data, note?.input]).toEqual([
    expect.objectContaining({ delivery: 'note' }),
    undefined,
  ])
  expect(await generations()).toBe(before)

  await f.opened.harness.abortTask(run, context)
  await f.opened.harness.waitForTask(run, context)
  await b.later('Tests passed; done')
  await until(async () => (await b.from()).length === 3)
  await f.opened.root.waitForIdle(context)
  const [, , afterDone] = await b.from()
  expect(afterDone).toMatchObject({ to: 1, reply: false, report: true })
  const report = await placed(f, 1, afterDone.id)
  expect([report?.data, report?.input]).toEqual([
    expect.objectContaining({ delivery: 'followUp' }),
    true,
  ])
  expect(await generations()).toBeGreaterThan(before)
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
it('reports once to the starter when someone else concludes its branches, never to a concluded starter', async () => {
  const f = await fixture()
  const b = await branched(f)
  const c = await branched(f, 'Explore more')
  const conclude = (ids: number[], by: 'user' | 'landing' | number) =>
    f.opened.harness.commit(async (tx) => {
      const ui = await tx.doc(UiState, ROOT_CONVERSATION_ID)
      const before = (ui['ext.conversations.concluded'] as number[] | undefined) ?? []
      ui['ext.conversations.concluded'] = [...before, ...ids]
      await f.host.emit(tx, Concluded, { conversations: ids as ConversationId[], by })
    }, context)
  await f.send(`#${b.id}`, 'One more thing\nHOLD')
  await until(f.holding)
  await conclude([b.id], 'landing')
  await conclude([b.id], b.id)
  await conclude([b.id], 1)
  await f.reactorsSettled()
  expect(await b.from()).toHaveLength(1)
  await conclude([b.id, c.id], 'user')
  await f.reactorsSettled()
  await until(async () => (await b.from()).length === 2 && (await c.from()).length === 2)
  for (const branch of [b, c])
    expect((await branch.from())[1]).toMatchObject({
      to: 1,
      report: true,
      text: expect.stringContaining(
        `concluded by the user. If its work still matters, read it with ultimate.entries(${branch.id})`,
      ),
    })
  await conclude([1, b.id], 'user')
  await f.reactorsSettled()
  expect(await b.from()).toHaveLength(2)
  f.hold.release()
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
          conversationId: b.id,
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
          conversationId: b.id,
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
it("keeps a landed branch open while an idle worker's test result is still owed", async () => {
  // Review of bedd54a3: the landing checked only the branch's own pending work and concluded it, so the worker's
  // result was dropped; a task that ended without delivering must not hold the branch open.
  const f = await fixture()
  const b = await branched(f)
  const run = await f.opened.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: b.id,
      background: true,
    })
    const { id } = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })
    ;(await tx.doc(Subagents, b.id)).agents[String(id)] = {
      conversationId: id,
      agent: 'worker',
      background: true,
    }
    const task = await tx.createTask(asleep, null, {
      conversationId: ROOT_CONVERSATION_ID,
      ownership: { kind: 'conversation' },
      background: true,
    })
    ;(await tx.doc(PendingWork, ROOT_CONVERSATION_ID)).pending[id] = { [String(task)]: 'test' }
    return task
  }, context)
  expect(await f.opened.harness.commit((tx) => working(tx, b.id), context)).toBe(true)
  await f.opened.harness.abortTask(run, context)
  await f.opened.harness.waitForTask(run, context)
  expect(await f.opened.harness.commit((tx) => working(tx, b.id), context)).toBe(false)
})
it("names the branch's starter in the card-answer footer and keeps non-branch footers unchanged", async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Pick an approach',
        questions: [{ text: 'Proceed?', kind: 'confirm' }],
      }),
  )
  const branchQuestion = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  await f.service().answer(branchQuestion.id, 'Q: Proceed?\nA: Yes', context)
  await b.settled()
  expect(f.observed).toContain(
    `Message from user:\nAnswer to message ${branchQuestion.id}:\nQ: Proceed?\nA: Yes\nAnswer here; the user reads your answer and it is also sent to #1 automatically (waking it once nothing is under way; otherwise as a note). Do not call message to repeat it.`,
  )

  await f.send('user', 'Confirm root', { questions: [{ text: 'Continue?', kind: 'confirm' }] })
  const rootQuestion = (await f.log())!.messages.find((m) => m.from === 1 && m.to === 'user')!
  await f.service().answer(rootQuestion.id, 'Q: Continue?\nA: Yes', context)
  await b.settled()
  expect(f.observed).toContain(
    `Message from user:\nAnswer to message ${rootQuestion.id}:\nQ: Continue?\nA: Yes\nAnswer here; your answer is sent to user automatically. Do not use message to reply.`,
  )
  const branchEntries = await b.branch.context(context)
  expect(JSON.stringify(branchEntries.entries)).toContain(
    'Direct chat the user types in your conversation stays between you and them (#1 gets a quiet note)',
  )
})
it("leaves an open branch's answer to direct typed user chat as a note, while card answers, starter messages and non-device retries still wake the starter", async () => {
  const f = await fixture()
  const b = await branched(f)
  const generations = async () =>
    (await f.opened.root.context(context)).entries.filter((e) => e.kind === 'pi.assistant').length
  const before = await generations()

  await (
    await b.branch.submit(
      {
        type: 'input',
        content: 'What does + Legacy mean?',
        entry: { kind: 'pi.user', data: { device: 'desktop chrome on linux' } },
      },
      context,
    )
  ).wait(context)
  await b.settled()
  const typed = (await b.from()).at(-1)!
  expect(typed).toMatchObject({ to: 1, text: 'Answer: What does + Legacy mean?', reply: false })
  expect(typed.report).toBeUndefined()
  expect([(await placed(f, 1, typed.id))?.data, (await placed(f, 1, typed.id))?.input]).toEqual([
    expect.objectContaining({ delivery: 'note' }),
    undefined,
  ])
  expect(await generations()).toBe(before)

  // Non-device input (e.g. watchdog retry) still reports and wakes the starter.
  await (await b.branch.submit({ type: 'input', content: 'Retry' }, context)).wait(context)
  await b.settled()
  const retry = (await b.from()).at(-1)!
  expect(retry).toMatchObject({ to: 1, text: 'Answer: Retry', report: true })
  expect([(await placed(f, 1, retry.id))?.data, (await placed(f, 1, retry.id))?.input]).toEqual([
    expect.objectContaining({ delivery: 'followUp' }),
    true,
  ])

  // Starter-triggered work still reports and wakes the starter.
  const countBeforeStarter = (await b.from()).length
  await f.send(`#${b.id}`, 'Check this', { reply: false })
  await until(async () => (await b.from()).length > countBeforeStarter)
  await b.settled()
  const starterReply = (await b.from()).at(-1)!
  expect(starterReply).toMatchObject({ to: 1, report: true })
  expect([
    (await placed(f, 1, starterReply.id))?.data,
    (await placed(f, 1, starterReply.id))?.input,
  ]).toEqual([expect.objectContaining({ delivery: 'followUp' }), true])

  // Answering the branch's ask card in an open branch still reports and wakes the starter.
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Pick one',
        questions: [{ text: 'Ship?', kind: 'confirm' }],
      }),
  )
  const question = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  await f.service().answer(question.id, 'Q: Ship?\nA: Yes', context)
  await b.settled()
  const cardReply = (await b.from()).findLast((m) => m.to === 1)!
  expect(cardReply).toMatchObject({ to: 1, report: true })
  expect([
    (await placed(f, 1, cardReply.id))?.data,
    (await placed(f, 1, cardReply.id))?.input,
  ]).toEqual([expect.objectContaining({ delivery: 'followUp' }), true])
})
it('routes automations, background exits, peer messages and extension wakes as quiet notes while keeping subagent reports and continuations waking', async () => {
  const f = await fixture()
  const b = await branched(f)
  const generations = async () =>
    (await f.opened.root.context(context)).entries.filter((e) => e.kind === 'pi.assistant').length
  const before = await generations()

  for (const [kind, content] of [
    ['automations.fired', 'Automation A1 fired'],
    ['coding-tools.background-ended', 'Background process exited with code 0'],
    ['watcher.changed', 'PR checks still pending'],
  ] as const) {
    await (
      await b.branch.submit({ type: 'input', content, entry: { kind, data: {} } }, context)
    ).wait(context)
    await b.settled()
    const routed = (await b.from()).at(-1)!
    expect(routed).toMatchObject({ to: 1, text: `Answer: ${content}`, reply: false })
    expect(routed.report).toBeUndefined()
    expect([(await placed(f, 1, routed.id))?.data, (await placed(f, 1, routed.id))?.input]).toEqual(
      [expect.objectContaining({ delivery: 'note' }), undefined],
    )
  }

  // One-way peer message stays quiet too.
  await (
    await f.recipient.submit(
      {
        type: 'input',
        content: `SEND ${JSON.stringify({ to: `#${b.id}`, text: 'Peer FYI', reply: false })}`,
      },
      context,
    )
  ).wait(context)
  await b.settled()
  const peerReply = (await b.from()).at(-1)!
  expect(peerReply.report).toBeUndefined()
  expect([
    (await placed(f, 1, peerReply.id))?.data,
    (await placed(f, 1, peerReply.id))?.input,
  ]).toEqual([expect.objectContaining({ delivery: 'note' }), undefined])
  expect(await generations()).toBe(before)

  // Internal continuations of starter work still wake the starter.
  for (const kind of [
    'lineage.woken',
    'workspaces.lander',
    'watchdog.failure',
    'tester.result',
  ] as const) {
    const countBefore = (await b.from()).length
    await (
      await b.branch.submit(
        { type: 'input', content: `Resume ${kind}`, entry: { kind, data: {} } },
        context,
      )
    ).wait(context)
    await until(async () => (await b.from()).length > countBefore)
    await b.settled()
    const reply = (await b.from()).at(-1)!
    expect(reply).toMatchObject({ to: 1, report: true })
    expect([(await placed(f, 1, reply.id))?.data, (await placed(f, 1, reply.id))?.input]).toEqual([
      expect.objectContaining({ delivery: 'followUp' }),
      true,
    ])
  }

  // Own subagent report wakes the starter once the branch finishes with it.
  const child = await f.opened.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: b.id,
      background: true,
    })
    const { id } = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })
    ;(await tx.doc(Subagents, b.id)).agents[String(id)] = {
      conversationId: id,
      agent: 'worker',
      background: true,
    }
    return id
  }, context)
  const countBeforeChild = (await b.from()).length
  await (
    await b.branch.submit(
      {
        type: 'input',
        content: 'Subagent finished',
        entry: {
          kind: 'board.message',
          data: { id: 999, from: child, text: 'Subagent finished', reply: false },
        },
      },
      context,
    )
  ).wait(context)
  await until(async () => (await b.from()).length > countBeforeChild)
  await b.settled()
  const childReply = (await b.from()).at(-1)!
  expect(childReply).toMatchObject({ to: 1, report: true })
  expect([
    (await placed(f, 1, childReply.id))?.data,
    (await placed(f, 1, childReply.id))?.input,
  ]).toEqual([expect.objectContaining({ delivery: 'followUp' }), true])

  // A quiet wake queued behind starter work still delivers the owed report once the branch stops idle,
  // and a later standalone quiet wake goes back to being a note.
  await b.branch.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  const firstHold = f.hold
  await b.branch.submit(
    { type: 'input', content: 'HOLD', entry: { kind: 'watcher.changed', data: {} } },
    context,
  )
  await until(
    async () => (await f.opened.harness.snapshot(InboxDoc, b.id, context))!.items.length === 1,
  )
  const countBeforeOwed = (await b.from()).length
  f.holdAgain()
  firstHold.release()
  await until(f.holding)
  await until(async () => (await b.from()).length > countBeforeOwed)
  expect((await b.from()).at(-1)?.report).toBeUndefined()
  f.hold.release()
  await b.settled()
  const owed = (await b.from()).slice(countBeforeOwed)
  expect(owed).toMatchObject([
    { to: 1, text: 'Done', reply: false },
    { to: 1, text: 'Done', reply: false, report: true },
  ])
  expect(owed[0].report).toBeUndefined()

  await (
    await b.branch.submit(
      { type: 'input', content: 'Still pending', entry: { kind: 'watcher.changed', data: {} } },
      context,
    )
  ).wait(context)
  await b.settled()
  expect((await b.from()).at(-1)?.report).toBeUndefined()
})
it("leaves a concluded branch's answers to the user talking in it as notes, and still reports the starter's work", async () => {
  // A user kept talking to three branches @ultimate had concluded: typing reopened each one, every answer woke
  // @ultimate, and @ultimate concluded the branch again, once aborting the answer the user was waiting for.
  const f = await fixture()
  const b = await branched(f)
  await f.opened.harness.commit(async (tx) => {
    const ui = await tx.doc(UiState, ROOT_CONVERSATION_ID)
    ui['ext.conversations.concluded'] = [b.id]
    ui['ext.conversations.concludedAt'] = { [b.id]: Date.now() }
  }, context)
  // The user's input reopens it, as the conversations extension's beforeInput hook does.
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = []
  }, context)
  await (
    await b.branch.submit(
      {
        type: 'input',
        content: 'Are we done?',
        entry: { kind: 'pi.user', data: { device: 'desktop chrome on linux' } },
      },
      context,
    )
  ).wait(context)
  await b.settled()
  const answer = (await b.from()).at(-1)!
  expect(answer).toMatchObject({ to: 1, text: 'Answer: Are we done?' })
  expect(answer.report).toBeUndefined()
  expect([(await placed(f, 1, answer.id))?.data, (await placed(f, 1, answer.id))?.input]).toEqual([
    expect.objectContaining({ delivery: 'note' }),
    undefined,
  ])
  // Work the starter gives it reports as before.
  await f.send(`#${b.id}`, 'One more check', { reply: false })
  await until(async () => (await b.from()).length === 3)
  await b.settled()
  expect((await b.from()).at(-1)).toMatchObject({ to: 1, report: true })
  // Input no person typed (an agent driving the browser, a watchdog retry) still reports.
  await (await b.branch.submit({ type: 'input', content: 'Retry' }, context)).wait(context)
  await b.settled()
  expect((await b.from()).at(-1)).toMatchObject({ to: 1, text: 'Answer: Retry', report: true })
  // Unlike an open branch, a card answer in a once-concluded branch stays a quiet note.
  await b.later(
    'SEND ' +
      JSON.stringify({
        to: 'user',
        text: 'Follow up?',
        questions: [{ text: 'More?', kind: 'confirm' }],
      }),
  )
  const question = (await f.log())!.messages.find((m) => m.from === b.id && m.to === 'user')!
  await f.service().answer(question.id, 'Q: More?\nA: No', context)
  await b.settled()
  const cardReply = (await b.from()).findLast((m) => m.to === 1)!
  expect(cardReply.report).toBeUndefined()
  expect([
    (await placed(f, 1, cardReply.id))?.data,
    (await placed(f, 1, cardReply.id))?.input,
  ]).toEqual([expect.objectContaining({ delivery: 'note' }), undefined])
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
it("wakes the starter with a branch's message sent with wake: true", async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.later('SEND ' + JSON.stringify({ to: '#1', text: 'Relay to #9: stop', wake: true }))
  const sent = (await b.from()).find((m) => m.text === 'Relay to #9: stop')!
  const view = await f.opened.root.context(context)
  const woke = view.entries.find(
    (e) => e.kind === 'board.message' && (e.data as { id?: number })?.id === sent.id,
  )
  expect(woke?.data).not.toMatchObject({ delivery: 'note' })
  expect(woke?.input).toBeDefined()
})
it('still wakes the starter when a sibling’s one-way message queues behind the last work run', async () => {
  const f = await fixture()
  const b = await branched(f)
  await b.branch.submit({ type: 'input', content: 'HOLD' }, context)
  await until(f.holding)
  const firstHold = f.hold
  await sendMessage(f.host, f.recipient.id, { to: `#${b.id}`, text: 'Follow-up\nHOLD' }, context)
  await until(
    async () => (await f.opened.harness.snapshot(InboxDoc, b.id, context))!.items.length === 1,
  )
  f.holdAgain()
  firstHold.release()
  await until(f.holding)
  await until(async () => (await b.from()).some((m) => m.text === 'Done'))
  expect((await b.from()).at(-1)?.report).toBeUndefined()
  f.hold.release()
  await b.settled()
  expect((await b.from()).slice(1)).toMatchObject([
    { to: 1, text: 'Done', reply: false },
    { to: 1, text: 'Done', reply: false, report: true },
  ])
  expect((await b.from()).slice(1).filter((m) => m.report)).toHaveLength(1)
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
    report: true,
    text: 'Scope changed. Proceed?\n1. Yes\n2. No',
  })
  expect(routed.re).toBeUndefined()
  // @ultimate woke and answered; that answer is to a one-way message, so nothing goes back to the branch.
  const root = await f.opened.root.context(context)
  const input = root.entries.find(
    (e) => MessageEntry.is(e) && e.data.id === routed.id && e.input === true,
  )
  expect(input?.data).toMatchObject({ id: routed.id, delivery: 'followUp' })
  expect(root.entries.at(-1)?.kind).toBe('pi.assistant')
  expect((await f.log())!.messages.filter((m) => m.to === b.id)).toHaveLength(2)
  expect(await b.from()).toHaveLength(2)
})
it('recovers once after input placement, before the recipient settles', async () => {
  const f = await fixture()
  await f.send(String(f.recipient.id), 'HOLD')
  await until(f.holding)
  await f.opened.close()
  await f.open()
  f.hold.release()
  await until(async () => (await f.log())?.messages[0]?.answer !== undefined)
  expect((await f.log())!.messages).toMatchObject([
    { from: 1, to: f.recipient.id, reply: false, state: 'delivered', answer: expect.any(Number) },
  ])
  const view = await (await f.opened.harness.conversation(f.recipient.id, context))!.context(
    context,
  )
  expect(view.entries.filter((e) => e.kind === 'board.message')).toHaveLength(1)
})
/** The pause extension's actions over the fixture's harness. */
function pauser(f: Awaited<ReturnType<typeof fixture>>) {
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    harness: () => f.opened.harness,
    hold: () => f.opened.harness.hold(),
    release: () => f.opened.harness.release(),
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
const from = { project: 'poe2-rust', machine: machineHostname() }
it("delivers another Ultimate's one-way message to @ultimate only, labelled as it, once per key", async () => {
  const other = await otherUltimate(() => [200, { result: 7 }])
  const f = await remoteFixture(other.url)
  const post = { key: 'k1', text: 'Start a branch that adds X', reply: false, from }
  const id = await actions.remote(post, f.action())
  // A repeated post (a retry, a replay) returns the first delivery and delivers nothing new.
  expect(await actions.remote(post, f.action())).toBe(id)
  await until(async () => (await f.log())!.messages.at(-1)?.answer !== undefined)
  expect((await f.log())!.messages.filter((m) => m.from === 'remote')).toMatchObject([
    { id, to: ROOT_CONVERSATION_ID, reply: false, remote: { ...from, key: 'k1' } },
  ])
  // Only @ultimate's own conversation got it, and it reads who sent it and how to answer, never the user.
  const delivered = f.observed.filter((text) => text.includes('Start a branch that adds X'))
  expect(delivered).toHaveLength(1)
  expect(delivered[0]).toContain(
    `Message from @ultimate@poe2-rust on ${machineHostname()} (another project's Ultimate, not the user):`,
  )
  expect(delivered[0]).toContain(
    `message {to: "project:poe2-rust", machine: "${machineHostname()}", text}`,
  )
  // Its answer stays here: nothing posts back.
  expect(other.posted).toEqual([])
})
/** The text of conversation `id`'s newest tool result. */
async function lastResult(f: Awaited<ReturnType<typeof fixture>>, id = ROOT_CONVERSATION_ID) {
  const conversation = (await f.opened.harness.conversation(id, context))!
  const results = (await conversation.context(context)).entries.filter(
    (e) => e.kind === 'pi.tool-result',
  )
  return JSON.stringify(results.at(-1)?.model ?? null)
}
it("messages another project's @ultimate one-way, and refuses reply: true at both ends", async () => {
  const other = await otherUltimate(() => [200, { result: 41 }])
  const f = await remoteFixture(other.url)
  await f.send('project:poe2-rust', 'Did it land?', { reply: true })
  expect(await lastResult(f)).toContain('A message to another project is one-way')
  expect(other.posted).toEqual([])
  await f.send('project:poe2-rust', 'A note', { wake: false })
  expect(await lastResult(f)).toContain('carries only text: leave out wake, steer and images')
  expect(other.posted).toEqual([])
  for (const reply of [undefined, false]) {
    await f.send('project:poe2-rust', 'Landed abc.', reply === undefined ? {} : { reply })
    expect(await lastResult(f)).toContain('delivered to poe2-rust as its message 41.')
  }
  expect(other.posted.map((p) => p.body)).toEqual(
    Array(2).fill(
      expect.objectContaining({
        reply: false,
        from: { project: 'ultimate', machine: machineHostname() },
      }),
    ),
  )
  expect((await f.log())!.messages.filter((m) => m.to === 'remote')).toMatchObject(
    [0, 1].map(() => ({
      reply: false,
      state: 'delivered',
      remote: { project: 'poe2-rust', id: 41 },
    })),
  )
  // An older Ultimate that still asks for a reply gets a loud refusal, and nothing is delivered.
  await expect(
    actions.remote({ key: 'old', text: 'Status?', reply: true, from }, f.action()),
  ).rejects.toThrow(
    `takes only one-way messages: update Ultimate on ${machineHostname()}, or send with reply: false.`,
  )
  expect((await f.log())!.messages.filter((m) => m.from === 'remote')).toEqual([])
  await (
    await f.recipient.submit(
      { type: 'input', content: 'SEND {"to":"project:poe2-rust","text":"Hi"}' },
      context,
    )
  ).wait(context)
  expect(await lastResult(f, f.recipient.id)).toContain(
    "Only @ultimate messages another project's Ultimate",
  )
  expect(other.posted).toHaveLength(2)
})
it('posts a cross-project message a crash cut off once, after the restart, and settles it delivered', async () => {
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
  await f.opened.root.submit(
    { type: 'input', content: 'SEND {"to":"project:poe2-rust","text":"Crash me"}' },
    context,
  )
  await until(() => keys.length === 1)
  await f.opened.close()
  await f.open()
  f.opened.harness.resume()
  // The rerun message call finds its receipt: one logged message, posted again under the same key.
  await until(async () =>
    (await lastResult(f)).includes('delivered to poe2-rust as its message 12.'),
  )
  firstPostHangs.release()
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])
  expect((await f.log())!.messages.filter((m) => m.to === 'remote')).toMatchObject([
    { state: 'delivered', remote: { project: 'poe2-rust', id: 12 } },
  ])
})
it('stops an outstanding cross-project message with its conversation and marks it failed', async () => {
  const neverAnswers = gate()
  const other = createServer(async (request, response) => {
    for await (const chunk of request) void chunk
    await neverAnswers.promise
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"result":1}')
  })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  servers.push(other)
  const f = await remoteFixture(`http://127.0.0.1:${(other.address() as AddressInfo).port}`)
  await f.opened.root.submit(
    { type: 'input', content: 'SEND {"to":"project:poe2-rust","text":"Stop me"}' },
    context,
  )
  await until(async () => !!(await f.log())?.messages.some((m) => m.to === 'remote'))
  await f.opened.root.abort(context)
  neverAnswers.release()
  expect((await f.log())!.messages.find((m) => m.to === 'remote')).toMatchObject({
    state: 'failed',
    error: 'stopped',
  })
})
it('names the project when another Ultimate cannot be reached, and marks the message failed', async () => {
  const closed = await otherUltimate(() => [200, {}])
  servers.pop()!.close()
  const f = await remoteFixture(closed.url)
  await f.send('project:poe2-rust', 'Hi')
  expect(await lastResult(f)).toContain(`poe2-rust on this machine did not answer at ${closed.url}`)
  expect((await f.log())!.messages.at(-1)).toMatchObject({ to: 'remote', state: 'failed' })
  const stopped = await remoteFixture()
  await stopped.send('project:poe2-rust', 'Hi')
  expect(await lastResult(stopped)).toContain('poe2-rust is not running on this machine')
})
