import { parseEntryId, parseConversationId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  GenerationResult,
  TaskId,
  Tx,
  EntryId,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { bool, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineExtension,
  defineTask,
  defineTool,
  GenerationTask,
  hook,
  hookTask,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  section,
  ToolResultEntry,
  ToolTask,
} from '@earendil-works/pi-durable'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Branches, WorkspacesApi } from '../workspaces/api.ts'
import { Standing, SubagentsApi } from '../subagents/api.ts'
import { LineageApi, Replies } from '../lineage/api.ts'
import { Judgements, Messages, MessagesApi, MessageSent } from './api.ts'
import { gist, openQuestion, openQuestionsNote, questionsParameter } from './questions.ts'
import { callerOf } from './caller.shared.ts'
import { AskAnswers, answerText } from './answer.ts'
import { ASK } from './ask.shared.ts'
import { CallerAction, SettleAction } from './refs.ts'
import type { Via } from './refs.ts'
import { implementAction } from '../../lib/actions.ts'
import { imagesParameter, SCAN_PAGE } from './images.ts'
import { owed, parentOf, resolveRecipient, Serving, Started, starterOf } from './addresses.ts'
import { Concluded } from '../conversations/api.ts'
import { dropped } from './outcomes.ts'
import {
  delivery,
  reconcileOutputs,
  retireOutput,
  runEnded,
  settle,
  submitOutput,
} from './delivery.ts'
import type { ForRun } from '../entries/refs.ts'
import { receiptOf, send } from './send.ts'
import type { Device } from '../../shared/events.ts'
import type { Context } from '@earendil-works/chord/context'
import { branchesConcluded, inputsFrom, route, working } from './route.ts'
import { isOwed } from '../../lib/message-state.shared.ts'
import {
  dismissTell,
  projectsSection,
  remoteAction,
  remoteReplyAction,
  tellTask,
  tell,
} from './remote.ts'
import { branchTool } from './branch.ts'
import { remoteProgress } from './progress.ts'
import { safeToRerun } from '../../lib/replay.ts'

const EVENTS_PER_PAGE = 5000

const EndRun = defineTask<null, { phase: 'end' }, { terminate: true }>({
  name: 'board.asked-ends-run',
  version: 1,
  initial: () => ({ phase: 'end' }),
  phases: {
    end: (_task, runtime, ctx) =>
      runtime.commit(
        () => ({
          status: 'terminal',
          outcome: { status: 'completed', result: { terminate: true } },
        }),
        ctx,
      ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})
export { gist, openQuestionsNote } from './questions.ts'
export const docs = [Messages, Started, Serving, Judgements]

async function openMessage(host: ExtensionHost, messageId: number, ctx: Context) {
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx)
  const message = log?.messages.find((m) => m.id === messageId)
  if (!message || !openQuestion(message)) throw new Error('These questions are no longer open')
  return message
}

async function answer(
  host: ExtensionHost,
  messageId: number,
  text: string,
  ctx: Context,
  options: {
    device?: Device
    via?: { via: Via; primary: number }
    call?: { taskId: TaskId; callId: string }
  } = {},
) {
  if (options.call) {
    const id = await receiptOf(host, options.call, ctx)
    if (id !== undefined) return id
  }
  const message = await openMessage(host, messageId, ctx)

  const settledOwnQuestionWithoutWake =
    options.via !== undefined && message.from === options.via.primary
  return send(
    host,
    'user',
    {
      to: `#${message.from}`,
      text,
      re: messageId,
      ...(settledOwnQuestionWithoutWake ? { reply: false } : {}),
    },
    ctx,
    {
      answerId: messageId,
      ...options.call,
      ...(settledOwnQuestionWithoutWake ? { note: true } : {}),
      device: options.device,
      ...(options.via ? { via: options.via.via } : {}),
    },
  )
}

async function dismiss(
  host: ExtensionHost,
  messageId: number,
  ctx: Context,
  options: {
    device?: Device
    via?: Via
    reason?: string
    call?: { taskId: TaskId; callId: string }
  } = {},
) {
  if (options.call) {
    const id = await receiptOf(host, options.call, ctx)
    if (id !== undefined) return id
  }
  const message = await openMessage(host, messageId, ctx)
  const { reason, call, ...rest } = options

  return send(
    host,
    'user',
    {
      to: `#${message.from}`,
      text: reason
        ? `Your question (message ${messageId}) is closed without an answer: ${reason}\nAsk again only if it still matters.`
        : `The user dismissed your question (message ${messageId}): ${gist(message)}\nIt is closed without an answer; ask again only if it still matters.`,
      reply: false,
      re: messageId,
      dismiss: true,
    },
    ctx,
    { answerId: messageId, note: true, ...call, ...rest },
  )
}

async function userRunInput(host: ExtensionHost, id: ConversationId, ctx: Context) {
  const run = (await host.harness().snapshot(LiveDoc, id, ctx))?.run
  let found: EntryId | undefined
  for (const submission of run?.inputs ?? []) {
    const record = await (await host.harness().submission(submission, ctx))?.status(ctx)
    if (record?.type !== 'input' || record.entry === undefined) continue
    const entry = await host.harness().commit((tx) => tx.entry(record.entry!), ctx)
    if (entry?.kind === 'pi.user') found = entry.id
  }
  return found
}

export const actions = {
  [CallerAction.name]: implementAction(CallerAction, async (args, { host }) => {
    const { conversation, call } = (args ?? {}) as Record<string, unknown>
    if (!Number.isSafeInteger(conversation) || (conversation as number) < 1)
      throw new Error('conversation must be a conversation id')
    if (typeof call !== 'string' || !call) throw new Error('call must be a tool call id')

    const scriptParentCallId = call.split('/')[0]
    return host.harness().commit(async (tx) => {
      let cursor: Parameters<Tx['scanEntries']>[2]
      do {
        const page = await tx.scanEntries(
          { conversationId: parseConversationId(Number(conversation)) },
          SCAN_PAGE,
          cursor,
        )
        const found = callerOf(page.items, scriptParentCallId)
        if (found) return { entry: found.id }
        cursor = page.next
      } while (cursor !== undefined)
      return {}
    }, BACKGROUND_CONTEXT)
  }),
  settle: implementAction(SettleAction, async (args, { host, conversationId }) => {
    const { messageId, text, dismiss: closing } = (args ?? {}) as Record<string, unknown>
    if (!Number.isSafeInteger(messageId)) throw new Error('messageId must be a message id')
    if (typeof text !== 'string' || !text.trim())
      throw new Error("text must hold the user's answer, or why the question no longer matters")
    if (closing !== undefined && typeof closing !== 'boolean')
      throw new Error('dismiss must be a boolean')
    const ctx = BACKGROUND_CONTEXT
    const primary = (await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate
    if (conversationId === undefined || conversationId !== primary)
      throw new Error("Only @ultimate settles the user's questions")
    const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx)
    if (log?.messages.some((m) => m.id === messageId && m.to === 'remote')) {
      if (!closing) throw new Error('A request to another project closes only with dismiss: true')
      return { id: await dismissTell(host, primary, messageId as number, text.trim(), ctx) }
    }
    const entry = await userRunInput(host, conversationId, ctx)
    const via = { conversation: conversationId, ...(entry === undefined ? {} : { entry }) }
    return {
      id: closing
        ? await dismiss(host, messageId as number, ctx, { via, reason: text.trim() })
        : await answer(host, messageId as number, text.trim(), ctx, { via: { via, primary } }),
    }
  }),
  remoteProgress,
  remote: remoteAction,
  remoteReply: remoteReplyAction,
  async addresses(_args: unknown, { host }: ActionContext) {
    const agents = await host.need(SubagentsApi).residents(BACKGROUND_CONTEXT)
    const index = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
    const conversations = host
      .conversations()
      .filter((c) => !c.parentConversationId)
      .toSorted((a, b) => (b.inputAt ?? b.id) - (a.inputAt ?? a.id))
      .slice(0, 50)
    return {
      agents: agents.map((a) => ({
        ...a,
        ...(index?.[a.name] === undefined ? {} : { id: index[a.name] }),
      })),
      conversations,
    }
  },
}

export const pollActions = ['remoteProgress']
export const userActions = ['remote', 'remoteReply']
export default function messages(host: ExtensionHost) {
  host.need(LineageApi)
  host.need(SubagentsApi)
  host.need(WorkspacesApi)
  host.onOpen(() => host.harness().commit((tx) => reconcileOutputs(host, tx), BACKGROUND_CONTEXT))

  host.react(
    'branch-owner-concluded',
    [Concluded],
    async (tx, event) => {
      if (!Concluded.is(event)) return
      await branchesConcluded(host, tx, event.data.conversations, event.data.by, event.id)
    },
    { from: 'now' },
  )

  host.implement(Branches, {
    starter: (id, ctx) => starterOf(host, id, ctx),
    working: (tx, id) => working(tx, id),
    reserveLanding: async (tx, id, result) => {
      const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
      const reservation = `landing:${result}` as const
      for (const { owner, pending } of Object.values(owners))
        if (owner.kind === 'branch' && owner.id === id && !pending.includes(reservation))
          pending.push(reservation)
    },
    retireLanding: async (tx, result) => {
      const by = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      if (by !== undefined)
        await retireOutput(host, tx, by, `landing:${result}`, 'The landing card was not delivered')
    },
    submitLanding: async (tx, to, input, id, result) => {
      await submitOutput(host, tx, to, input, { kind: 'branch', id }, `#${id}`, `landing:${result}`)
    },
  })
  host.implement(Replies, {
    replied: async (from, to, entry, ctx) =>
      Boolean(
        (await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx))?.messages.some(
          (m) => m.from === from && m.to === to && m.answer === entry,
        ),
      ),
    messaged: async (from, after) => {
      const found = new Set<ConversationId>()
      for (let since = after; ;) {
        const page = await host.eventLog.recent({
          events: [MessageSent],
          since,
          order: 'ascending',
          limit: EVENTS_PER_PAGE,
        })
        for (const { data } of page)
          if (data.from === from && typeof data.to === 'number' && data.to !== from)
            found.add(data.to)
        if (page.length < EVENTS_PER_PAGE) return [...found]
        since = page.at(-1)!.id
      }
    },
  })
  host.implement(MessagesApi, {
    answer: (messageId, text, ctx, device, call) =>
      answer(host, messageId, text, ctx, { device, call }),
    openQuestions: async (ctx) =>
      (
        (await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx))?.messages ?? []
      ).flatMap((m) =>
        openQuestion(m) && typeof m.from === 'number'
          ? [{ message: m.id, conversation: m.from, at: m.at, text: gist(m) }]
          : [],
      ),
    dismiss: (messageId, ctx, device, call) => dismiss(host, messageId, ctx, { device, call }),
    send: (from, input, requestId, ctx) => send(host, from, input, ctx, { requestId }),
    tell: (from, input, ctx) => tell(host, from, input, ctx),
    owed: (tx, to, automation) => owed(host, tx, to, automation),
    submitFire: (tx, to, input, { id, name }) =>
      submitOutput(host, tx, to, input, { kind: 'automation', id }, `automation ${id} "${name}"`),
    dropped: (tx, id, source, why) => dropped(host, tx, { kind: 'automation', id }, source, why),
    answerText,
  })
  const observeRun = async (
    conversationId: ConversationId,
    generation: TaskId,
    ctx: Context,
    terminated = false,
  ) => {
    const harness = host.harness()
    let by = (await harness.snapshot(Started, conversationId, ctx))?.by
    const down =
      by === undefined &&
      (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate === conversationId
    if (down) by = conversationId
    if (by === undefined || (down && terminated)) return
    await harness.commit(async (tx) => {
      const started = await tx.doc(Started, conversationId)
      const generationObserverAlreadyCreated =
        started.yielded !== undefined && started.yielded >= generation
      if (generationObserverAlreadyCreated) return
      if (!terminated) started.yielded = generation
      const after = started.lastRoute
      started.lastRoute = await tx.createTask(
        route(host),
        {
          generation: generation as TaskId<GenerationResult>,
          inputs: terminated
            ? []
            : [...((await tx.doc(LiveDoc, conversationId)).run?.inputs ?? [])],
          by,
          ...(down ? { down } : {}),
          ...(after !== undefined ? { after } : {}),
        },
        {
          ownership: { kind: 'conversation' },
          conversationId,
          background: true,
        },
      )
    }, ctx)
  }
  const answersBranch = async (
    input: { to: string; reply?: boolean },
    from: ConversationId,
    callId: string,
    ctx: Context,
  ) => {
    const branch = await resolveRecipient(host, input.to, from, ctx)
    if (typeof branch !== 'number') return { alone: false }
    return host.harness().commit(async (tx) => {
      const run = await inputsFrom(host, tx, from, branch)
      const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
      const paysRequest = log.messages.some((m) => m.from === branch && m.to === from && isOwed(m))
      if (paysRequest || input.reply === true || !run.ends) return { alone: run.alone }
      const newestFirst = (await tx.scanEntries({ conversationId: from }, SCAN_PAGE)).items
      const routed = callerOf(newestFirst.toReversed(), callId)?.id
      return { alone: true, ...(routed === undefined ? {} : { routed }) }
    }, ctx)
  }
  const terminateRun = async (conversationId: ConversationId, ctx: Context) => {
    const run = (await host.harness().snapshot(LiveDoc, conversationId, ctx))?.run
    if (run) await observeRun(conversationId, run.taskId, ctx, true)
    return { terminate: true as const }
  }
  return defineExtension({
    name: 'messages',
    tasks: [delivery(host), route(host), settle(host), tellTask(host), EndRun],
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.7.0 — patched transactional beforeInput hook.
        beforeInput: (_input, api) => openQuestionsNote(api.tx, api.conversationId, Date.now()),
        refuseInput: async (input, { startsRun, tx, conversationId }) => {
          const forRun = (input.data as ForRun | undefined)?.forRun
          if (forRun === undefined) return undefined
          return startsRun || (await tx.doc(LiveDoc, conversationId)).run?.first !== forRun
            ? runEnded
            : undefined
        },
        onYield: async (_answer, api, ctx) => {
          await observeRun(api.conversationId, api.taskId, ctx)
          return undefined
        },
        afterTools: async (assistant, results, api, ctx) => {
          const asked = await host.harness().commit(async (tx) => {
            const calls = (await tx.entry(assistant))?.model?.[0]
            for (const id of results) {
              const message = (await tx.entry(ToolResultEntry, id))?.model?.[0]
              if (message?.role !== 'toolResult' || message.toolName !== ASK || message.isError)
                continue
              const call =
                calls?.role === 'assistant'
                  ? calls.content.find(
                      (part) => part.type === 'toolCall' && part.id === message.toolCallId,
                    )
                  : undefined
              const text = call?.type === 'toolCall' ? call.arguments.text : undefined
              ;(await tx.doc(AskAnswers, api.conversationId)).answers[assistant] =
                typeof text === 'string' ? text : ''
              return true
            }
            return false
          }, ctx)
          if (!asked) return undefined
          await observeRun(api.conversationId, api.taskId, ctx)
          return { tasks: [hookTask(EndRun, null)] }
        },
      }),
      hook(ToolTask, {
        beforeTool: async (call) =>
          call.name === ASK && call.parent
            ? { block: 'ask ends your run, so call it directly, not from a script.' }
            : undefined,
      }),
    ],
    sections: [
      section('messages', async (input, ctx) => {
        if (!input.agent.tools.some((tool) => tool.name === 'message')) return undefined
        const parent = await parentOf(host, input.conversationId, ctx)
        if (parent !== undefined)
          return `Use message only to update #${parent}, the conversation that started you, while you work; your final answer reaches it anyway. One-way updates (reply: false) reach #${parent} as notes it reads with its next input; ask with reply: true when you need its answer to continue.`
        const agents = await host.need(SubagentsApi).residents(ctx)
        const starter = await starterOf(host, input.conversationId, ctx)
        const upward =
          starter === undefined
            ? ''
            : ` #${starter} started you: when you stop with nothing under way (no subagent, landing or reply pending), your final answer goes to it and wakes it; while work is under way, or when it is only back-and-forth with the user in your conversation (not a decision, result, blocker or request for #${starter}), it arrives as a note, and so do your one-way messages to it.`
        const asking = input.agent.tools.some((tool) => tool.name === ASK)
          ? ' Your final answer is what the user reads in your conversation; to ask them a decision, call ask, which is your final answer.'
          : ''
        const branchAnswer =
          (await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate ===
          input.conversationId
            ? ' Except: when the reply, report or note of one branch you started is all that woke your run and you have nothing for the user, answer it with message to that branch alone in its round: that is your answer, it ends your run and stays out of the user’s view.'
            : ''
        return `Use message to contact #id or @name.${asking} Messages wake their recipient; its answer returns as a reply and wakes you. End your turn instead of waiting. A one-way message (reply: false) gets no answer; use reply: true when you need one. Inputs identify their sender; answer here and your answer is sent to the sender automatically; do not use message to reply.${branchAnswer} A message to an agent whose message you still owe an answer becomes that answer and ends your run; use it only to attach images.${upward}\n${agents.map((a) => `@${a.name} — ${a.description}`).join('\n')}`
      }),

      section('projects', async (input, ctx) => {
        const standing = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
        if (standing?.ultimate === input.conversationId) return projectsSection(host)
        if (!input.agent.tools.some((tool) => tool.name === 'message')) return undefined
        if ((await parentOf(host, input.conversationId, ctx)) !== undefined) return undefined
        return 'To reach another project, ask @ultimate to relay.'
      }),
    ],
    tools: [
      branchTool(host),
      defineTool({
        name: 'message',
        description:
          'Send a message to another agent, #id or @name; it does not wait for the recipient to answer. A busy recipient gets it after its current run, or during it with steer: true (the default for @ultimate). images forwards screenshots or other images from your conversation. To an agent whose message you owe an answer, or as @ultimate to a branch whose reply or note alone woke your run, it is that answer and ends your run (unless sent from codemode or beside other calls in its tool round). The user reads your final answer; ask them a decision with ask.',
        parameters: obj({
          to: str(),
          text: str({ minLength: 1 }),
          reply: opt(bool()),
          steer: opt(bool()),
          images: opt(imagesParameter),
        }),
        prepareArguments(args) {
          if (args && typeof args === 'object' && 'questions' in args)
            throw new Error(
              'message carries no questions: ask the user a decision with the ask tool, ask {text, questions, images?}, which is your final answer. A subagent, or an agent without ask, puts the decisions in its final answer instead.',
            )
          return args as never
        },
        ...safeToRerun(
          'The task-scoped receipt deduplicates admission; the memo returns the same id on replay.',
        ),
        async execute(input, api, ctx) {
          if (input.to === 'user')
            throw new Error(
              'Write to the user in your final answer; it also reaches whoever woke you. To ask them a decision, call ask.',
            )
          type Run = { alone: boolean; routed?: number }
          const run: Run =
            (await api.memo<Run>('run', ctx)) ??
            (await api.memo<Run>(
              'run',
              await answersBranch(input, api.conversationId, api.callId, ctx),
              ctx,
            ))
          const routed = run.routed === undefined ? undefined : parseEntryId(run.routed)
          const sendOnce = async () =>
            api.memo(
              'message-id',
              await send(
                host,
                api.conversationId,
                {
                  ...input,
                  ...(routed === undefined ? {} : { reply: false }),
                  images:
                    typeof input.images === 'number' ? parseEntryId(input.images) : input.images,
                },
                ctx,
                {
                  taskId: api.taskId,
                  callId: api.callId,
                  ...(routed === undefined ? {} : { routed }),
                  ...((
                    await host.harness().snapshot(LiveDoc, api.conversationId, ctx)
                  )?.tools?.some((slot) => slot.name === ASK)
                    ? { besideAsk: true as const }
                    : {}),
                },
              ),
              ctx,
            )
          const id = (await api.memo<number>('message-id', ctx)) ?? (await sendOnce())
          const sent = (await host
            .harness()
            .snapshot(Messages, ROOT_CONVERSATION_ID, ctx))!.messages.find(
            (message) => message.id === id,
          )
          if (sent?.re !== undefined && run.alone)
            return {
              output: [{ type: 'text', text: `Sent as your answer to message ${sent.re}.` }],
              control: await terminateRun(api.conversationId, ctx),
            }
          if (sent?.routed !== undefined)
            return {
              output: [{ type: 'text', text: `Message ${id} sent as your answer to its input.` }],
              control: await terminateRun(api.conversationId, ctx),
            }
          return { output: [{ type: 'text', text: `Message ${id} sent.` }] }
        },
      }),
      defineTool({
        name: ASK,
        description:
          'Ask the user a decision or an approval with an answer card. text explains, questions decide. It is your final answer: the run ends after this tool round, and the text also reaches whoever woke you. images forwards screenshots from your conversation. Their answer arrives as your next input.',
        parameters: obj({
          text: str({ minLength: 1 }),
          questions: questionsParameter,
          images: opt(imagesParameter),
        }),
        ...safeToRerun(
          'The task-scoped receipt deduplicates admission; the memo returns the same id on replay.',
        ),
        async execute(input, api, ctx) {
          const id =
            (await api.memo<number>('message-id', ctx)) ??
            (await api.memo(
              'message-id',
              await send(
                host,
                api.conversationId,
                {
                  to: 'user',
                  text: input.text,
                  questions: input.questions,
                  images:
                    typeof input.images === 'number' ? parseEntryId(input.images) : input.images,
                },
                ctx,
                { taskId: api.taskId, callId: api.callId },
              ),
              ctx,
            ))
          return {
            output: [
              { type: 'text', text: `Asked as message ${id}. Your run ends with this round.` },
            ],
          }
        },
      }),
    ],
  })
}
