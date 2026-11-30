import { parseConversationId, offsetEntryId } from '../../lib/ids.shared.ts'
import type { ConversationId, Cursor, EntryId, JsonObject, Tx } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import { arr, int, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Branch } from '../lineage/api.ts'
import { SubmissionLanded } from '../workspaces/api.ts'
import { PlanApi } from './api.ts'
import { confirmed, criteriaCounts, criteriaOfBody, currentEpic, raise } from './progress.shared.ts'
import { PlanDoc, ProgressDoc, TaskIndexDoc } from './refs.ts'
import type { EpicProgress, Estimate } from './refs.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export type Task = {
  key: string
  title: string
  role: 'worker' | 'reviewer'
  description: string
  deps: string[]
  status: 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'blocked' | 'canceled'
  child?: ConversationId
  verdict?: string
  notes: { at: string; text: string }[]
}
export type Epic = {
  key: string
  title: string
  body: string
  status: 'planning' | 'in_progress' | 'done' | 'blocked'
  verdict?: string
  met?: number[]
  revision?: number
  tasks: Record<string, Task>
}
export const Plan = defineDoc<{ next: number; epics: Record<string, Epic> }>({
  kind: PlanDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'rewindable',
  fork: 'asOf',
  initial: () => ({ next: 1, epics: {} }),
})
export type TaskLink = {
  coordinator: number
  epic: string
  key: string
  title: string
  status: Task['status']
}
export const TaskIndex = defineDoc<{ children: Record<string, TaskLink> }>({
  kind: TaskIndexDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ children: {} }),
})
export const Progress = defineDoc<{ epics: Record<string, EpicProgress> }>({
  kind: ProgressDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ epics: {} }),
})
export const docs = [Plan, TaskIndex, Progress]
const AtomicEditReceipt = defineDoc<{ results: Record<string, string> }>({
  kind: 'ultimate.plan.receipt',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({ results: {} }),
})
function planNote(plan: { epics: Record<string, Epic> }) {
  const lines = Object.values(plan.epics)
    .filter((epic) => epic.status !== 'done')
    .flatMap((epic) => [
      `${epic.key} ${epic.status} ${epic.title}`,
      ...Object.values(epic.tasks).map(
        (task) =>
          `${task.key} ${task.status} ${task.title}` +
          (task.deps.length ? ` deps:${task.deps.join(',')}` : '') +
          (task.child !== undefined ? ` child:${task.child}` : ''),
      ),
    ])
  return lines.length ? `<plan>\n${lines.join('\n')}\n</plan>` : undefined
}
const structuredReply = (text: string) => ({
  output: [{ type: 'text' as const, text }],
  structuredOutput: JSON.parse(text) as JsonObject,
})
const required = (value: string | undefined, field: string) => {
  if (value === undefined) throw new Error(`${field} is required`)
  return value
}

const withCriteria = (body: string) => {
  if (!criteriaOfBody(body))
    throw new Error(
      'body has no acceptance criteria: list them as a numbered list under a line "Acceptance criteria:"',
    )
  return body
}

async function indexAndNameChildren(
  tx: Tx,
  host: Pick<ExtensionHost, 'metadata'>,
  coordinator: ConversationId,
  plan: { epics: Record<string, Epic> },
) {
  const index = await tx.doc(TaskIndex, ROOT_CONVERSATION_ID)
  const previous = { ...index.children }
  for (const [child, link] of Object.entries(previous))
    if (link.coordinator === coordinator) delete index.children[child]
  for (const epic of Object.values(plan.epics)) {
    for (const task of Object.values(epic.tasks)) {
      if (task.child === undefined) continue
      const child = String(task.child)
      const before = previous[child]
      index.children[child] = {
        coordinator,
        epic: epic.key,
        key: task.key,
        title: task.title,
        status: task.status,
      }
      const renamed =
        before?.coordinator !== coordinator ||
        before.key !== task.key ||
        before.title !== task.title
      if (renamed && (await tx.conversation(task.child)))
        (await tx.doc(host.metadata, task.child)).title = task.title
    }
  }
}

export const Started = defineDoc<{ started?: true }>({
  kind: 'plan.started',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

async function answeredSinceFork(tx: Tx, id: ConversationId, at: EntryId) {
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: id, minEntryId: offsetEntryId(at, 1), order: 'ascending' },
      64,
      cursor,
    )
    if (page.items.some((entry) => entry.kind === 'pi.assistant')) return true
    cursor = page.next
  } while (cursor !== undefined)
  return false
}

async function hasVisiblePlanNote(tx: Tx, id: ConversationId) {
  const head = await tx.latestHeadMarker(id)
  const visible = new Map<EntryId, boolean>()
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: id, ...(head ? { minEntryId: head.head } : {}), order: 'descending' },
      64,
      cursor,
    )
    for (const entry of page.items) {
      for (const edit of (entry.edits ?? []).toReversed())
        if (!visible.has(edit.target))
          visible.set(edit.target, edit.action === 'replace' && edit.messages.length > 0)
      if (
        entry.kind === 'plan.note' &&
        entry.head === undefined &&
        (visible.get(entry.id) ?? Boolean(entry.model?.length))
      )
        return true
    }
    cursor = page.next
  } while (cursor !== undefined)
  return false
}

const noteEntry = (content: string) => ({
  entries: [
    {
      kind: 'plan.note',
      model: [{ role: 'user' as const, content, timestamp: Date.now() }],
    },
  ],
})

async function raiseEstimates(
  tx: Tx,
  id: ConversationId,
  epic: { key: string; body: string },
  estimates: Record<string, Estimate>,
) {
  const progress = await tx.doc(Progress, id)
  const entry = progress.epics[epic.key]
  progress.epics[epic.key] = {
    ...entry,
    estimates: raise(criteriaOfBody(epic.body) ?? [], entry?.estimates ?? {}, estimates),
  }
}

function keepConfirmations(before: string[], after: string[], met: number[]) {
  const kept = met.map((n) => before[n - 1])
  return after.flatMap((criterion, index) => {
    const match = kept.indexOf(criterion)
    if (match < 0) return []
    kept.splice(match, 1)
    return [index + 1]
  })
}

export default (host: ExtensionHost) => {
  const hasPlan = new Map<ConversationId, boolean>()
  host.implement(PlanApi, {
    openCriteria: async (id, caller) => {
      const plan = await host.harness().snapshot(Plan, id, caller)
      const epic = plan && currentEpic(plan.epics)
      if (!epic || epic.status === 'done') return undefined
      const progress = (await host.harness().snapshot(Progress, id, caller))?.epics[epic.key]
      const estimates = progress?.estimates ?? {}
      const criteria = (criteriaOfBody(epic.body) ?? []).flatMap((text, index) =>
        confirmed(epic, index + 1)
          ? []
          : [
              {
                n: index + 1,
                text,
                ...(Object.hasOwn(estimates, text) ? { estimate: estimates[text].state } : {}),
              },
            ],
      )
      return criteria.length
        ? { epic: epic.key, revision: epic.revision ?? 0, criteria }
        : undefined
    },
    estimate: async (tx, id, key, revision, estimates) => {
      const epic = (await tx.doc(Plan, id)).epics[key]
      if (epic && revision === (epic.revision ?? 0)) await raiseEstimates(tx, id, epic, estimates)
    },
  })
  host.react(
    'criteria-at-landing',
    [SubmissionLanded],
    async (tx, { data }) => {
      const id = data.conversationId
      if (!(await tx.conversation(id))) return
      const epic = currentEpic((await tx.doc(Plan, id)).epics)
      if (!epic) return
      const progress = await tx.doc(Progress, id)
      const entry = progress.epics[epic.key]
      const counts = criteriaCounts(epic, entry?.estimates)
      if (counts.total > 0)
        progress.epics[epic.key] = {
          ...entry,
          landed: { ...entry?.landed, [data.submission]: counts },
        }
    },
    { from: 'now' },
  )
  return defineExtension({
    name: 'plan',
    hooks: [
      // Pi upstream: @earendil-works/pi-durable@1.7.0 — patched transactional beforeInput hook.
      hook(GenerationTask, {
        prepareInput: async ({ conversationId }, ctx) => {
          hasPlan.set(
            conversationId,
            (await host.harness().snapshot(Plan, conversationId, ctx)) !== undefined,
          )
        },
        beforeInput: async (_input, { tx, conversationId }) => {
          const exists = hasPlan.get(conversationId)
          hasPlan.delete(conversationId)
          const started = await tx.doc(Started, conversationId)
          if (!started.started) {
            const branch = (await tx.doc(Branch, conversationId)).branch
            const unusedForkPlan =
              !!branch && !(await answeredSinceFork(tx, conversationId, branch.at))
            started.started = true
            if (unusedForkPlan) {
              if (exists !== false)
                Object.assign(await tx.doc(Plan, conversationId), Plan.definition.initial())
              if (!branch.brief && (await hasVisiblePlanNote(tx, conversationId)))
                return noteEntry(
                  'This branch starts with an empty plan; any earlier <plan> note and its epic or task keys belong to the parent branch.',
                )
            }
          }
          if (exists === false) return undefined
          const content = planNote(await tx.doc(Plan, conversationId))
          return content === undefined ? undefined : noteEntry(content)
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'plan',
        description:
          'The durable epic/task ledger. Keys are assigned: epics E1, tasks E1.1; use only keys a call returned, so wait for create/add before calls that reference them. create {title, body}; add {epic, title, role, description, deps?}; update {key, …} replaces only the fields given (body, description and met whole: show first to extend); note {key, text} on a task; show {key?}. Epic body: Request, Selected approach, Intent, Scope (in/out), binary Acceptance criteria, Implementation, Verification, Risks. Task description: Outcome, Scope, Non-goals, Files, Acceptance criteria with a verification command, Constraints. Epic statuses: planning, in_progress, done, blocked; task statuses: backlog, todo, in_progress, in_review, done, blocked, canceled. verdict records evidence; met lists the epic criteria you verified; child links a conversation. Children read the ledger with show; only its coordinator edits it.',
        ...safeToRerun(
          'A memoized receipt id records the result in the same transaction as the ledger change.',
        ),
        parameters: obj({
          action: strEnum(['create', 'add', 'update', 'note', 'show'] as const),
          title: opt(str()),
          body: opt(str()),
          epic: opt(str({ description: 'Epic key returned by create, e.g. E1.' })),
          role: opt(strEnum(['worker', 'reviewer'] as const)),
          description: opt(str()),
          deps: opt(
            arr(str(), {
              description: 'Keys of tasks already added, e.g. ["E1.1"].',
            }),
          ),
          key: opt(
            str({
              description: 'A returned key: epic E1 or task E1.1; note takes a task key.',
            }),
          ),
          status: opt(str()),
          child: opt(int({ minimum: 1 })),
          verdict: opt(str()),
          met: opt(
            arr(int({ minimum: 1 }), {
              description:
                'Epic only: the numbers of the acceptance criteria you verified, all of them each time.',
            }),
          ),
          text: opt(str()),
        }),
        execute: async (args, api, context) => {
          const cached = await api.memo<ReturnType<typeof structuredReply>>('result', context)
          if (cached) return cached
          const receiptId = await api.memo('receipt-id', randomUUID(), context)
          const text = await api.commit(async (tx) => {
            let coordinator = api.conversationId
            let owner = (await tx.conversation(coordinator))?.owner
            while (owner) {
              coordinator = owner.conversationId
              owner = (await tx.conversation(coordinator))?.owner
            }
            if (args.action !== 'show' && coordinator !== api.conversationId)
              throw new Error(
                `Only conversation ${coordinator} edits this plan; report to it instead`,
              )
            const receipt = await tx.doc(AtomicEditReceipt, api.taskId)
            if (receipt.results[receiptId] !== undefined) return receipt.results[receiptId]
            const plan = await tx.doc(Plan, coordinator)
            const lookup = (key: string) => {
              const epicKey = key.split('.')[0]
              const epic = Object.hasOwn(plan.epics, epicKey) ? plan.epics[epicKey] : undefined
              const item = key.includes('.')
                ? epic && Object.hasOwn(epic.tasks, key)
                  ? epic.tasks[key]
                  : undefined
                : epic
              if (!item) throw new Error(`Unknown key: ${key}`)
              return item
            }
            let result: unknown
            if (args.action === 'create') {
              const title = required(args.title, 'title')
              const body = withCriteria(required(args.body, 'body'))
              const key = `E${plan.next++}`
              plan.epics[key] = {
                key,
                title,
                body,
                status: 'planning',
                tasks: {},
              }
              result = plan.epics[key]
            } else if (args.action === 'add') {
              const epic = lookup(required(args.epic, 'epic'))
              if (!('tasks' in epic)) throw new Error('epic must identify an epic')
              const title = required(args.title, 'title')
              const description = required(args.description, 'description')
              if (!args.role) throw new Error('role is required')
              for (const dep of args.deps ?? []) {
                if (!('notes' in lookup(dep))) throw new Error('deps must identify tasks')
              }
              const key = `${epic.key}.${Object.keys(epic.tasks).length + 1}`
              epic.tasks[key] = {
                key,
                title,
                description,
                role: args.role,
                deps: args.deps ?? [],
                status: 'backlog',
                notes: [],
              }
              result = epic.tasks[key]
            } else if (args.action === 'show') {
              result = args.key === undefined ? plan : lookup(args.key)
            } else {
              const item = lookup(required(args.key, 'key'))
              const task = 'notes' in item
              if (args.action === 'note') {
                if (!task) throw new Error('note requires a task key')
                item.notes.push({
                  at: new Date().toISOString(),
                  text: required(args.text, 'text'),
                })
              } else {
                const statuses = task
                  ? ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'blocked', 'canceled']
                  : ['planning', 'in_progress', 'done', 'blocked']
                if (args.status !== undefined && !statuses.includes(args.status))
                  throw new Error(`Invalid status for ${item.key}: ${args.status}`)
                if (task && args.body !== undefined) throw new Error('body requires an epic key')
                if (!task && (args.description !== undefined || args.child !== undefined))
                  throw new Error('description and child require a task key')
                if (task && args.met !== undefined) throw new Error('met requires an epic key')
                if (!task && args.body !== undefined) withCriteria(args.body)
                if (!task && args.met !== undefined) {
                  const total = criteriaOfBody(args.body ?? item.body)?.length ?? 0
                  const outside = args.met.find((n) => n > total)
                  if (outside !== undefined)
                    throw new Error(`${item.key} has ${total} acceptance criteria, not ${outside}`)
                }
                if (!task && args.body !== undefined) {
                  const before = criteriaOfBody(item.body) ?? []
                  const after = criteriaOfBody(args.body) ?? []
                  if (before.join('\n') !== after.join('\n')) {
                    if (args.met === undefined && item.met)
                      item.met = keepConfirmations(before, after, item.met)
                    item.revision = (item.revision ?? 0) + 1
                    await raiseEstimates(tx, coordinator, { ...item, body: args.body }, {})
                  }
                }
                if (!task && args.met !== undefined)
                  item.met = [...new Set(args.met)].toSorted((a, b) => a - b)
                if (args.status !== undefined) item.status = args.status as typeof item.status
                if (args.title !== undefined) item.title = args.title
                if (args.verdict !== undefined) item.verdict = args.verdict
                if (task) {
                  if (args.description !== undefined) item.description = args.description
                  if (args.child !== undefined) {
                    const child = parseConversationId(args.child)
                    for (const epic of Object.values(plan.epics))
                      for (const other of Object.values(epic.tasks))
                        if (other.key !== item.key && other.child === child) delete other.child
                    item.child = child
                  }
                } else {
                  if (args.body !== undefined) item.body = args.body
                }
              }
              result = item
            }
            if (args.action !== 'show') await indexAndNameChildren(tx, host, coordinator, plan)
            receipt.results[receiptId] = JSON.stringify(result)
            return receipt.results[receiptId]
          }, context)
          return api.memo('result', structuredReply(text), context)
        },
      }),
    ].map((tool) => ({ ...tool, structuredOutputSchema: { type: 'object' } })),
  })
}
