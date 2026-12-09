import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { onCommit } from '../../lib/commits.ts'
import { AgentDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { EventRecord } from '../../shared/events.ts'
import { Answered, Compacted, ContextUsageDoc, ConversationsApi } from '../conversations/api.ts'
import { Branched } from '../lineage/api.ts'
import { LoginChanged } from '../models/api.ts'
import { CheckRan, SubmissionLanded } from '../workspaces/api.ts'
import type { Trigger } from './api.ts'
import type { ContextUsage } from '../conversations/api.ts'
import { Standing, SubagentsApi } from '../subagents/api.ts'
import { describeSchedule } from './schedule.ts'
import type { Automations as Ledger } from './server.ts'
import type { Automation, TriggerEvent } from './types.shared.ts'
import { STANDING } from './types.shared.ts'

const CORE_TRIGGERS: Trigger[] = [
  {
    event: SubmissionLanded,
    description: 'A submission landed',
    fields: {
      sha: 'Landed commit',
      title: 'Submission title',
      target: 'Target branch',
      conversationId: 'Submitting conversation',
    },
  },
  {
    event: CheckRan,
    description: 'A landing check finished',
    fields: { result: 'passed | failed | flaky | timeout' },
  },
  {
    event: LoginChanged,
    description: 'Provider login changed',
    fields: { provider: 'Provider name' },
  },
  { event: Branched, description: 'A branch was created', fields: {} },
  {
    event: Answered,
    description:
      'A conversation ended a run with a final answer; read it with codemode ultimate.entries(id)',
    fields: {
      conversation: 'Conversation id (12 or #12)',
      entry: 'Answer entry id',
    },
  },
  {
    event: Compacted,
    description: 'A conversation compacted',
    fields: {
      conversation: 'Conversation id, or @name for a standing agent',
      reason: 'Compaction reason',
    },
  },
]

export const EVERY_AGENT = '*'

export function describeTrigger(a: Automation): string {
  if (a.schedule) return describeSchedule(a.schedule)
  if (a.event)
    return `on ${a.event.name}${
      a.event.where && Object.keys(a.event.where).length
        ? ` where ${Object.entries(a.event.where)
            .map(([key, value]) => `${key}=${value}`)
            .join(', ')}`
        : ''
    }${a.event.once ? ', once' : ''}`
  return `when ${a.condition!.of === EVERY_AGENT ? 'any agent' : a.condition!.of} context ≥ ${a.condition!.above}%`
}

const offers = (list: string[] | { remove?: string[] } | undefined, name: string) =>
  list === undefined || (Array.isArray(list) ? list.includes(name) : !list.remove?.includes(name))
function summary(event: EventRecord): string {
  const data = event.data as Record<string, unknown>
  if (event.name === 'workspaces.landed')
    return `${event.name} ${String(data.sha).slice(0, 7)} ${JSON.stringify(data.title)}`.slice(
      0,
      200,
    )
  return `${event.name} {${Object.entries(data)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(' ')}}`
    .replace(/\s+/g, ' ')
    .slice(0, 200)
}

export function triggers(
  host: ExtensionHost,
  Automations: typeof Ledger,
  fire: (tx: Tx, a: Automation, at: number, text?: string) => Promise<unknown>,
) {
  const registered = host.resource('automations.triggers', () => new Map<string, Trigger>())
  async function resolve(of: string): Promise<ConversationId | undefined> {
    if (STANDING.test(of)) return host.need(SubagentsApi).standing(of.slice(1), BACKGROUND_CONTEXT)
    if (/^#[1-9]\d*$/.test(of)) return parseConversationId(Number(of.slice(1)))
    return undefined
  }
  async function residents(): Promise<Set<string> | undefined> {
    try {
      return new Set(
        (await host.need(SubagentsApi).residents(BACKGROUND_CONTEXT)).map(({ name }) => name),
      )
    } catch (error) {
      host.notice(`Automation context trigger: ${String(error)}`)
      return undefined
    }
  }
  async function recorded(
    tx: Tx,
    of: string,
    standing: Set<string> | undefined,
  ): Promise<ConversationId | undefined> {
    if (STANDING.test(of))
      return standing?.has(of.slice(1))
        ? (await tx.doc(Standing, ROOT_CONVERSATION_ID))[of.slice(1)]
        : undefined
    return /^#[1-9]\d*$/.test(of) ? parseConversationId(Number(of.slice(1))) : undefined
  }
  async function nudge(tx: Tx, a: Automation, id: ConversationId, usage: ContextUsage) {
    const condition = a.condition!
    if (usage.percent === undefined) return
    const nudged = new Set(condition.nudged)
    if (usage.percent < condition.above) nudged.delete(id)
    else if (!nudged.has(id)) {
      const agent = await tx.doc(AgentDoc, id)
      const canCompactItself =
        !(await tx.conversation(id))?.owner &&
        !(await tx.doc(host.metadata, id)).external &&
        offers(agent.tools, 'compact') &&
        offers(agent.modelTools, 'compact')
      if (!canCompactItself) return
      nudged.add(id)
      const text = `You're at ${Math.round(usage.percent)}% of your context window. Compact yourself with the \`compact\` tool when it suits, after the current piece of work, then keep going.`
      await host.need(ConversationsApi).submitAfter(tx, id, {
        type: 'write',
        requestId: `${a.id}:${usage.entry ?? usage.at}`,
        entry: {
          kind: 'automations.fired',
          data: { id: a.id, name: a.name, text },
          model: [{ role: 'user', content: text, timestamp: Date.now() }],
        },
      })
      a.fires++
      a.lastFireAt = Date.now()
    }
    condition.nudged = [...nudged]
  }
  async function evaluate(tx: Tx, a: Automation, id?: ConversationId, measured?: ContextUsage) {
    if (!a.enabled || !a.condition || !id) return
    const usage = measured ?? (await tx.doc(ContextUsageDoc, id))
    if (usage.percent === undefined) return
    const condition = a.condition
    condition.value = usage.percent
    const rearmBelowPercent = condition.above - 10
    if (usage.percent < rearmBelowPercent) condition.armed = true
    if (usage.percent < condition.above || !condition.armed) return
    const count = (n: number) =>
      Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
    await fire(
      tx,
      a,
      Date.now(),
      `${condition.of} context ${Math.round(usage.percent)}%${usage.tokens !== undefined && usage.window !== undefined ? ` (${count(usage.tokens)}/${count(usage.window)})` : ''}`,
    )
    condition.armed = false
  }
  let stop: (() => void) | undefined
  let measurementsInCommitOrder = Promise.resolve()
  let closed = false
  async function check(changed?: Map<ConversationId, ContextUsage>) {
    const state = await host.harness().snapshot(Automations, BACKGROUND_CONTEXT)
    const conditions = Object.values(state?.automations ?? {}).filter(
      (a) => a.enabled && a.condition,
    )
    const standing = conditions.some((a) => STANDING.test(a.condition!.of))
      ? await residents()
      : undefined
    for (const a of conditions) {
      if (closed) continue
      if (a.condition!.of === EVERY_AGENT) {
        for (const [id, usage] of changed ?? [])
          await host.harness().commit(async (tx) => {
            const current = (await tx.doc(Automations)).automations[a.id]
            if (current?.enabled) await nudge(tx, current, id, usage)
          }, BACKGROUND_CONTEXT)
        continue
      }
      await host.harness().commit(async (tx) => {
        const current = (await tx.doc(Automations)).automations[a.id]
        if (current?.condition?.of !== a.condition!.of) return
        const target = await recorded(tx, current.condition.of, standing)
        if (target === undefined) return
        if (changed && !changed.has(target)) return
        await evaluate(tx, current, target, changed?.get(target))
      }, BACKGROUND_CONTEXT)
    }
  }
  function install() {
    host.react(
      'triggers',
      CORE_TRIGGERS.map(({ event }) => event),
      (tx, event) => matched(tx, event),
      { from: { cursorOf: 'automations/events' } },
    )
  }
  async function matched(tx: Tx, event: EventRecord) {
    const state = await tx.doc(Automations)
    const standing = await tx.doc(Standing, ROOT_CONVERSATION_ID)
    const expectedNow = (value: string | number | boolean) =>
      typeof value === 'string' && STANDING.test(value)
        ? Object.hasOwn(standing, value.slice(1))
          ? standing[value.slice(1)]
          : null
        : value
    for (const a of Object.values(state.automations)) {
      if (!a.enabled || a.event?.name !== event.name || event.id <= a.event.sinceEvent) continue
      const answeredBeforeCreation =
        a.event.afterEntry !== undefined &&
        (event.data as { entry: number }).entry <= a.event.afterEntry
      if (answeredBeforeCreation) continue
      if (
        Object.entries(a.event.where ?? {}).every(
          ([key, value]) => (event.data as Record<string, unknown>)[key] === expectedNow(value),
        )
      ) {
        await fire(tx, a, Date.now(), summary(event))
        if (a.event.once) a.enabled = false
      }
    }
  }
  function register(trigger: Trigger) {
    registered.set(trigger.event.name, trigger)
    return () => {
      if (registered.get(trigger.event.name) === trigger) registered.delete(trigger.event.name)
    }
  }
  function list(): TriggerEvent[] {
    return [...CORE_TRIGGERS, ...registered.values()].map(({ event, description, fields }) => ({
      name: event.name,
      description,
      fields,
    }))
  }
  async function open() {
    closed = false
    stop?.()
    stop = onCommit(host.harness(), (publication) => {
      const changed = new Map<ConversationId, ContextUsage>()
      for (const change of publication.changes)
        if (
          change.type === 'document' &&
          change.kind === 'change' &&
          change.record.kind === ContextUsageDoc.definition.kind &&
          change.conversationId !== undefined
        )
          changed.set(change.conversationId, structuredClone(change.value as ContextUsage))
      if (changed.size)
        measurementsInCommitOrder = measurementsInCommitOrder
          .then(() => check(changed))
          .catch((error: unknown) => {
            host.notice(`Automation context trigger: ${String(error)}`)
          })
    })
    await check()
  }
  async function close() {
    closed = true
    stop?.()
    stop = undefined
    await measurementsInCommitOrder
  }
  return { resolve, evaluate, install, open, close, matched, register, list }
}
