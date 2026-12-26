import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { isDeepStrictEqual } from 'node:util'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { arr, bool, int, lit, map, num, obj, opt, str, union } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID,
  section,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { EVENT_FEED } from '../../shared/events.ts'
import type { EventRecord } from '../../shared/events.ts'
import { implementAction } from '../../lib/actions.ts'
import { Standing, SubagentsApi } from '../subagents/api.ts'
import { Branches, WorkspacesApi } from '../workspaces/api.ts'
import { Answered } from '../conversations/api.ts'
import { AutomationsApi } from './api.ts'
import {
  CreateAction,
  DeleteAction,
  DismissAction,
  ListAction,
  PauseAction,
  ResumeAction,
  RunAction,
  UpdateAction,
} from './refs.ts'
import { describeNext, nextAt, parseSchedule } from './schedule.shared.ts'
import { scheduler } from './scheduler.ts'
import { triggers } from './triggers.ts'
import { clearPrompt, Prompts } from './prompts.ts'
import { describeTrigger, NUDGE } from './describe.shared.ts'
import type { Args, Automation, Definition, Subscriber, Trigger } from './types.shared.ts'
import { STANDING } from './types.shared.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { isRemovedLegacyAutomation } from './legacy.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
export type { Automation } from './types.shared.ts'
type Ledger = { next: number; automations: Record<string, Automation> }
export const Automations = defineDoc<Ledger>({
  kind: 'ultimate.automations',
  checkpointWhen: checkpointEvery(100),
  version: 3,
  scope: 'session',
  initial: () => ({ next: 1, automations: {} }),
})
type Change = { result: JsonValue; abort?: TaskId }
const ReceiptsByToolCallId = defineDoc<Record<string, Partial<Change>>>({
  kind: 'ultimate.automation-receipts',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({}),
})
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
function required(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${field} is required`)
  return v.trim()
}
const operations = [
  'events',
  'list',
  'create',
  'update',
  'pause',
  'resume',
  'run',
  'delete',
] as const
const SUBSCRIBERS_IN_CALL_ORDER = 'sequential'
const DEFAULT_NUDGE_PERCENT = 40
const HOUSEKEEPING: Definition[] = [
  { key: 'cleanup', name: 'Cleanup', schedule: 'every 14d', subscribers: ['@ultimate'] },
  {
    key: 'night-watch',
    name: 'Night watch',
    schedule: 'every 30m',
    subscribers: ['@ultimate'],
    startPaused: true,
  },
]
const DEFAULT_NUDGE: Definition = {
  key: NUDGE,
  name: 'Compaction nudge',
  condition: { metric: 'context', of: '@ultimate', above: DEFAULT_NUDGE_PERCENT },
  subscribers: [],
}
const legacyCleanup = (a: Automation, ultimate: ConversationId | undefined) =>
  a.name === 'Cleanup' &&
  a.schedule?.kind === 'every' &&
  a.schedule.ms === 14 * 86_400_000 &&
  a.subscribers.length === 1 &&
  (a.subscribers[0] === '@ultimate' || a.subscribers[0] === ultimate)
const RETIRED_FIELDS = [
  'runs',
  'recentFires',
  'scope',
  'agent',
  'model',
  'thinking',
  'key',
] as const
const RETIRED_CONDITION_FIELDS = ['cooldownMs', 'firedAt', 'waker', 'inputAt'] as const
const backends = new WeakMap<ExtensionHost, ReturnType<typeof backend>>()
function backend(host: ExtensionHost) {
  const schedule = scheduler(host, Automations)
  const trigger = triggers(host, Automations, schedule.fire)
  async function subscriber(value: unknown): Promise<Subscriber> {
    if (typeof value === 'number' || (typeof value === 'string' && /^#[1-9]\d*$/.test(value))) {
      const id = parseConversationId(typeof value === 'number' ? value : Number(value.slice(1)))
      if (
        !Number.isInteger(id) ||
        id < 1 ||
        !(await host.harness().conversation(id, BACKGROUND_CONTEXT))
      )
        throw new Error(`Unknown subscriber #${id}`)
      return id
    }
    if (typeof value === 'string' && STANDING.test(value)) {
      await host
        .need(SubagentsApi)
        .standing(value.slice(1), BACKGROUND_CONTEXT)
        .catch((error: unknown) => {
          throw new Error(`Unknown subscriber ${value}`, { cause: error })
        })
      return value
    }
    throw new Error('subscribers must be #id or @name')
  }
  async function validate(args: Args, caller?: ConversationId) {
    if (!operations.includes(args.action as (typeof operations)[number]))
      throw new Error(`Unknown action: ${args.action}`)
    const triggerCount = [args.schedule, args.event, args.condition].filter(
      (v) => v !== undefined,
    ).length
    if (args.action === 'create') {
      required(args.name, 'name')
      if (triggerCount !== 1)
        throw new Error('Exactly one of schedule, event or condition is required')
      if (!args.subscribers?.length && !caller) throw new Error('subscribers are required')
    }
    if (args.action === 'update' && triggerCount > 1)
      throw new Error('Pass at most one of schedule, event or condition')
    if (args.name !== undefined) required(args.name, 'name')
    if (args.schedule !== undefined) parseSchedule(args.schedule)
    if (args.event !== undefined) {
      const event = trigger.list().find(({ name }) => name === args.event!.name)
      if (!event) throw new Error(`Unknown event: ${args.event.name}`)
      if (args.event.name === Answered.name) {
        const of = String(args.event.where?.conversation ?? '')
        if (!/^#?[1-9]\d*$/.test(of) || args.event.once !== true)
          throw new Error(
            'conversations.answered takes where.conversation (an id) and once: true, so an answer never wakes in a loop; for "tell me when #12 finishes" pass {name: "conversations.answered", where: {conversation: 12}, once: true}',
          )
        const id = parseConversationId(Number(of.replace('#', '')))
        if (!(await host.harness().conversation(id, BACKGROUND_CONTEXT)))
          throw new Error(`Unknown conversation #${id}`)
        args.event = { ...args.event, where: { ...args.event.where, conversation: id } }
      }
      for (const [key, value] of Object.entries(args.event.where ?? {})) {
        if (!Object.hasOwn(event.fields, key)) throw new Error(`Unknown where field: ${key}`)
        if (!['string', 'number', 'boolean'].includes(typeof value))
          throw new Error('where values must be strings, numbers or booleans')
      }
    }
    if (args.condition !== undefined) {
      const c = args.condition
      if (c.metric !== 'context') throw new Error('condition metric must be context')
      if (!Number.isInteger(c.above) || c.above < 1 || c.above > 99)
        throw new Error('above must be an integer from 1 to 99')
      if (args.action === 'update' && args.id === NUDGE && c.of !== '@ultimate')
        throw new Error(
          `The built-in ${NUDGE} watches only @ultimate; pass of: "@ultimate", or create an automation for ${c.of}`,
        )
      const target = typeof c.of === 'string' ? await trigger.resolve(c.of) : undefined
      if (!target || !(await host.harness().conversation(target, BACKGROUND_CONTEXT)))
        throw new Error(`Unknown of: ${c.of}`)
    }
    if (args.prompt !== undefined) {
      required(args.prompt.title, 'prompt.title')
      if (!Array.isArray(args.prompt.actions) || !args.prompt.actions.length)
        throw new Error('prompt.actions needs at least one {label, text}')
      for (const action of args.prompt.actions) {
        required(action.label, 'prompt action label')
        required(action.text, 'prompt action text')
      }
    }
    if (args.subscribers !== undefined && !Array.isArray(args.subscribers))
      throw new Error('subscribers must be #id or @name')
  }
  async function prepare(
    args: Args,
    caller?: ConversationId,
    createdBy: Automation['createdBy'] = caller,
  ) {
    await validate(args, caller)
    const condition =
      args.condition ??
      (args.action === 'resume'
        ? (await host.harness().snapshot(Automations, BACKGROUND_CONTEXT))?.automations[
            required(args.id, 'id')
          ]?.condition
        : undefined)
    const listed = args.subscribers?.length
      ? args.subscribers
      : args.action === 'create'
        ? [caller!]
        : undefined
    return {
      subscribers: listed && [...new Set(await Promise.all(listed.map(subscriber)))],
      target: condition ? await trigger.resolve(condition.of) : undefined,
      createdBy,
    }
  }
  async function eventActivationCursor(tx: Tx) {
    const feed = host.doc(EVENT_FEED)
    if (!feed) throw new Error('The event feed is not available')
    return (
      ((await tx.doc(feed, ROOT_CONVERSATION_ID)) as { events: EventRecord[] }).events.at(-1)?.id ??
      0
    )
  }
  async function setTrigger(
    tx: Tx,
    a: Automation,
    t: { schedule?: string; event?: Trigger['event']; condition?: Trigger['condition'] },
  ) {
    if (t.schedule !== undefined) {
      delete a.event
      delete a.condition
      a.schedule = parseSchedule(t.schedule)
    }
    if (t.event !== undefined) {
      delete a.schedule
      delete a.condition
      a.event = { ...t.event, sinceEvent: a.event?.sinceEvent ?? (await eventActivationCursor(tx)) }
      const target = t.event.name === Answered.name ? t.event.where?.conversation : undefined
      if (typeof target === 'number') {
        const latest = await tx.latestEntryId(parseConversationId(target))
        if (latest !== undefined) a.event.afterEntry = latest
      }
    }
    if (t.condition !== undefined) {
      delete a.schedule
      delete a.event
      const { metric, of, above } = t.condition
      const changed = a.condition?.of !== of || a.condition?.above !== above
      a.condition = {
        ...a.condition,
        metric,
        of,
        above,
        armed: changed ? true : (a.condition?.armed ?? true),
      }
    }
  }
  async function plan(tx: Tx, a: Automation, oldSchedule: Automation['schedule'], wasOn: boolean) {
    const live =
      a.scheduler !== undefined && (await tx.task(a.scheduler))?.state.status !== 'terminal'
    const abort = live ? a.scheduler : undefined
    const replan = !isDeepStrictEqual(a.schedule, oldSchedule) || a.enabled !== wasOn
    if (!replan && (live || !a.enabled || !a.schedule)) return undefined
    delete a.scheduler
    if (replan) delete a.nextAt
    if (a.enabled && a.schedule) {
      a.nextAt ??= nextAt(a.schedule, Date.now(), a.lastFireAt ?? Date.now())
      a.scheduler = await tx.createTask(
        schedule.Scheduler,
        { id: a.id },
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
    }
    return abort
  }
  async function change(
    tx: Tx,
    args: Args,
    prepared: Awaited<ReturnType<typeof prepare>>,
  ): Promise<Change> {
    if (args.action === 'events') return { result: json(trigger.list()) }
    const state = await tx.doc(Automations)
    if (args.action === 'list')
      return {
        result: Object.values(state.automations).map((a) => ({
          ...json(a),
          trigger: describeTrigger(a),
        })),
      }
    const now = Date.now()
    const id = args.action === 'create' ? `A${state.next++}` : required(args.id, 'id')
    if (args.action === 'create')
      state.automations[id] = {
        id,
        name: required(args.name, 'name'),
        enabled: true,
        createdAt: now,
        updatedAt: now,
        subscribers: prepared.subscribers!,
        fires: 0,
        ...(prepared.createdBy !== undefined ? { createdBy: prepared.createdBy } : {}),
      }
    const a = state.automations[id]
    if (!a) throw new Error(`Unknown automation: ${id}`)
    if (args.action === 'run') return { result: await schedule.fire(tx, a, now) }
    if (args.action === 'delete') {
      delete state.automations[id]
      return { result: { id }, ...(a.scheduler ? { abort: a.scheduler } : {}) }
    }
    if (args.action === 'resume' && a.schedule?.kind === 'at' && Date.parse(a.schedule.time) <= now)
      throw new Error('This one-shot time has passed; update the time first')
    const oldSchedule = a.schedule && { ...a.schedule }
    const wasOn = args.action === 'create' ? false : a.enabled
    if (args.name !== undefined) a.name = required(args.name, 'name')
    if (args.action === 'update' && prepared.subscribers) a.subscribers = prepared.subscribers
    if (args.prompt !== undefined) a.prompt = json(args.prompt)
    await setTrigger(tx, a, args)
    if (args.action === 'pause') a.enabled = false
    if (args.action === 'resume') {
      a.enabled = true
      if (a.event) a.event.sinceEvent = await eventActivationCursor(tx)
    }
    if (
      args.action === 'create' ||
      args.action === 'resume' ||
      (args.action === 'update' && args.condition !== undefined)
    )
      await trigger.evaluate(tx, a, prepared.target)
    a.updatedAt = now
    const abort = await plan(tx, a, oldSchedule, wasOn)
    return { result: json(a), ...(abort ? { abort } : {}) }
  }
  async function apply(receipt: Partial<Change>) {
    if (receipt.abort) await host.harness().abortTask(receipt.abort, BACKGROUND_CONTEXT)
  }
  async function operate(
    args: Args,
    caller?: ConversationId,
    createdBy?: Automation['createdBy'],
  ): Promise<JsonValue> {
    const prepared = await prepare(args, caller, createdBy ?? caller)
    const receipt = await host
      .harness()
      .commit(async (tx) => json(await change(tx, args, prepared)), BACKGROUND_CONTEXT)
    await apply(receipt)
    return receipt.result
  }
  async function ensure(tx: Tx, def: Definition): Promise<Automation> {
    if (def.schedule?.startsWith('in '))
      throw new Error(
        `Built-in ${def.key}: use an absolute or recurring schedule, not ${def.schedule}`,
      )
    const ledger = (await tx.doc(Automations)).automations
    const now = Date.now()
    const existing = ledger[def.key]
    ledger[def.key] ??= {
      id: def.key,
      name: def.name,
      enabled: !def.startPaused,
      createdAt: now,
      updatedAt: now,
      subscribers: [],
      fires: 0,
    }
    const a = ledger[def.key]
    const before = json(a)
    const oldSchedule = existing?.schedule && { ...existing.schedule }
    const wasOn = existing ? existing.enabled : false
    a.name = def.name
    a.subscribers = [...def.subscribers]
    if (def.enabled !== undefined) a.enabled = def.enabled
    await setTrigger(tx, a, def)
    if (a.condition && def.condition) a.condition.above = def.condition.above
    if (!isDeepStrictEqual(before, a)) a.updatedAt = now
    await plan(tx, a, oldSchedule, wasOn)
    return json(a)
  }
  async function remove(tx: Tx, key: string) {
    delete (await tx.doc(Automations)).automations[key]
  }
  async function open() {
    const { dropped, abort } = await host.harness().commit(async (tx) => {
      const ledger = (await tx.doc(Automations)).automations
      const removed = Object.values(ledger).filter((a) =>
        isRemovedLegacyAutomation(a as unknown as Record<string, unknown>),
      )
      const abortTasks: TaskId[] = []
      const trackLiveScheduler = async (taskId: TaskId | undefined) => {
        if (taskId !== undefined && (await tx.task(taskId))?.state.status !== 'terminal')
          abortTasks.push(taskId)
      }
      for (const a of removed) {
        await trackLiveScheduler(a.scheduler)
        delete ledger[a.id]
      }
      for (const a of Object.values(ledger)) {
        const stored = a as unknown as Record<string, unknown>
        for (const field of RETIRED_FIELDS) delete stored[field]
        const condition = a.condition as unknown as Record<string, unknown> | undefined
        if (condition) for (const field of RETIRED_CONDITION_FIELDS) delete condition[field]
      }
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const cleanup = Object.values(ledger).find((a) => legacyCleanup(a, ultimate))
      if (cleanup && !ledger.cleanup) {
        await trackLiveScheduler(cleanup.scheduler)
        ledger.cleanup = { ...json(cleanup), id: 'cleanup' }
        delete ledger.cleanup.scheduler
        delete ledger[cleanup.id]
      }
      return {
        dropped: removed.map((a) => `${a.id} ${a.name}`),
        abort: abortTasks,
      }
    }, BACKGROUND_CONTEXT)
    for (const id of abort) await host.harness().abortTask(id, BACKGROUND_CONTEXT)
    for (const def of HOUSEKEEPING)
      await host.harness().commit((tx) => ensure(tx, def), BACKGROUND_CONTEXT)
    await host.harness().commit(async (tx) => {
      const nudge = (await tx.doc(Automations)).automations[NUDGE]
      if (!nudge) await ensure(tx, DEFAULT_NUDGE)
      const condition = nudge?.condition
      if (!condition || condition.of === '@ultimate') return
      const { ultimate } = await tx.doc(Standing, ROOT_CONVERSATION_ID)
      const nudged = condition.nudged ?? []
      for (const id of nudged) if (id !== ultimate) await clearPrompt(tx, id, NUDGE)
      Object.assign(condition, {
        of: '@ultimate',
        nudged: nudged.filter((id) => id === ultimate),
      })
    }, BACKGROUND_CONTEXT)
    if (dropped.length)
      host.notice(
        `Automations now only wake conversations on a schedule, event or context condition; removed scripts, prompt runs, idle waits and old feature-made records: ${dropped.join(', ')}. Recreate one with automation create if it is still wanted.`,
      )
  }
  return { ...schedule, prepare, change, apply, operate, trigger, ensure, remove, open }
}
export const docs = [Prompts]
const input = (args: unknown, action: string): Args => ({
  ...(args as Omit<Args, 'action'>),
  action,
})
export const actions = {
  events: (_args: JsonValue, { host }: { host: ExtensionHost }) =>
    backends.get(host)!.trigger.list(),
  list: implementAction(
    ListAction,
    async (args, { host }) => (await backends.get(host)!.operate(input(args, 'list'))) as never,
  ),
  create: implementAction(
    CreateAction,
    async (args, { host, conversationId, by }) =>
      (await backends
        .get(host)!
        .operate(
          input(args, 'create'),
          conversationId,
          by.source === 'person' ? 'user' : conversationId,
        )) as Automation,
  ),
  update: implementAction(
    UpdateAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'update'))) as Automation,
  ),
  pause: implementAction(
    PauseAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'pause'))) as Automation,
  ),
  resume: implementAction(
    ResumeAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'resume'))) as Automation,
  ),
  run: implementAction(
    RunAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'run'))) as { id: string },
  ),
  dismiss: implementAction(DismissAction, async (args, { host, conversationId }) => {
    if (conversationId === undefined) throw new Error('dismiss needs the prompt’s conversation')
    await host
      .harness()
      .commit(
        (tx) => clearPrompt(tx, conversationId, required(input(args, 'dismiss').id, 'id')),
        BACKGROUND_CONTEXT,
      )
    return null
  }),
  delete: implementAction(
    DeleteAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'delete'))) as { id: string },
  ),
}
export const pollActions = ['list']
export default function automations(host: ExtensionHost) {
  host.need(SubagentsApi)
  host.need(WorkspacesApi)
  host.want(Branches)
  const api = backend(host)
  backends.set(host, api)
  host.implement(AutomationsApi, {
    ensure: api.ensure,
    remove: api.remove,
    read: async (tx, id) => {
      const a = (await tx.doc(Automations)).automations[id]
      return a && json(a)
    },
    trigger: api.trigger.register,
    matched: api.trigger.matched,
  })
  api.trigger.install()
  host.onOpen(async (opened) => {
    await api.open()
    opened.defer(api.trigger.close)
    await api.trigger.open()
  })
  return defineExtension({
    name: 'automations',
    tasks: [api.Scheduler, api.Deliver],
    sections: [
      section(
        'automations',
        async ({ read, conversationId }, context) => {
          const state = await read.snapshot(Automations, context)
          const standing = await read.snapshot(Standing, ROOT_CONVERSATION_ID, context)
          const concerns = (a: Automation) =>
            a.createdBy === conversationId ||
            a.subscribers.some(
              (s) =>
                s === conversationId ||
                (typeof s === 'string' && standing?.[s.slice(1)] === conversationId),
            )
          const lines = Object.values(state?.automations ?? {})
            .filter((a) => a.enabled && concerns(a))
            .map((a) => `${a.id} ${a.name}: ${describeTrigger(a)}`)
          const orderedEmptySection = ''
          return lines.length
            ? `<automations>\n${lines.join('\n')}\n</automations>`
            : orderedEmptySection
        },
        { tag: false },
      ),
    ],
    tools: [
      defineTool({
        name: 'automation',
        ...safeToRerun('Receipts deduplicate ledger changes.'),
        executionMode: SUBSCRIBERS_IN_CALL_ORDER,
        description:
          'Wake conversations later: one trigger (schedule, event or condition) and subscribers (#id|@name, default the caller). create {name, trigger, subscribers?}. schedule: cron "0 9 * * 1-5" Europe/Vienna, at <ISO time>, in 30m, every 15m. event {name,where?,once?}: action events lists them; once: true disables it after its first fire, e.g. {name:"conversations.answered",where:{conversation:12},once:true} wakes you when #12 next answers. condition {metric:"context",of:"@name"|"#id",above}. list; these take {id}: update, pause, resume, run, delete. prompt {title, body?, actions: [{label, text}]} on create/update shows a bar above the composer of each subscriber instead of waking it; a button sends its text as the user. Details: extensions/automations/README.md in the Ultimate clone.',
        parameters: obj({
          action: strEnum(operations),
          id: opt(str()),
          name: opt(str()),
          schedule: opt(str()),
          event: opt(
            obj({ name: str(), where: opt(map(union([str(), num(), bool()]))), once: opt(bool()) }),
          ),
          condition: opt(
            obj({ metric: lit('context'), of: str(), above: int({ minimum: 1, maximum: 99 }) }),
          ),
          subscribers: opt(arr(union([int({ minimum: 1 }), str()]))),
          prompt: opt(
            obj({
              title: str(),
              body: opt(str()),
              actions: arr(obj({ label: str(), text: str() })),
            }),
          ),
        }),
        execute: async (rawArgs, tool, context) => {
          const args: Args = {
            ...rawArgs,
            subscribers: rawArgs.subscribers?.map((id) =>
              typeof id === 'number' ? parseConversationId(id) : id,
            ),
          }
          const cached = await tool.memo<{ output: { type: 'text'; text: string }[] }>(
            'result',
            context,
          )
          if (cached) return cached
          const caller = tool.conversationId
          let receipt = await tool.commit(
            async (tx) =>
              json((await tx.doc(ReceiptsByToolCallId, tool.taskId))[tool.callId] ?? {}),
            context,
          )
          if (receipt.result === undefined) {
            const prepared = await api.prepare(args, caller)
            receipt = await tool.commit(async (tx) => {
              const saved = await tx.doc(ReceiptsByToolCallId, tool.taskId)
              saved[tool.callId] ??= json(await api.change(tx, args, prepared))
              return json(saved[tool.callId])
            }, context)
          }
          await api.apply(receipt)
          return tool.memo(
            'result',
            { output: [{ type: 'text' as const, text: concise(receipt.result!) }] },
            context,
          )
        },
      }),
    ],
  })
}
function concise(value: JsonValue): string {
  if (Array.isArray(value)) return value.length ? value.map(concise).join('\n') : 'None.'
  if (value && typeof value === 'object' && 'enabled' in value) {
    const a = value as Automation
    const to = a.subscribers.map((s) => (typeof s === 'number' ? `#${s}` : s)).join(', ')
    const next = a.nextAt !== undefined ? ` — ${describeNext(a.nextAt, Date.now())}` : ''
    return `${a.id} ${a.name} — ${describeTrigger(a)}${next} — ${a.enabled ? 'enabled' : 'paused'}${to ? ` → ${to}` : ''}`
  }
  return JSON.stringify(value)
}
