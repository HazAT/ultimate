import { parseEntryId, parseConversationId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  GenerationResult,
  TaskId,
  Tx,
  EntryId,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT, withAbortSignal } from '@earendil-works/chord/context'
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
import { Standing, SubagentSettled, SubagentsApi } from '../subagents/api.ts'

import { LineageApi } from '../lineage/api.ts'
import { Concluded, ConversationsApi } from '../conversations/api.ts'
import { append } from './log.ts'
import { Messages, MessagesApi } from './api.ts'
import type { Message } from './api.ts'
import { answerable, canAnswer, canReopen } from '../../lib/message-state.shared.ts'
import {
  gist,
  openQuestion,
  OpenQuestionsNoted,
  openQuestionsNote,
  questionsParameter,
} from './questions.ts'
import { callerOf } from './caller.shared.ts'
import { AskAnswers, answerText } from './answer.ts'
import { ASK } from './ask.shared.ts'
import { AnswerAction, CallerAction, DismissAction, SettleAction } from './refs.ts'
import type { Reply, Via } from './refs.ts'
import { checkReply, replyText } from '../../lib/question-answers.ts'
import { implementAction } from '../../lib/actions.ts'
import { imagesParameter, SCAN_PAGE } from '../../lib/images.ts'
import { actsFor, parentOf, Started, starterOf } from './addresses.ts'
import { delivery, reportChild } from './delivery.ts'
import { receiptOf, send } from './send.ts'
import type { Device } from '../../shared/events.ts'
import type { Context } from '@earendil-works/chord/context'
import { route, working } from './route.ts'
import { projectsSection, remoteAction, tellTask, tell } from './remote.ts'
import { branchTool } from './branch.ts'
import { safeToRerun } from '../../lib/replay.ts'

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
export { openQuestionsNote } from './questions.ts'
export const docs = [Messages, Started, OpenQuestionsNoted]

async function openMessage(
  host: ExtensionHost,
  messageId: number,
  ctx: Context,
  takes: (message: Message) => boolean,
) {
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx)
  const message = log?.messages.find((m) => m.id === messageId)
  if (!message || !takes(message)) throw new Error('These questions are no longer open')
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
    answeredIn?: ConversationId
    reopen?: boolean
    response?: Message['response']
  } = {},
) {
  if (options.call) {
    const id = await receiptOf(host, options.call, ctx)
    if (id !== undefined) return id
  }
  const message = await openMessage(host, messageId, ctx, (m) => canAnswer(m, options.reopen))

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
      answeredIn: options.answeredIn,
      reopen: options.reopen,
      response: options.response,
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
  const message = await openMessage(host, messageId, ctx, openQuestion)
  const { reason, call, ...rest } = options

  return send(
    host,
    'user',
    {
      to: `#${message.from}`,
      text: reason
        ? `Your question (message ${messageId}) is closed without an answer: ${reason}\nDo not ask it again unless that reason asks you to.`
        : `The user dismissed your question (message ${messageId}): ${gist(message)}\nDo not ask it again, in any words. Decide yourself and go on; send further updates one-way (reply: false).`,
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
    if (conversationId === undefined || (await actsFor(host, conversationId, ctx)) !== primary)
      throw new Error(
        `Only @ultimate settles the user's questions; ask @ultimate to settle message ${messageId as number} (message, reply: false), with the user's answer or why it no longer matters.`,
      )
    const entry = await userRunInput(host, conversationId, ctx)
    const via = { conversation: conversationId, ...(entry === undefined ? {} : { entry }) }
    return {
      id: closing
        ? await dismiss(host, messageId as number, ctx, { via, reason: text.trim() })
        : await answer(host, messageId as number, text.trim(), ctx, { via: { via, primary } }),
    }
  }),
  answer: implementAction(AnswerAction, async (args, { host, signal, device, writer }) => {
    const data = args as Reply & { messageId: number; in?: number; reopen?: boolean }
    if (!data || !Number.isSafeInteger(data.messageId)) throw new Error('Invalid answers')
    if (data.in !== undefined && !Number.isSafeInteger(data.in))
      throw new Error('in names the conversation the card was answered in, a number')
    checkReply(data)
    const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT)
    const reopen = data.reopen === true
    const message = await openMessage(host, data.messageId, ctx, (m) => canAnswer(m, reopen))
    const text = replyText(data, message.questions ?? [])
    const note = data.note?.trim()
    const response =
      data.text === undefined
        ? {
            answers: (data.answers ?? []).map((a) => ({ question: a.question, answer: a.answer })),
            ...(note ? { note } : {}),
          }
        : undefined
    return {
      id: await answer(host, data.messageId, text, ctx, {
        device: writer && device,
        ...(data.in === undefined ? {} : { answeredIn: parseConversationId(data.in) }),
        reopen,
        response,
      }),
    }
  }),
  dismiss: implementAction(DismissAction, async (args, { host, signal, device, writer }) => {
    const data = args as { messageId: number }
    if (!data || !Number.isSafeInteger(data.messageId)) throw new Error('Invalid message')
    const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT)
    return { id: await dismiss(host, data.messageId, ctx, { device: writer && device }) }
  }),
  remote: remoteAction,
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

export default function messages(host: ExtensionHost) {
  host.need(LineageApi)
  host.need(SubagentsApi)
  host.need(WorkspacesApi)
  host.react(
    'concluded-by-another',
    [Concluded],
    async (tx, { data, at }) => {
      const concludedAt = Date.parse(at)
      for (const m of (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages)
        if (
          typeof m.from === 'number' &&
          data.conversations.includes(m.from) &&
          m.at <= concludedAt &&
          (answerable(m) || canReopen(m))
        ) {
          m.state = 'dismissed'
          m.closed = { concluded: true }
        }
      const concluded = await host.need(ConversationsApi).concludedIn(tx)
      const reports = []
      for (const id of data.conversations) {
        const started = (await tx.doc(Started, id)).by
        const by =
          started === undefined ? undefined : await host.need(ConversationsApi).ownerIn(tx, started)
        if (by !== undefined && ![by, id, 'landing'].includes(data.by) && !concluded.has(by))
          reports.push({ id, by })
      }
      const who = data.by === 'user' ? 'the user' : `#${data.by}`
      for (const { id, by } of reports) {
        const message = await append(tx, {
          from: id,
          to: by,
          text: `Failed: #${id} was concluded by ${who}. If its work still matters, read it with ultimate.entries(${id}) and start a new branch.`,
          reply: false,
          state: 'sent',
          report: true,
        })
        await tx.createTask(
          delivery(host),
          { message, steer: false, note: false, fromLabel: `#${id}`, toLabel: `#${by}` },
          {
            conversationId: ROOT_CONVERSATION_ID,
            ownership: { kind: 'conversation' },
            background: true,
          },
        )
      }
    },
    { from: 'now' },
  )
  host.react('subagent-settled', [SubagentSettled], async (tx, { id, data }) => {
    const input = data.submission === undefined ? undefined : await tx.submission(data.submission)
    if (input) await reportChild(host, tx, data.child, { input })
    else if (data.error !== undefined)
      await reportChild(host, tx, data.child, { error: data.error, key: `error:${id}` })
  })
  host.implement(Branches, {
    starter: (id, ctx) => starterOf(host, id, ctx),
    working: (tx, id) => working(tx, id),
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
    answerText,
  })
  const observeRun = async (conversationId: ConversationId, generation: TaskId, ctx: Context) => {
    const harness = host.harness()
    const by =
      (await harness.snapshot(Started, conversationId, ctx))?.by ??
      (await parentOf(host, conversationId, ctx))
    if (by === undefined) return
    await harness.commit(async (tx) => {
      const started = await tx.doc(Started, conversationId)
      const generationObserverAlreadyCreated =
        started.yielded !== undefined && started.yielded >= generation
      if (generationObserverAlreadyCreated) return
      started.yielded = generation
      const after = started.lastRoute
      started.lastRoute = await tx.createTask(
        route(host),
        {
          generation: generation as TaskId<GenerationResult>,
          inputs: [...((await tx.doc(LiveDoc, conversationId)).run?.inputs ?? [])],
          by,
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
  return defineExtension({
    name: 'messages',
    tasks: [delivery(host), route(host), tellTask(), EndRun],
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        beforeInput: (_input, api) => openQuestionsNote(api.tx, api.conversationId, Date.now()),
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
          return `Use message only to update #${parent}, the conversation that started you, while you work; your final answer reaches it anyway as your report. Updates reach #${parent} as notes it reads with its next input. When you need its decision to continue, end your run with the question as your final answer.`
        const agents = await host.need(SubagentsApi).residents(ctx)
        const starter = await starterOf(host, input.conversationId, ctx)
        const upward =
          starter === undefined
            ? ''
            : ` #${starter} started you. For work #${starter} gave you or answers to your ask cards, your final answer reaches #${starter} automatically (waking it once nothing is under way — no subagent, test run or landing pending — otherwise as a note); never call message to repeat it. Direct chat the user types in your conversation stays between you and them (#${starter} gets a quiet note); your own messages to #${starter} arrive as notes too, so when it must act now (relaying the user's words to another branch, or blocked on it), send message with wake: true.`
        const asking = input.agent.tools.some((tool) => tool.name === ASK)
          ? ' Your final answer is what the user reads in your conversation; to ask them a decision, call ask, which is your final answer.'
          : ''
        return `Use message to contact #id or @name.${asking} A message is one-way: it steers or queues the recipient's work, and no answer comes back from it. A subagent or branch you started answers with its report when it stops. Each input says where your final answer goes; when it says your answer is not sent and the sender needs to hear from you, message it.${upward}\n${agents.map((a) => `@${a.name} — ${a.description}`).join('\n')}`
      }),

      section('projects', async (input, ctx) => {
        const standing = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
        if (standing?.ultimate === (await actsFor(host, input.conversationId, ctx)))
          return projectsSection(host)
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
          "Send a one-way message to another agent, #id or @name: it steers or queues its work, and no answer comes back from it. A busy recipient gets it after its current run, or during it with steer: true (the default for @ultimate and for your own subagents). wake: false leaves it as a note the recipient reads with its next input, without starting a run; a branch's messages to its starter are notes unless sent with wake: true. to: 'project:<name>' (@ultimate only) reaches another project's @ultimate, on machine when it runs on several; it answers, if it does, with a message of its own. images forwards screenshots or other images from your conversation. The user reads your final answer; ask them a decision with ask.",
        parameters: obj({
          to: str(),
          text: str({ minLength: 1 }),
          reply: opt(bool()),
          steer: opt(bool()),
          wake: opt(bool()),
          machine: opt(str({ minLength: 1 })),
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
              'Write to the user in your final answer. To ask them a decision, call ask.',
            )
          const call = { taskId: api.taskId, callId: api.callId }
          const project = /^project:(.+)$/.exec(input.to)?.[1]
          if (project !== undefined) {
            if (input.wake !== undefined || input.steer !== undefined || input.images !== undefined)
              throw new Error(
                "A message to another project carries only text: leave out wake, steer and images. It always reaches that project's @ultimate as a waking message.",
              )
            const { message, delivered } = await tell(
              host,
              api.conversationId,
              { ...input, project },
              call,
              ctx,
            )
            return {
              output: [
                {
                  type: 'text',
                  text: `Message ${message} delivered to ${project} as its message ${delivered}.`,
                },
              ],
            }
          }
          if (input.machine !== undefined)
            throw new Error("machine goes only with to: 'project:<name>'")
          const { wake, ...message } = input
          const id =
            (await api.memo<number>('message-id', ctx)) ??
            (await api.memo(
              'message-id',
              await send(
                host,
                api.conversationId,
                {
                  ...message,
                  images:
                    typeof input.images === 'number' ? parseEntryId(input.images) : input.images,
                },
                ctx,
                { ...call, ...(wake === undefined ? {} : { note: !wake }) },
              ),
              ctx,
            ))
          return {
            output: [
              {
                type: 'text',
                text: `Message ${id} ${wake === false ? 'left as a note' : 'sent'}.`,
              },
            ],
          }
        },
      }),
      defineTool({
        name: ASK,
        description:
          'Ask the user a decision or an approval with an answer card. text explains, questions decide. It is your final answer: the run ends after this tool round, and the text also goes where your final answer goes. images forwards screenshots from your conversation. Their answer arrives as your next input. Unless you are a standing agent, a new ask replaces your open one, so put in everything that still needs their decision. The user may answer from the Inbox without the chat: put drafts in a question\'s text or an option\'s preview, and name who acts ("I post it", "<name> posts it"), never "you".',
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
          const replaced =
            (await api.memo<number[]>('replaced', ctx)) ??
            (await api.memo(
              'replaced',
              (
                (await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx))?.messages ?? []
              ).flatMap((m) =>
                m.closed && 'replacedBy' in m.closed && m.closed.replacedBy === id ? [m.id] : [],
              ),
              ctx,
            ))
          const closing = replaced.length
            ? ` It replaces your open question${replaced.length === 1 ? '' : 's'} (message ${replaced.join(', ')}), which no longer wait${replaced.length === 1 ? 's' : ''} on the user.`
            : ''
          return {
            output: [
              {
                type: 'text',
                text: `Asked as message ${id}.${closing} Your run ends with this round.`,
              },
            ],
          }
        },
      }),
    ],
  })
}
