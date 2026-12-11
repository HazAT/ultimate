import { parseConversationId, parseTaskId } from '../../lib/ids.shared.ts'
import type { TaskId, Tx, ConversationId } from '@earendil-works/pi-durable'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { access, link, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { arr, bool, int, lit, map, num, obj, opt, str, union } from '@earendil-works/pi-schema'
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
import type { ActionContext } from '../../server/actions.ts'
import { EVENT_FEED } from '../../shared/events.ts'
import type { EventRecord } from '../../shared/events.ts'
import { implementAction } from '../../lib/actions.ts'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import { validateName } from '../../lib/secrets.ts'
import { groupAlive } from '../../lib/process-group.ts'
import { writeJson } from '../../lib/json-file.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { MessagesApi } from '../messages/api.ts'
import { Branches, WorkspacesApi } from '../workspaces/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Rewound } from '../lineage/api.ts'
import { AutomationsApi, Hold } from './api.ts'
import {
  CreateAction,
  DeleteAction,
  DescribeAction,
  ListAction,
  PauseAction,
  ResumeAction,
  RunAction,
  UpdateAction,
  SubscribeAction,
  UnsubscribeAction,
  LogAction,
  ScriptAction,
  EscalateAction,
  EventsAction,
} from './refs.ts'
import { describeNext, describeSchedule, nextAt, parseSchedule } from './schedule.ts'
import { scheduler } from './scheduler.ts'
import { triggers, describeTrigger } from './triggers.ts'
import { concludeWatcher, supervisor } from './supervisor.ts'
import type { Prepared } from './supervisor.ts'
import type {
  Args,
  Automation,
  AutomationListItem,
  Effect,
  Run,
  Manifest,
  Subscriber,
} from './types.shared.ts'
import { isSlug, RUN_PROFILE, STANDING, THINKING } from './types.shared.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
export type { Automation, Run } from './types.shared.ts'
export { launchHandshake } from './supervisor.ts'
type Ledger = { next: number; automations: Record<string, Automation> }
export const Automations = defineDoc<Ledger>({
  kind: 'ultimate.automations',
  checkpointWhen: checkpointEvery(100),
  version: 3,
  scope: 'session',
  initial: () => ({ next: 1, automations: {} }),
  migrate: (value) => {
    const ledger = value as unknown as Ledger
    for (const a of Object.values(ledger.automations)) {
      a.subscribers ??= []
      if (a.fires === undefined) {
        a.fires = a.runs.length
        const legacyIntervalAnchor = a.runs.at(-1)
        if (legacyIntervalAnchor) a.lastFireAt = legacyIntervalAnchor.firedAt
      }
      if (a.scope === 'project' && !a.prompt && !a.subscribers.length) {
        a.subscribers = ['@ultimate']
        a.script!.to = '@ultimate'
      }
      if (a.condition && a.condition.firedAt === undefined && a.lastFireAt !== undefined)
        a.condition.firedAt = a.lastFireAt
    }
    return ledger
  },
})
type Change = { result: JsonValue; abort?: TaskId; effect?: Effect; stop?: ConversationId }
// What this conversation's context last showed of the list, and the head it was shown at. A branch starts with the
// value it had at the fork, as its inherited history does. A rewind drops entries without moving the head, so it sets
// `forget`: the next input shows the list again, or says there is none when it ever showed one.
const AutomationsSeen = defineDoc<{ noted?: string; head?: number; forget?: true; listed?: true }>({
  kind: 'automations.shown',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'rewindable',
  fork: 'asOf',
  initial: () => ({}),
})
// The enabled automations as the model sees them. Not a system-prompt section: this text changes whenever an
// automation is created, deleted, finishes or changes state, and each change would rewrite the system prompt and
// drop the provider's cache of the whole conversation.
export function automationsNote(ledger: Pick<Ledger, 'automations'> | undefined): string {
  const lines = Object.values(ledger?.automations ?? {})
    .filter((a) => a.enabled)
    .map((a) => `${a.id} ${a.name}: ${describeTrigger(a)}`)
  return lines.length ? `<automations>\n${lines.join('\n')}\n</automations>` : ''
}
const ReceiptsByToolCallId = defineDoc<Record<string, Partial<Change>>>({
  kind: 'ultimate.automation-receipts',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({}),
})
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
function reachesSomeone(a: Automation) {
  if (!a.prompt && !a.subscribers.length)
    throw new Error('At least one of prompt or subscribers is required')
}
function required(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${field} is required`)
  return v.trim()
}
const SUBSCRIBERS_IN_CALL_ORDER = 'sequential'
const operations = [
  'events',
  'list',
  'create',
  'update',
  'pause',
  'resume',
  'run',
  'runs',
  'log',
  'abort',
  'escalate',
  'subscribe',
  'unsubscribe',
  'delete',
] as const
const backends = new WeakMap<ExtensionHost, ReturnType<typeof backend>>()
function backend(host: ExtensionHost) {
  const schedule = scheduler(host, Automations, (...args) => scripts.deliver(...args))
  const scripts = supervisor(host, Automations, schedule.fire)
  const trigger = triggers(host, Automations, schedule.fire, schedule.scanRunsBeforeWrites)
  const {
    trusted,
    agentFor,
    projectDir,
    manifest,
    committedManifest,
    profileOf,
    discover,
    snapshot,
    runPath,
    validId,
    agentConversation,
    deliver,
    tail,
    MANIFEST,
  } = scripts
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
  const resolveAll = async (values: unknown[]) => [
    ...new Set(await Promise.all(values.map(subscriber))),
  ]
  async function prepareScript(args: Args, caller?: ConversationId): Promise<Prepared> {
    if (args.action === 'create') {
      if (!caller) throw new Error('create requires a caller conversation')
      if (args.scope !== 'project') {
        if (args.slug !== undefined) throw new Error('slug is only for project automations')
        return await agentFor(caller)
      }
      if (!(await trusted()))
        throw new Error("Choose this project's local setup before creating project automations")
      if (args.to !== undefined && !STANDING.test(args.to))
        throw new Error('A project automation wakes a standing agent: to must be @name')
      if (!(await host.harness().conversation(caller, BACKGROUND_CONTEXT)))
        throw new Error(`Unknown caller #${caller}`)
      const slug =
        args.slug ??
        required(args.name, 'name')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^[^a-z]+|-+$/g, '')
          .slice(0, 40)
          .replace(/-+$/, '')
      if (typeof slug !== 'string' || !isSlug(slug))
        throw new Error(
          'slug must match ^[a-z][a-z0-9-]*$ (at most 63 characters) and not be an object key',
        )
      const committed: Manifest = manifest({
        name: required(args.name, 'name'),
        ask: required(args.ask, 'ask'),
        once: args.once ?? true,
        ...(args.secrets?.length ? { secrets: args.secrets } : {}),
        to: args.to,
        ...profileOf(args),
      })!
      const path = join(projectDir(slug), MANIFEST)
      const existing = await readFile(path, 'utf8').catch(ignoring(isMissing))
      const taken = (cause?: unknown) =>
        new Error(`Automation ${slug} already exists; pass another slug`, { cause })
      if (existing !== undefined) {
        let parsed: unknown
        try {
          parsed = JSON.parse(existing)
        } catch (error) {
          throw taken(error)
        }
        if (JSON.stringify(manifest(parsed)) !== JSON.stringify(committed)) throw taken()
      } else {
        await mkdir(projectDir(slug), { recursive: true })
        const exclusiveManifestDraft = `${path}.${process.pid}.${randomUUID()}`
        await writeFile(
          exclusiveManifestDraft,
          `${JSON.stringify(committedManifest(committed), null, 2)}\n`,
          {
            flush: true,
          },
        )
        try {
          await link(exclusiveManifestDraft, path)
        } catch (error) {
          if (errnoCode(error) !== 'EEXIST') throw error
          const found = manifest(JSON.parse(await readFile(path, 'utf8')))
          if (JSON.stringify(found) !== JSON.stringify(committed)) throw taken()
        } finally {
          await rm(exclusiveManifestDraft, { force: true })
        }
      }
      await discover()
      return { slug, manifest: committed }
    }
    const id = validId(args.id)
    if (!id.startsWith('A')) await discover()
    const sub = await snapshot(id)
    const prepared: Prepared = {}
    if (
      args.action === 'update' &&
      sub.scope === 'project' &&
      [args.name, args.ask, args.once, args.secrets, ...RUN_PROFILE.map((key) => args[key])].some(
        (value) => value !== undefined,
      )
    ) {
      const script = sub.script!
      prepared.previousAsk = script.ask
      prepared.previousOnce = script.once
      const changed = (key: (typeof RUN_PROFILE)[number]) =>
        args[key] === undefined ? sub[key] : args[key] || undefined
      const reachesNoOne =
        !changed('prompt') &&
        !(args.subscribers ?? sub.subscribers).length &&
        (args.subscribers || script.to)
      if (reachesNoOne) throw new Error('At least one of prompt or subscribers is required')
      await writeJson(
        join(projectDir(id), MANIFEST),
        committedManifest(
          manifest({
            name: args.name?.trim() ?? sub.name,
            ask: args.ask?.trim() ?? script.ask,
            once: args.once ?? script.once,
            ...((args.secrets ?? script.secrets)?.length
              ? { secrets: args.secrets ?? script.secrets }
              : {}),
            to: script.to,
            ...Object.fromEntries(RUN_PROFILE.map((key) => [key, changed(key)])),
          })!,
        ),
      )
      await discover()
    }
    if ((args.action === 'resume' || args.action === 'run') && sub.script) {
      try {
        await access(runPath(sub), constants.X_OK)
      } catch {
        throw new Error(`Missing or non-executable ${runPath(sub)}; write it and chmod +x it first`)
      }
    }
    if (args.action === 'escalate') required(args.reason, 'reason')
    if (args.action === 'subscribe' || args.action === 'unsubscribe') {
      if (args.to === undefined && !caller) throw new Error('Subscriber conversation is missing')
      const unsubscribeStoredTarget = args.action === 'unsubscribe'
      if (unsubscribeStoredTarget && args.to !== undefined) {
        if (!/^#[1-9]\d*$/.test(args.to) && !STANDING.test(args.to))
          throw new Error('to must be #id or @name')
        prepared.subscriber = args.to.startsWith('#')
          ? parseConversationId(Number(args.to.slice(1)))
          : args.to
        return prepared
      }
      prepared.subscriber = await subscriber(args.to ?? caller)
    }
    return prepared
  }
  async function changeScript(
    tx: Tx,
    args: Args,
    prepared: Prepared,
    caller?: ConversationId,
  ): Promise<{ result: JsonValue; effect?: Effect }> {
    const state = await tx.doc(Automations)
    if (args.action === 'list')
      return {
        result: Object.values(state.automations).map((s) => ({
          ...s,
          alive: groupAlive(s.script?.pid),
        })),
      }
    if (args.action === 'create') {
      const name = required(args.name, 'name')
      const runProfile = {
        ...(args.prompt ? { prompt: args.prompt } : {}),
        ...(args.agent ? { agent: args.agent } : {}),
        ...(args.model ? { model: args.model } : {}),
        ...(args.thinking ? { thinking: args.thinking } : {}),
      }
      if (prepared.slug) {
        const sub = state.automations[prepared.slug]
        if (!sub)
          throw new Error(`Automation ${prepared.slug} was not discovered; check its manifest`)
        const m = prepared.manifest!
        const matchesThisCreatesManifest =
          sub.name === m.name &&
          sub.script!.ask === m.ask &&
          sub.script!.once === m.once &&
          sub.script!.to === m.to &&
          JSON.stringify(profileOf(sub)) === JSON.stringify(profileOf(m))
        if (
          !matchesThisCreatesManifest ||
          sub.script!.state !== 'stopped' ||
          sub.script!.startedAt ||
          sub.fires
        )
          throw new Error(`Automation ${prepared.slug} already exists; pass another slug`)
        const subscribers = [
          ...new Set([
            ...sub.subscribers,
            ...(prepared.subscribers ?? (args.prompt || !caller ? [] : [caller])),
          ]),
        ]
        Object.assign(sub, {
          enabled: true,
          updatedAt: Date.now(),
          subscribers,
          ...(args.key ? { key: args.key } : {}),
        })
        sub.script!.state = 'writing'
        await deliver(tx, sub, 'create', 'writing', sub.script!.ask)
        return { result: sub }
      }
      const id = `A${state.next++}`
      const subscribers = prepared.subscribers?.length
        ? prepared.subscribers
        : args.prompt
          ? []
          : [caller!]
      const conversationId = await agentConversation(tx, prepared, id, name)
      const now = Date.now()
      const sub: Automation = {
        id,
        ...(args.key ? { key: args.key } : {}),
        name,
        enabled: true,
        script: {
          ask: required(args.ask, 'ask'),
          once: args.once ?? true,
          conversationId,
          state: 'writing',
          ...(args.secrets ? { secrets: args.secrets } : {}),
        },
        subscribers,
        ...runProfile,
        createdAt: now,
        updatedAt: now,
        runs: [],
        fires: 0,
      }
      state.automations[id] = sub
      await deliver(tx, sub, 'create', 'writing', sub.script!.ask)
      return { result: sub }
    }
    const id = validId(args.id)
    const sub = state.automations[id]
    if (!sub) throw new Error(`Unknown automation: ${id}`)
    if (args.action === 'log') return { result: { text: await tail(id, args.lines) } }
    sub.updatedAt = Date.now()
    if (args.action === 'subscribe')
      sub.subscribers = [...new Set([...sub.subscribers, prepared.subscriber!])]
    else if (args.action === 'unsubscribe') {
      sub.subscribers = sub.subscribers.filter((s) => s !== prepared.subscriber)
      reachesSomeone(sub)
    } else if (args.action === 'resume' || args.action === 'run') {
      if (sub.script!.state === 'stopped' && caller === sub.script!.conversationId)
        throw new Error(`Automation ${id} is stopped; only its owner resumes it`)
      sub.enabled = true
      sub.script!.state = 'running'
      const crashSweepPid = () => sub.script!.pid
      delete sub.script!.error
      return {
        result: sub,
        effect: {
          id,
          action: 'resume',
          ...(crashSweepPid() ? { previousPid: crashSweepPid() } : {}),
        },
      }
    } else if (args.action === 'pause' || args.action === 'delete' || args.action === 'escalate') {
      const pid = sub.script!.pid
      const watcher = sub.script!.conversationId
      const stopsWatcher = args.action !== 'escalate' && caller !== watcher
      if (args.action === 'escalate')
        await scripts.escalate(tx, sub, required(args.reason, 'reason'))
      else {
        sub.enabled = false
        if (sub.script!.state !== 'done') sub.script!.state = 'stopped'
      }
      if (args.action === 'delete') {
        delete state.automations[id]
        if (stopsWatcher) await concludeWatcher(host, tx, watcher, caller ?? 'user')
      }
      return {
        result: args.action === 'delete' ? { id } : sub,
        effect: { id, action: 'pause', ...(pid ? { previousPid: pid } : {}) },
        ...(stopsWatcher ? { stop: watcher } : {}),
      }
    }
    return { result: sub }
  }

  async function validate(args: Args, caller?: ConversationId) {
    if (!host.extensions().some((e) => e.name === 'subagents' && e.enabled))
      throw new Error('automations needs the subagents extension enabled')
    if (!operations.includes(args.action as (typeof operations)[number]))
      throw new Error(`Unknown action: ${args.action}`)
    if (args.agent) {
      const found = (await agentDefinitions(host)).definitions.some((d) => d.name === args.agent)
      if (!found) throw new Error(`Unknown agent: ${args.agent}`)
    }
    if (args.model && !host.modelRuntime.getModel(args.model.provider, args.model.modelId))
      throw new Error('Unknown model')
    if (args.action === 'create') {
      required(args.name, 'name')
      if (
        [args.schedule, args.ask, args.event, args.condition].filter((value) => value !== undefined)
          .length !== 1
      )
        throw new Error('Exactly one of schedule, ask, event or condition is required')
      if (args.scope !== undefined && args.scope !== 'user' && args.scope !== 'project')
        throw new Error('scope must be user or project')
      if (args.scope === 'project' && args.ask === undefined)
        throw new Error('Project scope is only supported for script triggers')
      if (args.slug !== undefined && args.scope !== 'project')
        throw new Error('slug is only for project automations')
      if (args.schedule !== undefined) parseSchedule(args.schedule)
      if (args.ask !== undefined) required(args.ask, 'ask')
      if (!args.prompt && !args.subscribers?.length && !caller && args.scope !== 'project')
        throw new Error('At least one of prompt or subscribers is required')
      if (args.key !== undefined && (typeof args.key !== 'string' || !args.key.trim()))
        throw new Error('key must be a non-empty string')
    }
    if (args.event !== undefined) {
      const event = trigger.list().find(({ name }) => name === args.event!.name)
      if (!event) throw new Error(`Unknown event: ${args.event.name}`)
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
      if (c.cooldownMs !== undefined && (!Number.isFinite(c.cooldownMs) || c.cooldownMs < 0))
        throw new Error('cooldownMs must be non-negative')
      if (c.idleFor !== undefined && (!Number.isFinite(c.idleFor) || c.idleFor < 0))
        throw new Error('idleFor must be non-negative')
      const target = typeof c.of === 'string' ? await trigger.resolve(c.of) : undefined
      if (!target || !(await host.harness().conversation(target, BACKGROUND_CONTEXT)))
        throw new Error(`Unknown of: ${c.of}`)
    }
    if (args.subscribers !== undefined && !Array.isArray(args.subscribers))
      throw new Error('subscribers must be #id or @name')
    if (args.name !== undefined) required(args.name, 'name')
    const removesPromptRun = () => args.action !== 'create' && args.prompt === ''
    if (args.prompt !== undefined && !removesPromptRun()) required(args.prompt, 'prompt')
    if (args.once !== undefined && typeof args.once !== 'boolean')
      throw new Error('once must be boolean')
    if (
      args.secrets !== undefined &&
      (!Array.isArray(args.secrets) || args.secrets.some((s) => typeof s !== 'string'))
    )
      throw new Error('secrets must be names')
    args.secrets?.forEach(validateName)
    if (args.action === 'update') {
      const a = await scripts.status(required(args.id, 'id'))
      const nonScriptTriggers = [args.schedule, args.event, args.condition].filter(
        (v) => v !== undefined,
      )
      if (
        (args.ask !== undefined && !a.script) ||
        (nonScriptTriggers.length > 0 && !!a.script) ||
        nonScriptTriggers.length > 1
      )
        throw new Error('Cannot change trigger kind')
      if (args.ask !== undefined) required(args.ask, 'ask')
    }
  }
  async function prepare(args: Args, caller?: ConversationId): Promise<Prepared> {
    const existingKeyedCreate =
      args.action === 'create' &&
      typeof args.key === 'string' &&
      Object.values(
        (await host.harness().snapshot(Automations, BACKGROUND_CONTEXT))?.automations ?? {},
      ).some((a) => a.key === args.key)
    if (existingKeyedCreate) return { keyed: true }
    await validate(args, caller)
    if (args.action === 'create') {
      const subscribers = args.subscribers?.length ? await resolveAll(args.subscribers) : undefined
      const prepared: Prepared = {
        ...(args.ask !== undefined ? await prepareScript(args, caller) : {}),
        ...(subscribers ? { subscribers } : {}),
      }
      if (args.condition) prepared.target = await trigger.resolve(args.condition.of)
      return prepared
    }
    if (args.action === 'list') {
      await scripts.discover()
      return {}
    }
    if (args.action === 'events') return {}
    const subscribers =
      args.action === 'update' && args.subscribers ? await resolveAll(args.subscribers) : undefined
    const prepared: Prepared = await prepareScript(args, caller)
    if (subscribers) prepared.subscribers = subscribers
    const condition =
      args.condition ??
      (args.action === 'resume'
        ? (await scripts.status(required(args.id, 'id'))).condition
        : undefined)
    if (condition) prepared.target = await trigger.resolve(condition.of)
    return prepared
  }
  async function change(
    tx: Tx,
    args: Args,
    prepared: Awaited<ReturnType<typeof prepare>>,
    caller?: ConversationId,
  ): Promise<Change> {
    if (args.action === 'events') return { result: json(trigger.list()) }
    const state = await tx.doc(Automations)
    if (args.action === 'list') return changeScript(tx, args, prepared, caller)
    if (args.action === 'create' && args.key !== undefined) {
      const alreadyCreatedForKey = Object.values(state.automations).find((a) => a.key === args.key)
      if (alreadyCreatedForKey) return { result: json(alreadyCreatedForKey) }
      if (prepared.keyed)
        throw new Error(`The automation for key ${args.key} was deleted meanwhile; create it again`)
    }
    if (args.action === 'create' && args.ask !== undefined)
      return changeScript(tx, args, prepared, caller)
    const id = args.action === 'create' ? `A${state.next++}` : required(args.id, 'id')
    if (args.action === 'create') {
      const now = Date.now()
      const subscribers = prepared.subscribers?.length
        ? prepared.subscribers
        : args.prompt
          ? []
          : [caller!]
      state.automations[id] = {
        id,
        name: required(args.name, 'name'),
        ...(args.schedule !== undefined ? { schedule: parseSchedule(args.schedule) } : {}),
        enabled: true,
        createdAt: now,
        updatedAt: now,
        runs: [],
        fires: 0,
        ...(args.key ? { key: args.key } : {}),
        subscribers,
      }
    }
    const a = state.automations[id]
    if (!a) throw new Error(`Unknown automation: ${id}`)
    if (args.action === 'runs') return { result: a.runs }
    if (args.action === 'run' && !a.script)
      return { result: await schedule.fire(tx, a, Date.now()) }
    if (args.action === 'abort') {
      const run = a.runs.find((r) => r.id === args.runId)
      if (!run || run.status !== 'running') throw new Error('runId must identify a running run')
      return { result: { id: run.id }, abort: parseTaskId(Number(run.id)) }
    }
    if (
      ['subscribe', 'unsubscribe'].includes(args.action) ||
      (a.script && args.action !== 'update')
    )
      return changeScript(tx, args, prepared, caller)
    if (args.action === 'escalate') throw new Error('escalate requires a script trigger')
    if (args.action === 'log') throw new Error('log requires a script trigger')
    if (
      args.action === 'resume' &&
      a.schedule?.kind === 'at' &&
      Date.parse(a.schedule.time) <= Date.now()
    )
      throw new Error('This one-shot time has passed; update the time first')
    const abort = a.scheduler
    const oldSchedule = a.schedule && { ...a.schedule }
    const preDiscoveryAsk = prepared.previousAsk ?? a.script?.ask
    const preDiscoveryOnce = prepared.previousOnce ?? a.script?.once
    delete a.scheduler
    if (args.action !== 'update') delete a.nextAt
    if (args.action === 'delete') {
      delete state.automations[id]
      return { result: { id }, ...(abort ? { abort } : {}) }
    }
    let effect: Effect | undefined
    if (args.action === 'create' || args.action === 'update') {
      if (args.name !== undefined) a.name = required(args.name, 'name')
      if (args.prompt !== undefined) {
        if (args.prompt) a.prompt = required(args.prompt, 'prompt')
        else delete a.prompt
      }
      if (args.action === 'update' && prepared.subscribers) a.subscribers = prepared.subscribers
      reachesSomeone(a)
      if (args.schedule !== undefined) {
        delete a.event
        delete a.condition
        a.schedule = parseSchedule(args.schedule)
      }
      if (args.event !== undefined) {
        delete a.schedule
        delete a.condition
        a.event = {
          ...args.event,
          sinceEvent: a.event?.sinceEvent ?? (await eventActivationCursor(tx)),
        }
      }
      if (args.condition !== undefined) {
        delete a.schedule
        delete a.event
        const previousTarget = a.condition?.of
        const { metric, of, above, cooldownMs, idleFor } = args.condition
        a.condition = {
          ...a.condition,
          metric,
          of,
          above,
          ...(idleFor === undefined ? {} : { idleFor }),
          cooldownMs: cooldownMs ?? a.condition?.cooldownMs ?? 3600000,
          armed: a.condition?.armed ?? true,
        }
        const retargeted = previousTarget !== undefined && previousTarget !== a.condition.of
        if (!a.condition.idleFor || retargeted) {
          delete a.condition.waker
        }
        if (!a.condition.idleFor) {
          delete a.condition.idleFor
          delete a.condition.inputAt
        } else if (retargeted) a.condition.inputAt = Date.now()
      }
      if (a.script) {
        if (args.ask !== undefined) a.script.ask = required(args.ask, 'ask')
        if (args.once !== undefined) a.script.once = args.once
        if (args.secrets !== undefined) a.script.secrets = args.secrets
      }
      if (args.agent !== undefined) {
        if (args.agent) a.agent = args.agent
        else delete a.agent
      }
      if (args.model !== undefined) a.model = args.model
      if (args.thinking !== undefined) a.thinking = args.thinking
      if (a.script && (a.script.ask !== preDiscoveryAsk || a.script.once !== preDiscoveryOnce)) {
        const { pid } = a.script
        a.enabled = true
        a.script.state = 'writing'
        for (const key of [
          'error',
          'failures',
          'pid',
          'startedAt',
          'exitedAt',
          'exitCode',
          'lastOutputAt',
        ] as const)
          delete a.script[key]
        effect = { id, action: 'pause', ...(pid ? { previousPid: pid } : {}) }
      }
    } else if (args.action === 'pause') {
      a.enabled = false
    } else if (args.action === 'resume') a.enabled = true
    else throw new Error(`Unknown action: ${args.action}`)
    if (args.action === 'resume' && a.event) a.event.sinceEvent = await eventActivationCursor(tx)
    if (args.action === 'create' || args.action === 'resume')
      await trigger.evaluate(tx, a, prepared.target)
    else if (args.action === 'update') await trigger.schedule(tx, a)
    a.updatedAt = Date.now()
    if (effect)
      await deliver(tx, a, `update:${a.updatedAt}`, 'writing', a.script!.ask, {
        ...(effect.previousPid ? { previousPid: effect.previousPid } : {}),
        stopWatcher: caller !== a.script!.conversationId,
      })
    if (!isDeepStrictEqual(a.schedule, oldSchedule)) delete a.nextAt
    if (a.enabled && a.schedule) {
      a.nextAt ??= nextAt(a.schedule, Date.now(), a.lastFireAt ?? Date.now())
      a.scheduler = await tx.createTask(
        schedule.Scheduler,
        { id },
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
    }
    return { result: json(a), ...(abort ? { abort } : {}), ...(effect ? { effect } : {}) }
  }
  async function apply(receipt: Partial<Change>) {
    if (receipt.abort) await host.harness().abortTask(receipt.abort, BACKGROUND_CONTEXT)
    if (receipt.stop)
      await (
        await host.harness().conversation(receipt.stop, BACKGROUND_CONTEXT)
      )?.abort(BACKGROUND_CONTEXT, { background: true })
    await scripts.apply(receipt.effect)
  }
  async function operate(args: Args, caller?: ConversationId): Promise<JsonValue> {
    const prepared = await prepare(args, caller)
    const receipt = await host
      .harness()
      .commit(async (tx) => json(await change(tx, args, prepared, caller)), BACKGROUND_CONTEXT)
    await apply(receipt)
    if (receipt.effect?.action === 'resume')
      return json(await scripts.status(required(args.id, 'id')))
    return receipt.result
  }
  async function eventActivationCursor(tx: Tx) {
    const feed = host.doc(EVENT_FEED)
    if (!feed) throw new Error('The event feed is not available')
    return (
      ((await tx.doc(feed, ROOT_CONVERSATION_ID)) as { events: EventRecord[] }).events.at(-1)?.id ??
      0
    )
  }
  return { ...schedule, ...scripts, prepare, change, apply, operate, trigger }
}
function input(args: unknown, action: string): Args {
  return { ...(args as Omit<Args, 'action'>), action }
}
export const actions = {
  events: implementAction(EventsAction, (_args, { host }) => backends.get(host)!.trigger.list()),
  list: implementAction(
    ListAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'list'))) as AutomationListItem[],
  ),
  create: implementAction(
    CreateAction,
    async (args, { host, conversationId }) =>
      (await backends.get(host)!.operate(input(args, 'create'), conversationId)) as Automation,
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
      (await backends.get(host)!.operate(input(args, 'run'))) as Run | Automation | { id: string },
  ),
  delete: implementAction(
    DeleteAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'delete'))) as { id: string },
  ),
  subscribe: implementAction(
    SubscribeAction,
    async (args, { host, conversationId }) =>
      (await backends.get(host)!.operate(input(args, 'subscribe'), conversationId)) as Automation,
  ),
  unsubscribe: implementAction(
    UnsubscribeAction,
    async (args, { host, conversationId }) =>
      (await backends.get(host)!.operate(input(args, 'unsubscribe'), conversationId)) as Automation,
  ),
  log: implementAction(
    LogAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'log'))) as { text: string },
  ),
  escalate: implementAction(
    EscalateAction,
    async (args, { host }) =>
      (await backends.get(host)!.operate(input(args, 'escalate'))) as Automation,
  ),
  runs: (args: JsonValue, { host }: ActionContext) =>
    backends.get(host)!.operate(input(args, 'runs')),
  abort: (args: JsonValue, { host }: ActionContext) =>
    backends.get(host)!.operate(input(args, 'abort')),
  script: implementAction(ScriptAction, async (args, { host }) => {
    const api = backends.get(host)!
    const a = await api.status(required(input(args, 'script').id, 'id'))
    if (!a.script) throw new Error('script requires a script trigger')
    const path = api.runPath(a)
    try {
      const text = await readFile(path, 'utf8')
      return { path, text: text.length > 65536 ? `${text.slice(0, 65536)}\n…` : text }
    } catch (error) {
      if (isMissing(error)) return { path, text: '' }
      throw error
    }
  }),
  describe: implementAction(DescribeAction, (args) => {
    const schedule = parseSchedule(input(args, 'describe').schedule ?? '')
    let time = Date.now()
    const next: number[] = []
    for (let i = 0; i < (schedule.kind === 'at' ? 1 : 3); i++) {
      time = nextAt(schedule, time)
      next.push(time)
    }
    return { schedule, description: describeSchedule(schedule), next }
  }),
}
export const pollActions = ['list', 'log', 'script']
export default function automations(host: ExtensionHost) {
  host.need(SubagentsApi)
  host.need(MessagesApi)
  host.need(WorkspacesApi)
  host.want(Branches)
  host.want(Hold)
  host.need(ConversationsApi)
  const api = backend(host)
  backends.set(host, api)
  host.implement(AutomationsApi, {
    create: async (args) => (await api.operate({ ...args, action: 'create' })) as Automation,
    delete: async (id) => void (await api.operate({ action: 'delete', id })),
    resume: async (id) => (await api.operate({ action: 'resume', id }), api.status(id)),
    pause: async (id) => (await api.operate({ action: 'pause', id }), api.status(id)),
    run: async (id) => (await api.operate({ action: 'run', id }), api.status(id)),
    status: api.status,
    read: async (tx, id) => {
      const a = (await tx.doc(Automations)).automations[id]
      return a && json(a)
    },
    readByKey: async (tx, key) => {
      const keyed = Object.values((await tx.doc(Automations)).automations).find(
        (a) => a.key === key,
      )
      return keyed && json(keyed)
    },
    trigger: api.trigger.register,
    matched: api.trigger.matched,
  })
  api.trigger.install()
  host.onOpen(async (opened) => {
    opened.defer(api.close)
    await api.open()
    opened.defer(api.trigger.close)
    await api.trigger.open()
    opened.defer(api.settleRunsWhenTheyAnswer())
  })
  host.react(
    'rewound',
    [Rewound],
    async (tx, { data }) => {
      ;(await tx.doc(AutomationsSeen, data.conversation)).forget = true
    },
    { from: 'now' },
  )
  return defineExtension({
    name: 'automations',
    tasks: [api.Scheduler, api.RunTask, api.Deliver, api.trigger.IdleWaker],
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.9.0 — patched transactional beforeInput hook.
        // The list reaches the model as a note before the input that starts a run, only when it changed since this
        // conversation last saw it, so the system prompt stays cached.
        beforeInput: async (_input, { tx, conversationId }) => {
          const seen = await tx.doc(AutomationsSeen, conversationId)
          const content = automationsNote(await tx.doc(Automations))
          // A compaction or reset moves the head: the list shown before it may no longer be in the context.
          const head = (await tx.latestHeadMarker(conversationId))?.id ?? 0
          const forgotten = seen.forget && (content !== '' || seen.listed)
          const unchanged = (seen.noted ?? '') === content && !forgotten
          if (unchanged && ((seen.head ?? 0) === head || !content)) {
            delete seen.forget
            return undefined
          }
          seen.noted = content
          seen.head = head
          delete seen.forget
          if (content) seen.listed = true
          return {
            entries: [
              {
                kind: 'automations-list.note',
                model: [
                  {
                    role: 'user' as const,
                    content: content || '<automations>\nnone\n</automations>',
                    timestamp: Date.now(),
                  },
                ],
              },
            ],
          }
        },
        onYield: async (answer, hookApi, ctx) => {
          const yieldLedger = await hookApi.snapshot(Automations, ctx)
          const watched = Object.values(yieldLedger?.automations ?? {}).some(
            (a) => a.script?.conversationId === hookApi.conversationId,
          )
          if (!watched) return undefined
          const text = answer.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
          await api.watcherYielded(hookApi.conversationId, text.join('\n'))
          return undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'automation',
        ...safeToRerun(
          'Receipts deduplicate ledger changes; process effects reuse their committed pid on replay.',
        ),
        executionMode: SUBSCRIBERS_IN_CALL_ORDER,
        description:
          'Automate background work: one trigger (schedule, ask, event or condition) and one or both actions (prompt, subscribers: #id|@name). create {name, trigger, prompt?, subscribers?, key?, …}; with neither action the caller subscribes. To be reminded or woken, subscribe (cheap); add a prompt only when fresh work must run (a whole agent turn every fire). More than 6 fires within an hour pause it (a fire counts when it starts a run or the automation has subscribers), so fire on a finish, stall or failure, not on every step. schedule: cron "0 9 * * 1-5" Europe/Vienna, at <ISO time>, in 30m, every 15m. ask: a watcher writes a supervised script that fires on stdout FIRE (tokens only for setup and repair); once defaults to true, so the first FIRE finishes it: pass once:false to keep watching. event {name,where?}: action events lists them. condition {metric:"context",of:"@name"|"#id",above}. list; these take {id}: update, pause, resume, run, runs, log, abort {runId}, escalate {reason}, subscribe/unsubscribe {to?}, delete. Details: extensions/automations/README.md in the Ultimate clone.',
        parameters: obj({
          action: strEnum(operations),
          id: opt(str()),
          name: opt(str()),
          schedule: opt(str()),
          ask: opt(str()),
          event: opt(
            obj({
              name: str(),
              where: opt(map(union([str(), num(), bool()]))),
            }),
          ),
          condition: opt(
            obj({
              metric: lit('context'),
              of: str(),
              above: int({ minimum: 1, maximum: 99 }),
              cooldownMs: opt(num({ minimum: 0 })),
              idleFor: opt(num({ minimum: 0 })),
            }),
          ),
          once: opt(bool()),
          secrets: opt(arr(str())),
          prompt: opt(str()),
          agent: opt(str()),
          model: opt(obj({ provider: str(), modelId: str() })),
          thinking: opt(strEnum(THINKING)),
          subscribers: opt(arr(union([int({ minimum: 1 }), str()]))),
          scope: opt(strEnum(['user', 'project'])),
          slug: opt(str()),
          key: opt(str()),
          runId: opt(str()),
          to: opt(str()),
          lines: opt(int({ minimum: 1, maximum: 2000 })),
          reason: opt(str()),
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
              saved[tool.callId] ??= json(await api.change(tx, args, prepared, caller))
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
  if (value && typeof value === 'object' && typeof value.text === 'string') return value.text
  return JSON.stringify(value)
}
