import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import type { ConversationId, EntryId, JsonObject, Tx } from '@earendil-works/pi-durable'
import { arr, int, lit, obj, opt, str, union } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  InboxDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { imagesOf, latestImagesEntry } from '../../lib/entries.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { AutomationsApi } from '../automations/api.ts'
import { ConversationsApi, Thread } from '../conversations/api.ts'
import { Standing } from '../subagents/api.ts'
import { syncReminder } from './reminder.ts'
import { EndAction, GoalDoc, ImagesAction, StartAction } from './refs.ts'
import type { Criterion, Decision, Ending, Goal, Task } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const TRIES = 3
const TEXT_CHARS = 2000
const TASK_STATUSES = ['todo', 'in_progress', 'done', 'blocked', 'canceled'] as const

export const Goals = defineDoc<{ next: number; goals: Goal[] }>({
  kind: GoalDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, goals: [] }),
})
export const Noted = defineDoc<{ note?: string; head?: number }>({
  kind: 'goal.noted',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
export const docs = [Goals, Noted]

const detachGoal = (goal: Goal) => JSON.parse(JSON.stringify(goal)) as Goal

const ultimateOf = async (tx: Tx) => (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate

async function ultimateId(tx: Tx) {
  const id = await ultimateOf(tx)
  if (id === undefined) throw new Error('@ultimate has no conversation yet')
  return id
}

export async function openGoal(tx: Tx, id: ConversationId) {
  return (await tx.doc(Goals, id)).goals.find((goal) => !goal.ended)
}

const text = (value: unknown, name: string) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be nonempty`)
  if (value.trim().length > TEXT_CHARS)
    throw new Error(`${name} must be at most ${TEXT_CHARS} characters`)
  return value.trim()
}

export async function start(
  tx: Tx,
  id: ConversationId,
  words: unknown,
  now: number,
  options: { handsOff?: boolean; proposal?: unknown } = {},
) {
  const goals = await tx.doc(Goals, id)
  const open = goals.goals.find((goal) => !goal.ended)
  if (open) throw new Error(`Goal ${open.id} is still open; finish or end it first`)
  const earlier = goals.goals.find(
    (goal) => options.proposal !== undefined && goal.proposal === options.proposal,
  )
  if (earlier) throw new Error(`This proposal already started goal ${earlier.id}`)
  const goal: Goal = {
    id: goals.next++,
    text: text(words, 'The goal'),
    startedAt: now,
    ...(options.handsOff ? { handsOff: true as const } : {}),
    criteria: [],
    tasks: [],
    decisions: [],
    ...(typeof options.proposal === 'string' ? { proposal: options.proposal } : {}),
  }
  goals.goals.push(goal)
  return goal
}

export async function end(tx: Tx, id: ConversationId, ending: Ending) {
  const goal = await openGoal(tx, id)
  if (!goal) throw new Error('No goal is open')
  goal.ended = ending
  return detachGoal(goal)
}

const status = (criterion: Criterion) =>
  criterion.status === 'open' && criterion.tries
    ? `open, ${criterion.tries}/${TRIES} failed tries`
    : criterion.status

const taskLine = (task: Task, index: number) =>
  `${index + 1}. [${task.status}] ${task.title}${task.child === undefined ? '' : ` (#${task.child})`}`

export function noteText(goal: Goal, reminded = false) {
  const criteria = goal.criteria.length
    ? goal.criteria.map((item, index) => `${index + 1}. [${status(item)}] ${item.text}`).join('\n')
    : "None yet: write them first with goal {action: 'criteria', criteria}, each one you can check."
  return [
    goal.handsOff
      ? `Hands-off goal ${goal.id}, granted by the user, who is away: ${goal.text}`
      : `Goal ${goal.id}: ${goal.text}`,
    `Done means:\n${criteria}`,
    ...(goal.tasks.length ? [`Tasks:\n${goal.tasks.map(taskLine).join('\n')}`] : []),
    goal.handsOff
      ? `Work toward it without the user: decide what you would ask them yourself (a go, a decision, a UI preview approval against the criteria) as they would, from their words and memory; record each with goal {action: 'decide'} and its reason, answer the branch "decided", and keep going. Force pushes stay theirs. The goal reminder replaces a night watch, and its report card the morning message. Mark criteria met or failed as you check them; a criterion is blocked after ${TRIES} failed tries, so learn from each failure before the next try. Finish with goal {action: 'finish'} when every criterion is met or every open one is blocked. Only when you are truly blocked on the user, goal {action: 'pause', reason} stops the reminder that wakes you.`
      : `Mark criteria met or failed as you verify them (blocked after ${TRIES} failed tries), keep tasks current, and finish the goal when every criterion is met.`,
    ...(goal.waiting
      ? [
          `Waiting on the user since ${new Date(goal.waiting.at).toISOString()}: ${goal.waiting.reason}. The reminder is paused. Once they answer and you can go on, goal {action: 'resume'} turns it back on.`,
        ]
      : []),
    ...(reminded
      ? [
          "This is the goal reminder: check that the goal's branches are moving, the lander queue, reactor lag and watchdog cards. Nudge or fix what is stuck and record a decide only when you changed something; otherwise end the turn quietly.",
        ]
      : []),
  ].join('\n\n')
}

async function imagesEntry(tx: Tx, id: ConversationId, ref: 'latest' | EntryId) {
  if (ref !== 'latest') {
    const entry = await tx.entry(ref)
    if (entry?.conversationId !== id || !imagesOf(entry).length)
      throw new Error(`images: entry ${ref} in your conversation has no images`)
    return ref
  }
  return (await latestImagesEntry(tx, id)).id
}

type ToolArgs = {
  action:
    | 'start'
    | 'show'
    | 'propose'
    | 'criteria'
    | 'task'
    | 'decide'
    | 'met'
    | 'failed'
    | 'finish'
    | 'pause'
    | 'resume'
  text?: string
  criteria?: string[]
  n?: number
  title?: string
  description?: string
  status?: Task['status']
  child?: ConversationId
  verdict?: string
  question?: string
  picked?: string
  reason?: string
  conversation?: ConversationId
  images?: 'latest' | EntryId
  outcome?: 'met' | 'blocked'
  summary?: string
}

async function shown(tx: Tx, id: ConversationId) {
  for (let at: ConversationId | undefined = id; at !== undefined;) {
    const goal = await openGoal(tx, at)
    if (goal) return { conversation: at, goal: detachGoal(goal) }
    at = (await tx.conversation(at))?.owner?.conversationId
  }
  return undefined
}

export async function act(
  tx: Tx,
  id: ConversationId,
  args: ToolArgs,
  now: number,
): Promise<{ answer: string; goal?: Goal; ended?: Goal; sync?: number }> {
  if (args.action === 'show') {
    const found = await shown(tx, args.conversation ?? id)
    if (!found) return { answer: 'No goal is open here or in the conversations that own this one.' }
    return { answer: JSON.stringify(found), goal: found.goal }
  }
  if (args.action === 'propose') {
    if ((await ultimateOf(tx)) !== ((await tx.doc(Thread, id)).root ?? id))
      throw new Error('Only @ultimate proposes a hands-off goal.')
    text(args.text, 'text')
    return { answer: 'Proposed. The goal starts only when the user presses Start on its card.' }
  }
  if (args.action === 'start') {
    const goal = await start(tx, id, args.text, now)
    if (args.criteria) await act(tx, id, { action: 'criteria', criteria: args.criteria }, now)
    return { answer: `Goal ${goal.id} started.`, goal }
  }
  const goal = await openGoal(tx, id)
  if (!goal)
    throw new Error(
      "No goal is open in this conversation; start one with goal {action: 'start', text, criteria}, or report to the conversation whose goal it is.",
    )
  const criterion = () => {
    const found = goal.criteria[(args.n ?? 0) - 1]
    if (!found) throw new Error(`No criterion ${String(args.n)}; there are ${goal.criteria.length}`)
    return found
  }
  const handsOff = () => {
    if (!goal.handsOff) throw new Error(`${args.action} is only for a hands-off goal`)
  }
  if (args.action === 'criteria') {
    const items = (args.criteria ?? []).map((item) => text(item, 'A criterion'))
    if (!items.length) throw new Error('criteria must list at least one')
    goal.criteria = items.map(
      (item) =>
        goal.criteria.find((old) => old.text === item) ?? { text: item, status: 'open' as const },
    )
    return { answer: `Goal ${goal.id} has ${items.length} criteria.`, goal }
  }
  if (args.action === 'task') {
    if (args.status !== undefined && !TASK_STATUSES.includes(args.status))
      throw new Error(`status must be one of ${TASK_STATUSES.join(', ')}`)
    const task: Task =
      args.n === undefined
        ? { title: text(args.title, 'title'), status: 'todo' }
        : (goal.tasks[args.n - 1] ??
          (() => {
            throw new Error(`No task ${args.n}; there are ${goal.tasks.length}`)
          })())
    if (args.title !== undefined) task.title = text(args.title, 'title')
    if (args.description !== undefined) task.description = args.description
    if (args.status !== undefined) task.status = args.status
    if (args.verdict !== undefined) task.verdict = args.verdict
    if (args.child !== undefined) {
      for (const other of goal.tasks) if (other.child === args.child) delete other.child
      task.child = args.child
    }
    if (args.n === undefined) goal.tasks.push(task)
    const n = args.n ?? goal.tasks.length
    return { answer: `Task ${n}: ${task.title} (${task.status})`, goal }
  }
  if (args.action === 'decide') {
    const decision: Decision = {
      at: now,
      question: text(args.question, 'question'),
      picked: text(args.picked, 'picked'),
      reason: text(args.reason, 'reason'),
      ...(args.conversation === undefined ? {} : { conversation: args.conversation }),
      ...(args.images === undefined ? {} : { images: await imagesEntry(tx, id, args.images) }),
    }
    goal.decisions.push(decision)
    return { answer: `Recorded decision ${goal.decisions.length}: ${decision.picked}`, goal }
  }
  if (args.action === 'met') {
    criterion().status = 'met'
    return { answer: `Criterion ${args.n} met.`, goal }
  }
  if (args.action === 'failed') {
    const found = criterion()
    found.tries = (found.tries ?? 0) + 1
    if (found.tries >= TRIES) found.status = 'blocked'
    const open = goal.criteria.filter((item) => item.status === 'open').length
    return {
      answer:
        found.status === 'blocked'
          ? `Criterion ${args.n} is blocked after ${TRIES} failed tries.${open ? ` Go on with the ${open} still open.` : ' None is open: finish the goal as blocked.'}`
          : `Criterion ${args.n}: ${found.tries}/${TRIES} failed tries. Say what you change before the next try.`,
      goal,
    }
  }
  if (args.action === 'pause') {
    handsOff()
    goal.waiting = { reason: text(args.reason, 'reason'), at: now }
    return {
      answer: `Goal ${goal.id} waits on the user; the reminder is paused. Ask them now.`,
      sync: goal.id,
    }
  }
  if (args.action === 'resume') {
    handsOff()
    if (!goal.waiting) throw new Error(`Goal ${goal.id} is not paused`)
    delete goal.waiting
    return { answer: `Goal ${goal.id} goes on; the reminder wakes you again.`, sync: goal.id }
  }
  if (args.outcome !== 'met' && args.outcome !== 'blocked')
    throw new Error("finish needs outcome 'met' or 'blocked'")
  const ended = await end(tx, id, {
    at: now,
    by: 'agent',
    outcome: args.outcome,
    summary: text(args.summary, 'summary'),
  })
  return {
    answer: `Goal ${goal.id} finished: ${args.outcome}.${ended.handsOff ? ' The report is in your conversation.' : ''}`,
    ended,
  }
}

const reportText = (goal: Goal) =>
  goal.ended?.outcome === 'ended'
    ? `${goal.ended.by === 'user' ? 'The user' : 'An agent'} ended hands-off goal ${goal.id}. From now on ask them as usual.`
    : `Hands-off goal ${goal.id} ended (${goal.ended?.outcome}); its report card is here for the user. From now on ask them as usual.`

async function goalNotice(
  host: ExtensionHost,
  tx: Tx,
  to: ConversationId,
  kind: 'goal.started' | 'goal.report',
  goal: Goal,
  starter = 'The user',
) {
  const requestId = `${kind}:${goal.id}`
  const data = { goal: goal.id }
  await host.need(ConversationsApi).submitAfter(
    tx,
    to,
    kind === 'goal.started'
      ? {
          type: 'input',
          requestId,
          content: `${starter} started hands-off goal ${goal.id}.`,
          entry: { kind, data },
          whenBusy: 'followUp',
        }
      : {
          type: 'write',
          requestId,
          entry: {
            kind,
            data,
            model: [{ role: 'user', content: reportText(goal), timestamp: Date.now() }],
          },
        },
  )
}

const field = (args: unknown, name: string) =>
  args && typeof args === 'object' ? (args as Record<string, unknown>)[name] : undefined

async function syncGoalReminder(host: ExtensionHost, tx: Tx, id: ConversationId, goal: number) {
  const found = (await tx.doc(Goals, id)).goals.find((item) => item.id === goal)
  if (found?.handsOff) await syncReminder(host, tx, found)
}

export const actions = {
  start: implementAction(StartAction, (args, { host, by, conversationId }) =>
    host.harness().commit(async (tx) => {
      const ultimate = await ultimateId(tx)
      const goal = await start(tx, ultimate, field(args, 'text'), Date.now(), {
        handsOff: true,
        proposal: field(args, 'proposal'),
      })
      await goalNotice(
        host,
        tx,
        ultimate,
        'goal.started',
        goal,
        by.source !== 'agent'
          ? 'The user'
          : conversationId === ultimate
            ? 'You'
            : `#${conversationId}`,
      )
      await syncGoalReminder(host, tx, ultimate, goal.id)
      return detachGoal(goal)
    }, context),
  ),
  end: implementAction(EndAction, (_args, { host, by }) =>
    host.harness().commit(async (tx) => {
      const ultimate = await ultimateId(tx)
      if (!(await openGoal(tx, ultimate))?.handsOff) throw new Error('No hands-off goal is open')
      const goal = await end(tx, ultimate, {
        at: Date.now(),
        by: by.source === 'agent' ? 'agent' : 'user',
        outcome: 'ended',
      })
      await goalNotice(host, tx, ultimate, 'goal.report', goal)
      await syncGoalReminder(host, tx, ultimate, goal.id)
      return goal
    }, context),
  ),
  images: implementAction(ImagesAction, async (args, { host, conversationId }) =>
    host.harness().commit(async (tx) => {
      const goal =
        conversationId === undefined
          ? undefined
          : (await tx.doc(Goals, conversationId)).goals.find(
              (item) => item.id === field(args, 'goal'),
            )
      const entry = field(args, 'entry')
      const decisionOwnsImages = goal?.decisions.some((decision) => decision.images === entry)
      if (!decisionOwnsImages) throw new Error('No decision of that goal has these images')
      return imagesOf(await tx.entry(parseEntryId(Number(entry)))).map(({ data, mimeType }) => ({
        data,
        mimeType,
      }))
    }, context),
  ),
}

export default function goalExtension(host: ExtensionHost) {
  host.need(AutomationsApi)
  const withGoal = new Set<ConversationId>()
  return defineExtension({
    name: 'goal',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        prepareInput: async ({ conversationId }, ctx) => {
          if (await host.harness().snapshot(Goals, conversationId, ctx))
            withGoal.add(conversationId)
        },
        beforeInput: async (input, { tx, conversationId }) => {
          if (!withGoal.has(conversationId)) return undefined
          const goal = await openGoal(tx, conversationId)
          if (!goal) return undefined
          const reminded =
            input.kind === 'automations.fired' &&
            (input.data as { id?: string } | undefined)?.id === goal.reminder
          const note = noteText(goal)
          const head = (await tx.latestHeadMarker(conversationId))?.id ?? 0
          const restartBeforeInput = (await tx.doc(InboxDoc, conversationId)).items.some(
            (item) => item.mode === 'write' && item.entry.head !== undefined,
          )
          const noted = await tx.doc(Noted, conversationId)
          const inContext = noted.note === note && noted.head === head && !restartBeforeInput
          if (inContext && !reminded) return undefined
          noted.note = note
          noted.head = head
          const goalNote = {
            kind: 'goal.note',
            data: { goal: goal.id },
            model: [
              {
                role: 'user' as const,
                content: reminded ? noteText(goal, true) : note,
                timestamp: Date.now(),
              },
            ],
          }
          return { entries: [goalNote] }
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'goal',
        replay: 'unsafe',
        description:
          "This conversation's goal: what done means as binary criteria, the tasks toward it linked to the conversations working on them, and the decisions taken with their reasons. One goal is open at a time. start {text, criteria?} opens it; criteria {criteria: [...]} rewrites what done means, each checkable; task {title, description?} adds one and task {n, title?, description?, status?, child?, verdict?} updates task n (status: todo, in_progress, done, blocked, canceled; child links the conversation working on it; description replaces whole, so show first to extend); decide {question, picked, reason, conversation?, images?} records a decision (images: \"latest\" or an entry id of your conversation with screenshots you judged); met {n} / failed {n} mark criterion n (blocked after 3 failed tries); finish {outcome: 'met' | 'blocked', summary} ends it; show {conversation?} reads the open goal of a conversation or, from a child, of the nearest owner with one. @ultimate only: propose {text} shows the user a card with a hands-off goal they start with one press (call it directly, not from codemode, or no card shows), or start one yourself with tools.action({extension: 'goal', action: 'start', args: {text}}) and end it with action 'end'; on a hands-off goal, pause {reason} when you are truly blocked on the user stops the 30-minute goal reminder and shows them what you wait on, resume turns it back on.",
        parameters: obj({
          action: strEnum([
            'start',
            'show',
            'propose',
            'criteria',
            'task',
            'decide',
            'met',
            'failed',
            'finish',
            'pause',
            'resume',
          ]),
          text: opt(str()),
          criteria: opt(arr(str())),
          n: opt(int({ minimum: 1 })),
          title: opt(str()),
          description: opt(str()),
          status: opt(strEnum(TASK_STATUSES)),
          child: opt(int({ minimum: 1 })),
          verdict: opt(str()),
          question: opt(str()),
          picked: opt(str()),
          reason: opt(str()),
          conversation: opt(int({ minimum: 1 })),
          images: opt(union([lit('latest'), int({ minimum: 1 })])),
          outcome: opt(strEnum(['met', 'blocked'])),
          summary: opt(str()),
        }),
        structuredOutputSchema: { type: 'object' },
        async execute(args, api, ctx) {
          const id = (value: number | undefined) =>
            value === undefined ? undefined : parseConversationId(value)
          const result = await api.commit(async (tx) => {
            const acted = await act(
              tx,
              api.conversationId,
              {
                ...args,
                child: id(args.child),
                conversation: id(args.conversation),
                images: typeof args.images === 'number' ? parseEntryId(args.images) : args.images,
              },
              Date.now(),
            )
            if (acted.ended?.handsOff)
              await goalNotice(host, tx, api.conversationId, 'goal.report', acted.ended)
            const changed = acted.sync ?? acted.ended?.id
            if (changed !== undefined) await syncGoalReminder(host, tx, api.conversationId, changed)
            return { answer: acted.answer, goal: acted.goal && detachGoal(acted.goal) }
          }, ctx)
          return {
            output: [{ type: 'text', text: result.answer }],
            structuredOutput: (result.goal ?? { answer: result.answer }) as unknown as JsonObject,
          }
        },
      }),
    ],
  })
}
