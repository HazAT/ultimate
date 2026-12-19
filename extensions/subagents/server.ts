import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import { imagesOf } from '../../lib/entries.shared.ts'
import { imagesParameter, resolveImages } from '../../lib/images.ts'
import type {
  Agent,
  ConversationId,
  ConversationRecord,
  Cursor,
  Tx,
  EntryId,
  EntryRecord,
  TaskId,
  ToolExecutionApi,
  ToolTaskInput,
  SubmissionId,
  TaskRuntime,
} from '@earendil-works/pi-durable'
import { settledSubmission, submitAndSleep } from '../../lib/settled.ts'
import { existsSync } from 'node:fs'
import { isolatable } from '../../lib/git.ts'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT, withCancel } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { arr, bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import type { AssistantMessage, ModelThinkingLevel } from '@earendil-works/pi-ai'
import {
  AgentDoc,
  AssistantEntry,
  configure,
  defineExtension,
  defineTask,
  defineTool,
  LiveDoc,
  InboxDoc,
  GenerationTask,
  ToolTask,
  hook,
  ROOT_CONVERSATION_ID,
  section,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { Source } from '../../lib/project-paths.ts'
import {
  agentRoots,
  definitionAgent,
  definitionFallback,
  deleteDefinition,
  agentDefinitions,
  hasLogin,
  hostDefault,
  previewModel,
  saveDefinition,
  saveOverlay,
  sharesUserAgents,
} from '../../lib/agents.ts'
import type { AgentDefinition, AgentDiscovery, DefinitionFields } from '../../lib/agents.ts'
import { createChild, reconfigure, started } from './children.ts'
import { implementAction } from '../../lib/actions.ts'
import { exec } from '../../lib/exec.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import { shortTitle } from '../../lib/title.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import type { DeliveredMessage } from '../entries/api.ts'
import { ConversationsApi, Marks, Thread } from '../conversations/api.ts'
import type { AgentMarkStyle } from '../conversations/refs.ts'
import type { SubagentCallDetails, SubagentWaitDetails } from './types.ts'
import { Pin } from '../models/api.ts'
import {
  ChildFailures,
  Profile,
  Runs,
  Standing,
  SubagentSettled,
  Subagents,
  SubagentsApi,
} from './api.ts'
import type { ChildFailuresService, SubagentsService } from './api.ts'
import { definitionRuns, refName, refOf } from '../../lib/families.shared.ts'
import { readFamilies } from '../../lib/families-settings.ts'
import {
  DefinitionAction,
  DefinitionsAction,
  DeleteDefinitionAction,
  SaveDefinitionAction,
  StandingAction,
} from './refs.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { configPathRefusal, isConfigPath } from './config-paths.ts'

export const docs = [Subagents, Standing, Profile, Runs]

const ADHOC = `You were made for one task: do what your brief asks, and only that. Read the code and the repository instructions it touches first. Never delegate or push. Report problems instead of working around them. Answer with conclusions and their evidence (\`path:line\`, commands with their output), not dumps; say what you could not confirm.`
const WRITE_TOOLS = ['edit', 'write']
const preserveUneditedAppearance = (existing: AgentDefinition | undefined) => ({
  ...(existing?.title ? { title: existing.title } : {}),
  ...(existing?.icon ? { icon: existing.icon } : {}),
  ...(existing?.tint ? { tint: existing.tint } : {}),
})

const setMark = (
  marks: Record<string, AgentMarkStyle>,
  { name, title, icon, tint }: AgentDefinition,
) => {
  if (title || icon || tint)
    marks[name] = {
      ...(title ? { title } : {}),
      ...(icon ? { icon } : {}),
      ...(tint ? { tint } : {}),
    }
  else delete marks[name]
}

export const runsLabel = (runs: AgentDefinition['runs']) =>
  [
    runs?.family && (runs.model ? `${runs.family}:` : runs.family),
    runs?.model && `${runs.model.provider}/${runs.model.modelId}`,
    runs?.thinking && `· ${runs.thinking}`,
  ]
    .filter(Boolean)
    .join(' ')
const Anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'ultimate.subagent-anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, context) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        context,
      ),
  },
  abort: (_task, runtime, context) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), context),
})
const textOf = (message: AssistantMessage | undefined) =>
  (message?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
const hasCompletedTextAnswer = (message: AssistantMessage | undefined) =>
  message !== undefined &&
  message.stopReason !== 'aborted' &&
  message.stopReason !== 'error' &&
  message.stopReason !== 'toolUse' &&
  textOf(message).trim() !== ''
const unanswered = (message: AssistantMessage | undefined) =>
  `ended its turn without an answer${message?.stopReason === 'aborted' || message?.stopReason === 'error' ? ` (${message.stopReason})` : ''}`
const answerText = (message: AssistantMessage | undefined) =>
  `Returned model: ${message?.provider && message?.model ? `${message.provider}/${message.model}` : 'unknown'}\n${textOf(message)}`
const answerOf = (id: ConversationId, message: AssistantMessage | undefined) =>
  hasCompletedTextAnswer(message)
    ? { text: answerText(message), outcome: 'answered' as const }
    : {
        text: `Subagent ${id} ${unanswered(message)}. Message it to continue.`,
        outcome: 'unanswered' as const,
      }
type InstructionInput = {
  conversationId: ConversationId
  text: string
  steer: boolean
  sourceEntry?: EntryId
  images?: EntryId
}
type InstructionCheckpoint = { phase: 'deliver' } | { phase: 'settled' }
function createInstruction(
  host: Pick<ExtensionHost, 'emit'>,
  failures: () => ChildFailuresService | undefined,
) {
  const settle = (
    runtime: TaskRuntime<InstructionInput, InstructionCheckpoint, null, object>,
    task: { id: TaskId; input: InstructionInput },
    context: Context,
    decide: (action: { status?: string; answer?: EntryId }) => SubmissionId | 'error' | void,
    error?: string,
  ) =>
    runtime.commit(async (tx) => {
      const state = await tx.doc(Subagents, runtime.conversationId)
      const action = Object.values(state.actions).find(
        (candidate) => candidate.reporter === task.id,
      )!
      const settled = decide(action)
      if (settled !== undefined)
        await host.emit(tx, SubagentSettled, {
          parent: runtime.conversationId,
          child: task.input.conversationId,
          ...(settled === 'error' ? { error: error! } : { submission: settled }),
        })
      return { status: 'terminal', outcome: { status: 'completed', result: null } }
    }, context)
  return defineTask<InstructionInput, InstructionCheckpoint, null>({
    name: 'ultimate.subagent-reporter',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: async (task, runtime, context) => {
        try {
          const child = (await runtime.conversation(task.input.conversationId, context))!
          const body = task.input.text
          const images =
            task.input.images === undefined
              ? []
              : imagesOf(await runtime.entry(task.input.images, context))
          await submitAndSleep(
            runtime,
            child,
            {
              type: 'input',
              content: images.length ? [{ type: 'text' as const, text: body }, ...images] : body,
              entry: {
                kind: 'subagents.instruction',
                data: {
                  sender: runtime.conversationId,
                  kind: 'instruction',
                  agent: (await runtime.snapshot(Subagents, runtime.conversationId, context))!
                    .agents[String(child.id)].agent,
                  body,
                  ...(task.input.sourceEntry ? { entry: task.input.sourceEntry } : {}),
                  ...(images.length ? { images: images.length } : {}),
                },
              },
              whenBusy: task.input.steer ? 'steer' : 'followUp',
              requestId: `subagent:${task.id}`,
            },
            { phase: 'settled' },
            context,
          )
        } catch (error) {
          if (runtime.signal.aborted) throw error
          const text = error instanceof Error ? error.message : String(error)
          await settle(
            runtime,
            task,
            context,
            (action) => {
              action.status = 'failed'
              return 'error'
            },
            text,
          )
        }
      },
      settled: async (task, runtime, context) => {
        const settled = await settledSubmission(runtime, context)
        await settle(runtime, task, context, (action) => {
          action.status = settled.status
          if (settled.status === 'done' && settled.type === 'input') {
            action.answer = settled.answer
            return settled.id
          }
          if (settled.status !== 'unanswered') return undefined
          if (failures()?.holds(settled.reason)) {
            action.status = 'failed'
            return undefined
          }
          if (settled.reason === 'aborted') action.status = 'interrupted'
          return settled.id
        })
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        const state = await tx.doc(Subagents, runtime.conversationId)
        const action = Object.values(state.actions).find(
          (candidate) => candidate.reporter === task.id,
        )!
        action.status ??= 'unanswered'
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, context),
  })
}

async function stateNote(tx: Tx, conversationId: ConversationId, now: number) {
  const state = await tx.doc(Subagents, conversationId)
  const pending = new Set<ConversationId>()
  for (const action of Object.values(state.actions))
    if (
      action.status === undefined &&
      (await tx.task(action.reporter))?.state.status !== 'terminal'
    )
      pending.add(action.conversationId)
  const running: string[] = []
  const queued: string[] = []
  for (const agent of Object.values(state.agents)) {
    const label = `${agent.conversationId} (${agent.agent})`
    if ((await tx.doc(LiveDoc, agent.conversationId)).run !== undefined) running.push(label)
    else if (pending.has(agent.conversationId)) queued.push(label)
  }
  if (!running.length && !queued.length) return undefined
  const content = [
    'As this run starts:',
    ...(running.length ? [`still running subagents: ${running.join(', ')}.`] : []),
    ...(queued.length ? [`Pending subagent inputs: ${queued.join(', ')}.`] : []),
    'Use message, stop, or wait with these IDs; parent stop does not stop them.',
  ].join(' ')
  return {
    entries: [
      { kind: 'subagents.note', model: [{ role: 'user' as const, content, timestamp: now }] },
    ],
  }
}

const YIELDED =
  'A yielded wait is not its answer: message, stop or wait with its id. Queued inputs arrive at the normal boundary; do not act on them early.'

const details = (
  conversationId: ConversationId,
  background: boolean,
  delivery?: Omit<SubagentCallDetails, 'conversationId' | 'background'>,
): SubagentCallDetails => ({
  conversationId,
  ...(background ? { background: true as const } : {}),
  ...delivery,
})
const reply = (text: string, info?: SubagentCallDetails | SubagentWaitDetails) => ({
  output: [{ type: 'text' as const, text }],
  ...(info === undefined ? {} : { details: info }),
})

type ChildWait = { id: ConversationId; instructions: TaskId[] }

async function childSettled(tx: Tx, { id, instructions }: ChildWait, idle: boolean) {
  if (idle && (await tx.doc(LiveDoc, id)).run !== undefined) return false
  for (const instruction of instructions)
    if ((await tx.task(instruction))?.state.status !== 'terminal') return false
  return true
}

async function waitForChildrenLocally(
  api: ToolExecutionApi,
  waits: ChildWait[],
  idle: boolean,
  context: Context,
) {
  await api.commit(async (tx) => {
    await tx.doc(InboxDoc, api.conversationId)
  }, context)
  const local = withCancel(context)
  const inbox = (await api.watchDoc(InboxDoc, api.conversationId, local.context))!
  const awaited = new Set<DeliveredMessage['from'] | undefined>(waits.map(({ id }) => id))
  let wake!: () => void
  const steering = new Promise<void>((resolve) => {
    wake = resolve
  })
  const inspect = (value: typeof inbox.value) => {
    if (
      value?.items.some(
        (item) =>
          item.mode === 'steer' && !awaited.has((item.entry?.data as DeliveredMessage)?.from),
      )
    )
      wake()
  }
  inbox.start(async (call) => {
    if (call.kind === 'value') inspect(call.value)
  })
  inspect(inbox.value)
  const children = await Promise.all(
    waits.map(async (wait) => ({ ...wait, child: (await api.conversation(wait.id, context))! })),
  )
  const instructionsSettled = () =>
    api.commit(async (tx) => {
      for (const wait of waits) if (!(await childSettled(tx, wait, idle))) return false
      return true
    }, context)
  const completion = () =>
    Promise.all(
      children.map(async ({ child, instructions }) => {
        for (const instruction of instructions) await api.waitForTask(instruction, local.context)
        if (idle) await child.waitForIdle(local.context)
      }),
    )
  try {
    return await Promise.race([
      completion().then(() => true),
      steering.then(async () => {
        if (await instructionsSettled()) {
          await completion()
          return true
        }
        return false
      }),
    ])
  } finally {
    local.cancel()
    await inbox.stop()
  }
}

async function takeOver(tx: Tx, parent: ConversationId, child: ConversationId, seen: EntryId) {
  const agent = (await tx.doc(Subagents, parent)).agents[String(child)]
  agent.seen = Math.max(agent.seen ?? 0, seen) as EntryId
  const inbox = await tx.doc(InboxDoc, parent)
  const taken = inbox.items.filter((item) => {
    const data =
      item.mode === 'write' ? undefined : (item.entry?.data as DeliveredMessage | undefined)
    return data?.from === child && data.routed !== undefined && data.routed <= agent.seen!
  })
  if (!taken.length) return
  inbox.items = inbox.items.filter((item) => !taken.includes(item))
  for (const item of taken)
    tx.settleSubmission(item.id, { status: 'unanswered', reason: 'subagent-taken-by-parent' })
}
async function latestAnswer(tx: Tx, id: ConversationId) {
  let cursor: Cursor | undefined
  let latest: EntryRecord | undefined
  do {
    const page = await tx.scanEntries({ conversationId: id }, 256, cursor)
    latest = page.items.find((entry) => AssistantEntry.is(entry))
    cursor = page.next
  } while (!latest && cursor !== undefined)
  return latest
}
async function latestEntry(tx: Tx, id: ConversationId) {
  return (await tx.scanEntries({ conversationId: id }, 1)).items[0]?.id
}

export const reloadOnSettings = true

function discoveryError(name: string, errors: AgentDiscovery['errors']) {
  return new Error(
    `Cannot configure @${name} while agent discovery has errors: ${errors.map((error) => `${error.path}: ${error.error}`).join('; ')}`,
  )
}

export const actions = {
  standing: implementAction(StandingAction, async (args, { host }) => {
    const { name } = (args ?? {}) as Record<string, JsonValue>
    if (typeof name !== 'string') throw new Error('name is required')
    return host.need(SubagentsApi).standing(name, BACKGROUND_CONTEXT)
  }),
  definitions: implementAction(DefinitionsAction, async (_args, { host }) => {
    const { definitions, errors, projectSetup } = await agentDefinitions(host)
    const main = await (await host
      .harness()
      .conversation(ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT))!.agent(BACKGROUND_CONTEXT)
    const userScope = join(host.userHome, '.ultimate/agents')
    const shared =
      projectSetup === 'trusted' && (await sharesUserAgents(host.projectRoot, host.userHome))
    return {
      definitions: definitions.map(({ instructions: _instructions, ...definition }) => definition),
      errors,
      main: {
        ...(main.model ? { model: main.model } : {}),
        ...(main.thinkingLevel ? { thinking: main.thinkingLevel } : {}),
        tools: [
          ...new Map([...main.tools, ...main.deferred].map((tool) => [tool.name, tool])).values(),
        ].map((tool) => ({ name: tool.name, description: tool.description })),
      },
      skills: host
        .skills(host.projectRoot)
        .map((skill) => ({ name: skill.name, description: skill.description })),
      scopes: {
        user: userScope,
        project: shared ? userScope : join(host.projectRoot, '.ultimate/agents'),
      },
      projectSetup,
    }
  }),
  definition: implementAction(DefinitionAction, async (args, { host }) => {
    const name = (args as { name?: JsonValue } | null)?.name
    if (typeof name !== 'string' || !name) throw new Error('name is required')
    const { definitions, errors } = await agentDefinitions(host)
    const definition = definitions.find((candidate) => candidate.name === name)
    const invalid = errors.findLast((candidate) => candidate.name === name)
    const shown = definition ?? invalid
    if (!shown) throw new Error(`Unknown agent: ${name}`)
    const files: Source[] = []
    for (const root of await agentRoots(host.ultimateRoot, host.projectRoot, host.userHome))
      if (existsSync(join(root.path, `${name}.md`))) files.push(root.source)
    return {
      ...(definition ? { definition } : {}),
      ...(invalid ? { invalid } : {}),
      source: shown.source,
      path: shown.path,
      raw: await readFile(shown.path, 'utf8'),
      files,
    }
  }),
  saveDefinition: implementAction(SaveDefinitionAction, async (args, { host }) => {
    const { name, scope, frontmatter, instructions, create, overlay } = (args ?? {}) as Record<
      string,
      JsonValue
    >
    if (typeof name !== 'string') throw new Error('name is required')
    if (scope !== 'user' && scope !== 'project') throw new Error('scope must be user or project')
    if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter))
      throw new Error('frontmatter must be an object')
    if (typeof instructions !== 'string') throw new Error('instructions must be a string')
    const {
      description,
      model,
      thinking,
      family,
      tools,
      denyTools,
      skills,
      isolate,
      resident,
      fast,
      summaries,
    } = frontmatter
    if (typeof description !== 'string') throw new Error('description is required')
    if (model !== undefined && typeof model !== 'string') throw new Error('model must be a string')
    if (thinking !== undefined && typeof thinking !== 'string')
      throw new Error('thinking must be a string')
    if (family !== undefined && typeof family !== 'string')
      throw new Error('family must be a string')
    if (
      tools !== undefined &&
      (!Array.isArray(tools) || !tools.every((tool) => typeof tool === 'string'))
    )
      throw new Error('tools must be a list of tool names')
    if (
      denyTools !== undefined &&
      (!Array.isArray(denyTools) || !denyTools.every((tool) => typeof tool === 'string'))
    )
      throw new Error('denyTools must be a list of tool names')
    if (
      skills !== undefined &&
      (!Array.isArray(skills) || !skills.every((skill) => typeof skill === 'string'))
    )
      throw new Error('skills must be a list of skill names')
    if (isolate !== undefined && isolate !== 'none' && isolate !== 'worktree')
      throw new Error('isolate must be none or worktree')
    if (resident !== undefined && typeof resident !== 'boolean')
      throw new Error('resident must be a boolean')
    if (fast !== undefined && typeof fast !== 'boolean') throw new Error('fast must be a boolean')
    if (summaries !== undefined && typeof summaries !== 'boolean')
      throw new Error('summaries must be a boolean')
    const { definitions } = await agentDefinitions(host)
    const existing = definitions.find((definition) => definition.name === name)
    if (create === true && existing) throw new Error(`A definition named ${name} exists already`)
    const fields: DefinitionFields = {
      description,
      ...(model ? { model } : {}),
      ...(thinking ? { thinking } : {}),
      ...(family ? { family } : {}),
      ...(tools ? { tools } : {}),
      ...(denyTools?.length ? { denyTools } : {}),
      ...(skills ? { skills } : {}),
      ...(isolate ? { isolate } : {}),
      ...(resident !== undefined ? { resident } : {}),
      ...(fast ? { fast } : {}),
      ...(!summaries ? { summaries } : {}),
      ...preserveUneditedAppearance(existing),
    }
    const needsDiffOverlay =
      existing?.overlays?.length || (overlay === true && existing && existing.source !== scope)
    if (needsDiffOverlay) {
      await saveOverlay(host, host.modelRuntime, scope, name, fields, instructions)
      const { definitions: saved } = await agentDefinitions(host)
      return saved.find((definition) => definition.name === name)!
    }
    return saveDefinition(host, host.modelRuntime, scope, name, fields, instructions)
  }),
  deleteDefinition: implementAction(DeleteDefinitionAction, async (args, { host }) => {
    const { name, scope } = (args ?? {}) as Record<string, JsonValue>
    if (typeof name !== 'string') throw new Error('name is required')
    if (scope !== 'user' && scope !== 'project') throw new Error('scope must be user or project')
    return deleteDefinition(host, scope, name)
  }),
}

export default function subagents(
  host: Pick<
    ExtensionHost,
    | 'ultimateRoot'
    | 'projectRoot'
    | 'userHome'
    | 'harness'
    | 'metadata'
    | 'modelRuntime'
    | 'settings'
    | 'home'
    | 'projectSettings'
    | 'need'
    | 'want'
    | 'implement'
    | 'resource'
    | 'extensions'
    | 'notice'
    | 'onOpen'
    | 'scanSubmissions'
    | 'emit'
  >,
) {
  const conversations = host.need(ConversationsApi)
  const workspaces = host.need(WorkspacesApi)
  host.want(ChildFailures)
  const failures = () => host.want(ChildFailures)
  const residentDefinitions = async () =>
    (await agentDefinitions(host)).definitions.filter((definition) => definition.resident === true)
  let reconciled: AgentDiscovery | undefined
  const pruneRetired = async (ctx: Context) => {
    if ((await agentDefinitions(host)) === reconciled) return
    reconciled = await host.harness().commit(async (tx) => {
      const discovered = await agentDefinitions(host)
      const { definitions, errors } = discovered
      const kept = new Set(
        definitions
          .filter((definition) => definition.resident === true)
          .map((definition) => definition.name),
      )
      const marks = await tx.doc(Marks, ROOT_CONVERSATION_ID)
      for (const name of Object.keys(marks)) delete marks[name]
      for (const definition of definitions)
        if (definition.resident === true) setMark(marks, definition)
      const index = await tx.doc(Standing, ROOT_CONVERSATION_ID)
      for (const name of Object.keys(index)) {
        const id = index[name]
        const exists = await tx.conversation(id)
        const keepStanding = kept.has(name) || errors.length > 0
        if (keepStanding) {
          if (exists) {
            await conversations.setAutomaticSummaries(tx, id, false)
            await conversations.setStanding(tx, id, true)
          }
          continue
        }
        delete index[name]
        if (exists) {
          delete (await tx.doc(host.metadata, id)).label
          await conversations.setStanding(tx, id, false)
        }
      }
      return discovered
    }, ctx)
  }
  host.implement(Pin, {
    async pin(tx, id) {
      const profile = await tx.doc(Profile, id)
      if (profile.adhoc) return undefined
      const name = profile.definition ?? (await tx.doc(host.metadata, id)).label
      if (!name) return undefined
      const { definitions } = await agentDefinitions(host)
      const definition = definitions.find((item) => item.name === name)
      return definition?.runs ? definition.runs.model : definition?.model
    },
  })
  const service: SubagentsService = {
    async createChild(tx, options) {
      const child = await createChild(host, tx, options)
      await started(host, tx, child, options.definition?.name ?? options.label, 'child')
      return child
    },
    async reconfigure(tx, id, { definition, parentAgent, modelRuntime }) {
      await reconfigure(tx, id, definition, parentAgent, modelRuntime)
    },
    async residents(_ctx) {
      return (await residentDefinitions()).map(({ name, description }) => ({ name, description }))
    },
    async standing(name, ctx) {
      const root = (await host.harness().conversation(ROOT_CONVERSATION_ID, ctx))!
      const main = await root.agent(ctx)
      const result = await host
        .harness()
        .commit(async (tx): Promise<{ id: ConversationId } | { missing: string[] }> => {
          const discovered = await agentDefinitions(host)
          const definitions = discovered.definitions.filter((item) => item.resident === true)
          const definition = definitions.find((item) => item.name === name)
          if (!definition) return { missing: definitions.map((item) => `@${item.name}`) }
          const index = await tx.doc(Standing, ROOT_CONVERSATION_ID)
          const stored = Object.hasOwn(index, name) ? index[name] : undefined
          let id = stored !== undefined && (await tx.conversation(stored)) ? stored : undefined
          const unreadFileMayHoldItsDenies = discovered.errors.length > 0
          if (unreadFileMayHoldItsDenies) {
            if (id !== undefined) return { id }
            throw discoveryError(name, discovered.errors)
          }
          let created: ConversationRecord | undefined
          if (id === undefined) {
            created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
            id = created.id
            index[name] = id
          }
          const base = { ...main, ...(await hostDefault(host)) }
          await reconfigure(tx, id, definition, base, host.modelRuntime)
          await configure(tx, id, { cwd: host.projectRoot })
          Object.assign(await tx.doc(host.metadata, id), { label: 'agent', title: `@${name}` })
          await conversations.setAutomaticSummaries(tx, id, false)
          await conversations.setStanding(tx, id, true)
          setMark(await tx.doc(Marks, ROOT_CONVERSATION_ID), definition)
          if (created) {
            await started(host, tx, created, name, 'standing')
          }
          return { id }
        }, ctx)
      await pruneRetired(ctx)
      if ('missing' in result) {
        throw new Error(
          `Unknown standing agent @${name}. Standing agents: ${result.missing.join(', ') || 'none'}`,
        )
      }
      return result.id
    },
  }
  host.implement(SubagentsApi, service)
  const refreshStanding = async (
    tx: Tx,
    id: ConversationId,
    agent: (id: ConversationId) => Promise<Agent>,
  ) => {
    const index = await tx.doc(Standing, ROOT_CONVERSATION_ID)
    const name = Object.keys(index).find((candidate) => index[candidate] === id)
    if (name === undefined) return
    const discovered = await agentDefinitions(host).catch(meansNone)
    const definition = discovered?.definitions.find(
      (item) => item.name === name && item.resident === true,
    )
    const unreadFileMayHoldItsDenies = !discovered || discovered.errors.length > 0
    if (!definition || unreadFileMayHoldItsDenies) return
    const { tools, modelTools, extensions } = definitionAgent(
      definition,
      await agent(ROOT_CONVERSATION_ID),
      host.modelRuntime,
    )
    await configure(tx, id, { tools, modelTools, extensions })
  }
  const spawnDefinition = async (
    args: {
      agent?: string
      label?: string
      family?: string
      model?: string
      thinking?: ModelThinkingLevel
      tools?: string[]
      instructions?: string
    },
    definitions: AgentDefinition[],
  ): Promise<AgentDefinition> => {
    const named =
      args.agent === undefined ? undefined : definitions.find((d) => d.name === args.agent)
    if (!named && (args.agent !== undefined || !args.label?.trim()))
      throw new Error(
        `Unknown agent: ${args.agent}. Pass agent: one of ${definitions.map((agent) => agent.name).join(', ')}; or, for an agent made on the fly, label with family or model, tools and instructions`,
      )
    if (named && (args.tools || args.instructions))
      throw new Error(
        `${args.agent} brings its own instructions and tools: keep agent: '${args.agent}', leave out instructions and tools, and put the brief in task`,
      )
    const families = await readFamilies(host.userHome, host.projectRoot)
    if (args.family !== undefined && !Object.hasOwn(families.families, args.family))
      throw new Error(
        `Unknown family: ${args.family}. Families: ${Object.keys(families.families).join(', ')}`,
      )
    const pinned = args.model === undefined ? undefined : refOf(args.model)
    if (args.model !== undefined && !pinned?.modelId)
      throw new Error(`model must be provider/modelId, not ${args.model}`)
    const base: AgentDefinition = named ?? {
      name: args.label!.trim(),
      description: 'Made on the fly by subagent start',
      path: '',
      instructions: [ADHOC, args.instructions?.trim()].filter(Boolean).join('\n\n'),
      family: 'default',
      ...(args.tools ? { tools: args.tools } : {}),
      isolate: WRITE_TOOLS.some((tool) => !args.tools || args.tools.includes(tool))
        ? 'worktree'
        : 'none',
      summaries: false,
    }
    const explicitSelectionRequiresLogin =
      args.family !== undefined || pinned !== undefined || !named
    const definition = {
      ...base,
      ...(pinned ? { model: pinned } : args.family !== undefined ? { family: args.family } : {}),
      ...(args.thinking ? { thinking: args.thinking } : {}),
    }
    if (args.family !== undefined && !pinned) delete definition.model
    const runs = definitionRuns(definition, families)
    if (explicitSelectionRequiresLogin && runs.model && !previewModel()) {
      const available = host.modelRuntime.getAvailableSnapshot()
      if (!hasLogin(available, runs.model)) {
        const usable = Object.entries(families.families).flatMap(([name, spec]) => {
          const ref = refOf(spec.model)
          return !ref || hasLogin(available, ref)
            ? [`${name} (${spec.model ?? 'parent model'})`]
            : []
        })
        throw new Error(
          `No login for ${refName(runs.model)}${runs.via === 'family' ? ` (family ${runs.family})` : ''}. Usable families: ${usable.join(', ')}`,
        )
      }
    }
    return { ...definition, runs }
  }
  const Instruction = createInstruction(host, failures)
  host.onOpen(async () => {
    reconciled = undefined
    await pruneRetired(BACKGROUND_CONTEXT)
    for (const { name } of await residentDefinitions()) {
      const eagerResident = name !== 'ultimate'
      if (eagerResident)
        await service
          .standing(name, BACKGROUND_CONTEXT)
          .catch((error: unknown) => host.notice(`Standing agent @${name}: ${String(error)}`))
    }
  })
  return defineExtension({
    name: 'subagents',
    tasks: [Anchor, Instruction],
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        prepareInput: (_input, ctx) => pruneRetired(ctx),
        beforeInput: async (_input, { tx, conversationId, agent }) => {
          await refreshStanding(tx, conversationId, agent)
          return stateNote(tx, conversationId, Date.now())
        },
      }),
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (call.name === 'edit' || call.name === 'write') {
            const path = typeof call.arguments.path === 'string' ? call.arguments.path : ''
            const ultimate = (await api.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
            const actsAs =
              (await api.snapshot(Thread, api.conversationId, context))?.root ?? api.conversationId
            if (ultimate !== actsAs) return undefined
            const cwd = (await api.snapshot(AgentDoc, api.conversationId, context))?.cwd
            const roots = { project: host.projectRoot, userHome: host.userHome }
            return isConfigPath(path, { ...roots, cwd: cwd ?? host.projectRoot })
              ? undefined
              : { block: configPathRefusal(path, roots) }
          }
          if (call.name === 'workspace' && call.arguments.action === 'submit') {
            const running: ConversationId[] = []
            for (const agent of Object.values(
              (await api.snapshot(Subagents, api.conversationId, context))?.agents ?? {},
            ))
              if ((await api.snapshot(LiveDoc, agent.conversationId, context))?.run !== undefined)
                running.push(agent.conversationId)
            return running.length
              ? {
                  block: `Subagents #${running.join(', #')} still run. Wait for them or stop them before submitting.`,
                }
              : undefined
          }
          if (call.name !== 'subagent' || !call.parent) return undefined
          const { action, background } = call.arguments
          if (action === 'wait' || background === false)
            return {
              block:
                'A script starts and messages subagents in the background only: wait at top level',
            }
          if (action === 'start' || action === 'message')
            return { arguments: { ...call.arguments, background: true } }
          return undefined
        },
      }),
    ],
    sections: [
      section('subagents', async (input) => {
        const usesDefinitions = input.agent.tools.some((tool) =>
          ['subagent', 'branch', 'automation'].includes(tool.name),
        )
        if (!usesDefinitions) return undefined
        const discovered = await agentDefinitions(host)
        const available = host.modelRuntime.getAvailableSnapshot()
        const definitions = discovered.definitions
          .map((agent) => {
            const reason = definitionFallback(agent, available)
            const runs = reason ? `${reason} → parent model` : runsLabel(agent.runs)
            return `${agent.name}${runs ? ` (${runs})` : ''}: ${agent.description}`
          })
          .join('\n')
        return `Available definitions:\n${definitions}`
      }),
    ],
    tools: [
      defineTool({
        name: 'subagent',
        description:
          'Delegate to an agent. images on start or message forwards images to the child, which must run on a model that reads images. start returns its answer (foreground) or id (background; its answer joins your run after the tool round, or wakes you). message steers a busy child (steer: false queues it); wait returns the latest answer (ids: of several children, once all have answered); stop stops current work and lists files left uncommitted (children outlive their parent until stopped); list shows your children; land fast-forwards a finished worktree child; discard removes its worktree, keeping the branch. fork: true starts it with your history.',
        ...safeToRerun(
          'Call-id receipts deduplicate starts/messages; memoized targets and guards protect stop/workspace replays.',
        ),
        parameters: obj({
          action: strEnum(['start', 'message', 'wait', 'stop', 'list', 'land', 'discard']),
          agent: opt(
            str({
              description:
                'For start: an Available definitions name. Leave it out to make an agent on the fly from label, family or model, thinking, tools and instructions.',
            }),
          ),
          label: opt(
            str({
              description:
                'For start: what the child does, a few words ("dead-code scan"); the sidebar shows it. Required without agent.',
            }),
          ),
          family: opt(
            str({ description: 'For start: the model family to run on (fast, review…).' }),
          ),
          model: opt(str({ description: 'For start: provider/modelId, instead of a family.' })),
          thinking: opt(strEnum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])),
          tools: opt(
            arr(str(), {
              description:
                'Without agent: a subset of your tools (default: all but subagent). Leave out edit and write for a read-only agent; it runs in a worktree when it has either.',
            }),
          ),
          instructions: opt(
            str({
              description:
                'Without agent: its standing instructions, after a short neutral base; the task stays its first input.',
            }),
          ),
          task: opt(str()),
          background: opt(bool()),
          fork: opt(bool()),
          id: opt(int({ minimum: 1 })),
          ids: opt(
            arr(int({ minimum: 1 }), {
              minItems: 1,
              description:
                'For wait: several children. It returns once all of them have answered, with every answer; no separate report follows for the answers it returns.',
            }),
          ),
          text: opt(str()),
          steer: opt(bool()),
          isolate: opt(strEnum(['none', 'worktree'])),
          images: opt(imagesParameter),
        }),
        execute: async (args, api, context) => {
          const cached = await api.memo<ReturnType<typeof reply>>('result', context)
          if (cached) return cached
          const finish = (text: string, info?: SubagentCallDetails | SubagentWaitDetails) =>
            api.memo('result', reply(text, info), context)
          const index = (await api.snapshot(Subagents, api.conversationId, context)) ?? {
            agents: {},
            actions: {},
          }
          if (args.action === 'list') {
            const rows = await Promise.all(
              Object.values(index.agents).map(async (agent) => ({
                ...agent,
                workspace: await workspaces.get(agent.conversationId, context),
                busy:
                  (await api.snapshot(LiveDoc, agent.conversationId, context))?.run !== undefined,
              })),
            )
            return finish(JSON.stringify(rows))
          }
          const waitIds =
            args.action === 'wait' && args.ids
              ? [...new Set([...args.ids, ...(args.id ? [args.id] : [])])].map(parseConversationId)
              : undefined
          if (
            args.action !== 'start' &&
            (waitIds ?? [args.id]).some((id) => !id || !Object.hasOwn(index.agents, String(id)))
          )
            throw new Error(
              `id must identify a child of this conversation. Children: ${
                Object.keys(index.agents)
                  .map((id) => `#${id}`)
                  .join(', ') || '(none)'
              }. A branch is not a child: reach it with message.`,
            )
          if (args.action === 'land' || args.action === 'discard') {
            if (await api.memo<boolean>('workspace-operation', context))
              throw new Error('Workspace operation interrupted; call again')
            await api.memo('workspace-operation', true, context)
            const operation = args.action
            return finish(
              JSON.stringify(await workspaces[operation](parseConversationId(args.id!), context)),
            )
          }
          if (args.action === 'start' || args.action === 'message') {
            const parent = await api.agent(context)
            const existingAction = index.actions[api.callId]
            if (
              args.action === 'start' &&
              !existingAction &&
              args.agent === 'coordinator' &&
              (await api.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate !==
                ((await api.snapshot(Thread, api.conversationId, context))?.root ??
                  api.conversationId)
            )
              throw new Error(
                'A coordinator runs only as a branch, and only @ultimate starts branches: message @ultimate to ask for a branch with your brief, or start a worker, designer or scout here.',
              )
            const definitions =
              args.action === 'start' && !existingAction
                ? (await agentDefinitions(host)).definitions
                : undefined
            const definition = definitions && (await spawnDefinition(args, definitions))
            const text = args.action === 'start' ? args.task : args.text
            if (!text?.trim())
              throw new Error(
                `${args.action} requires ${args.action === 'start' ? 'task' : 'text'}`,
              )
            if (definition && !args.agent) {
              const parentTools = [...parent.tools, ...parent.deferred]
              const lacking =
                definition.tools?.filter(
                  (name) => !parentTools.some((tool) => tool.name === name),
                ) ?? []
              if (lacking.length)
                throw new Error(
                  `${definition.name} requested ${lacking.join(', ')}, which this agent lacks; an ad-hoc subagent gets only its parent's tools. Pass a subset of this agent's tools, omit tools to inherit them, or start a named definition.`,
                )
            }
            const hostAgent =
              definition && args.agent
                ? await (await host.harness().conversation(ROOT_CONVERSATION_ID, context))!.agent(
                    context,
                  )
                : undefined
            const label = definition && (args.agent ? (args.label ?? definition.name) : args.label!)
            const isolated =
              definition && (args.isolate ?? definition.isolate ?? 'none') === 'worktree'
            const checkout = isolated && (await isolatable(parent.cwd ?? host.projectRoot))
            if (checkout && 'reason' in checkout)
              throw new Error(`${checkout.reason}: pick a repo, or start with \`isolate: none\``)
            const warning =
              isolated &&
              (await workspaces.git(parent.cwd ?? host.projectRoot, 'status', '--porcelain'))
                ? '\nWarning: parent has uncommitted changes; they are not in the worktree.'
                : ''
            // Pi upstream: @earendil-works/pi-durable@1.10.0 src/harness/tool.ts — internal ToolTaskInput.assistant locates the calling assistant; a nested call (codemode) has it on its model-issued ancestor. Drop when ToolExecutionApi exposes the calling assistant entry ID.
            let input = (await api.getTask(api.taskId, context))?.input as ToolTaskInput | undefined
            while (input?.kind === 'nested')
              input = (await api.getTask(input.parent, context))?.input as ToolTaskInput | undefined
            const assistant = input?.assistant
            let historyBeforeAssistant: EntryId | undefined
            if (definition && args.fork) {
              const conversation = (await host.harness().conversation(api.conversationId, context))!
              const { entries } = await conversation.context(context)
              historyBeforeAssistant =
                entries[entries.findIndex((entry) => entry.id === assistant) - 1]?.id
              if (historyBeforeAssistant === undefined)
                throw new Error('No parent history before this call')
            }
            const action = await api.commit(async (tx) => {
              const state = await tx.doc(Subagents, api.conversationId)
              if (state.actions[api.callId]) return { ...state.actions[api.callId] }
              const images =
                args.images === undefined
                  ? undefined
                  : await resolveImages(
                      tx,
                      api.conversationId,
                      typeof args.images === 'number' ? parseEntryId(args.images) : args.images,
                    )
              let conversationId: ConversationId
              if (definition) {
                const owner = await tx.createTask(Anchor, null, {
                  ownership: { kind: 'conversation' },
                  background: true,
                })
                const child = await createChild(host, tx, {
                  owner: { kind: 'task', taskId: owner },
                  definition,
                  parentAgent: hostAgent
                    ? {
                        ...parent,
                        tools: hostAgent.tools,
                        deferred: hostAgent.deferred,
                        callable: hostAgent.callable,
                        extensions: hostAgent.extensions,
                      }
                    : parent,
                  modelRuntime: host.modelRuntime,
                  metadata: host.metadata,
                  label: label!,
                  title: shortTitle(text),
                  ...(args.agent ? {} : { adhoc: true as const }),
                  excludeTools: definition.tools?.includes('subagent') ? [] : ['subagent'],
                  excludeExtensions: definition.tools?.includes('subagent') ? [] : ['subagents'],
                  ...(historyBeforeAssistant === undefined
                    ? {}
                    : {
                        fork: {
                          conversationId: api.conversationId,
                          at: historyBeforeAssistant,
                        },
                      }),
                  cwd: parent.cwd ?? host.projectRoot,
                })
                conversationId = child.id
                await started(host, tx, child, label!, 'child')
                const runs = await tx.doc(Runs, ROOT_CONVERSATION_ID)
                const { model: ran, thinkingLevel } = await tx.doc(AgentDoc, child.id)
                runs[String(child.id)] = {
                  ...(ran ? { model: ran.modelId, provider: ran.provider } : {}),
                  ...(thinkingLevel ? { thinking: thinkingLevel } : {}),
                  ...(args.agent ? { agent: definition.name } : { adhoc: true as const }),
                }
                state.agents[String(child.id)] = {
                  conversationId,
                  agent: label!,
                  background: args.background === true,
                }
                if (isolated) {
                  const workspace = await workspaces.create(
                    tx,
                    child.id,
                    parent.cwd ?? host.projectRoot,
                  )
                  await configure(tx, child.id, {
                    instructions: `${definition.instructions}\nWork only in ${workspace.path} on ${workspace.branch}, cut from ${workspace.base}. Commit your work on this branch with clear messages. Never push and never touch other checkouts.`,
                  })
                }
              } else conversationId = parseConversationId(args.id!)
              if (images) {
                const { model: runs } = await tx.doc(AgentDoc, conversationId)
                if (
                  runs &&
                  !host.modelRuntime.getModel(runs.provider, runs.modelId)?.input.includes('image')
                )
                  throw new Error(
                    `images: ${runs.provider}/${runs.modelId} reads no images; start the subagent on a model that does (model or family)`,
                  )
              }
              const reporter = await tx.createTask(
                Instruction,
                {
                  conversationId,
                  text,
                  steer: args.steer !== false,
                  ...(assistant ? { sourceEntry: assistant } : {}),
                  ...(images ? { images: images.entry } : {}),
                },
                { ownership: { kind: 'conversation' }, background: true },
              )
              const createdAction = { conversationId, reporter }
              state.actions[api.callId] = createdAction
              return createdAction
            }, context)
            const isolate = await workspaces.get(action.conversationId, context)
            const reason =
              definition && definitionFallback(definition, host.modelRuntime.getAvailableSnapshot())
            const fallback =
              reason && parent.model
                ? `\n${definition.name}: ${reason}, running on ${refName(parent.model)}`
                : ''
            const startInfo =
              fallback +
              (isolate ? `\nIsolate: ${isolate.path}\nBranch: ${isolate.branch}${warning}` : '')
            const background =
              args.background === true ||
              (index.agents[String(action.conversationId)]?.background ?? false)
            await api.details(details(action.conversationId, background), context)
            if (background)
              return finish(
                `${args.action === 'message' ? 'Sent message to subagent' : 'Started subagent'} ${action.conversationId}. Its report wakes you when it answers.${startInfo}`,
                details(action.conversationId, background),
              )
            if (
              !(await waitForChildrenLocally(
                api,
                [{ id: action.conversationId, instructions: [action.reporter] }],
                false,
                context,
              ))
            )
              return finish(
                `Wait yielded for subagent ${action.conversationId}; work continues. ${YIELDED}${startInfo}`,
                details(action.conversationId, background, { yielded: true }),
              )
            const settled = (await api.snapshot(Subagents, api.conversationId, context))!.actions[
              api.callId
            ]
            const answer = await api.commit(async (tx) => {
              const seen = settled.answer ?? (await latestEntry(tx, action.conversationId))
              if (seen !== undefined)
                await takeOver(tx, api.conversationId, action.conversationId, seen)
              return settled.answer === undefined
                ? undefined
                : tx.entry(AssistantEntry, settled.answer)
            }, context)
            const result = answer
              ? answerOf(action.conversationId, answer.model?.[0] as AssistantMessage | undefined)
              : {
                  text: `Subagent ${action.conversationId}: ${settled.status}`,
                  outcome: 'unanswered' as const,
                }
            return finish(
              result.text + startInfo,
              details(action.conversationId, background, {
                ...(settled.answer === undefined ? {} : { answerId: settled.answer }),
                outcome: result.outcome,
              }),
            )
          }
          const instructionsOf = (id: ConversationId) =>
            Object.values(index.actions).flatMap((action) =>
              action.conversationId === id ? [action.reporter] : [],
            )
          if (waitIds) {
            const waits = waitIds.map((id) => ({ id, instructions: instructionsOf(id) }))
            await api.details({ conversationIds: waitIds }, context)
            for (;;) {
              const done = await waitForChildrenLocally(api, waits, true, context)
              const { working, finished } = await api.commit(async (tx) => {
                const busy: ConversationId[] = []
                for (const wait of waits)
                  if (!(await childSettled(tx, wait, true))) busy.push(wait.id)
                const taken: { id: ConversationId; answer?: EntryRecord }[] = []
                if (!done || !busy.length)
                  for (const id of waitIds.filter((waited) => !busy.includes(waited)))
                    taken.push({ id, answer: await latestAnswer(tx, id) })
                const answers: string[] = []
                for (const { id, answer } of taken) {
                  if (answer) await takeOver(tx, api.conversationId, id, answer.id)
                  const result = answerOf(id, answer?.model?.[0] as AssistantMessage | undefined)
                  answers.push(
                    result.outcome === 'answered'
                      ? `[subagent ${id} (${index.agents[String(id)].agent}) answered] ${result.text}`
                      : result.text,
                  )
                }
                return { working: busy, finished: answers }
              }, context)
              if (!working.length)
                return finish(finished.join('\n\n'), { conversationIds: waitIds })
              if (!done)
                return finish(
                  [
                    `Wait yielded for subagents ${working.join(', ')}; work continues. ${YIELDED}`,
                    ...(finished.length ? ['These finished; no report follows for them:'] : []),
                    ...finished,
                  ].join('\n\n'),
                  { conversationIds: waitIds, yielded: true },
                )
            }
          }
          const id = parseConversationId(args.id!)
          const info = details(id, index.agents[String(id)].background)
          await api.details(info, context)
          if (args.action === 'stop') {
            const live = await api.snapshot(LiveDoc, id, context)
            const state = await api.snapshot(Subagents, api.conversationId, context)
            const continuations = await api.commit(
              async (tx) => (await failures()?.continuations(tx, api.conversationId, id)) ?? [],
              context,
            )
            const seen = await api.commit((tx) => latestEntry(tx, id), context)
            const memoized = await api.memo(
              'stopTarget',
              {
                seen: seen ?? null,
                run: live?.run?.taskId ?? null,
                inputs: live?.run?.inputs ?? [],
                continuations,
                reporters: Object.values(state?.actions ?? {}).flatMap((action) =>
                  action.conversationId === id ? [action.reporter] : [],
                ),
              },
              context,
            )
            const capturedBeforeChildFailures = memoized as typeof memoized & {
              watchdogs?: typeof continuations
            }
            const capturedStopTarget = {
              ...memoized,
              continuations: memoized.continuations ?? capturedBeforeChildFailures.watchdogs ?? [],
            }
            if (capturedStopTarget.seen !== null)
              await api.commit(
                (tx) => takeOver(tx, api.conversationId, id, capturedStopTarget.seen),
                context,
              )
            for (const reporter of [
              ...capturedStopTarget.reporters,
              ...capturedStopTarget.continuations.map((task) => task.task),
            ]) {
              await host.harness().abortTask(reporter, context)
              await api.waitForTask(reporter, context)
            }
            const submissions = await api.commit(async (tx) => {
              return Promise.all(
                [
                  ...capturedStopTarget.reporters.map((reporter) => `subagent:${reporter}`),
                  ...capturedStopTarget.continuations.map((task) => task.request),
                ].map((request) => tx.submissionByRequest(id, request)),
              )
            }, context)
            for (const submission of submissions)
              if (submission?.status === 'queued')
                await host.harness().abortSubmission(submission.id, context, id)
            const inputs = new Set([
              ...capturedStopTarget.inputs,
              ...submissions.flatMap((submission) => (submission ? [submission.id] : [])),
            ])
            while (true) {
              const run = (await api.snapshot(LiveDoc, id, context))?.run
              const outsideStopTarget =
                !run ||
                (run.taskId !== capturedStopTarget.run &&
                  !run.inputs.some((input) => inputs.has(input)))
              if (outsideStopTarget) break
              await api.commit(async (tx) => {
                const latest = await latestEntry(tx, id)
                if (latest !== undefined) await takeOver(tx, api.conversationId, id, latest)
              }, context)
              await host.harness().abortTask(run.taskId, context)
              await api.waitForTask(run.taskId, context)
            }
            await api.commit(async (tx) => {
              const stopped = [...inputs, ...capturedStopTarget.inputs]
              let last: EntryId | undefined
              for (const input of stopped) {
                const settled = await tx.submission(input)
                const end = settled?.status === 'done' ? settled.answer : settled?.entry
                if (end !== undefined && (last === undefined || end > last)) last = end
              }
              if (last !== undefined) await takeOver(tx, api.conversationId, id, last)
            }, context)
            const workspace = await workspaces.get(id, context)
            const untrimmedNulSeparatedPaths = (...command: string[]) =>
              exec('git', [...command, '-z'], {
                cwd: workspace!.path,
                maxBuffer: 1024 * 1024,
              }).then(({ stdout }) => stdout.split('\0').filter(Boolean))
            const uncommitted =
              workspace?.state === 'ready'
                ? [
                    ...new Set([
                      ...(await untrimmedNulSeparatedPaths('diff', '--cached', '--name-only')),
                      ...(await untrimmedNulSeparatedPaths('diff', '--name-only')),
                      ...(await untrimmedNulSeparatedPaths(
                        'ls-files',
                        '--others',
                        '--exclude-standard',
                      )),
                    ]),
                  ]
                : []
            return finish(
              `Stopped ${id}.${uncommitted.length ? `\nLeft uncommitted in ${workspace!.path}: ${uncommitted.join(', ')}` : ''}`,
              info,
            )
          }
          if (
            !(await waitForChildrenLocally(
              api,
              [{ id, instructions: instructionsOf(id) }],
              true,
              context,
            ))
          )
            return finish(
              `Wait yielded for subagent ${id}; work continues. ${YIELDED}`,
              details(id, index.agents[String(id)].background, { yielded: true }),
            )
          const answer = await api.commit(async (tx) => {
            const latest = await latestAnswer(tx, id)
            if (latest) await takeOver(tx, api.conversationId, id, latest.id)
            return latest
          }, context)
          const result = answerOf(id, answer?.model?.[0] as AssistantMessage | undefined)
          return finish(
            result.text,
            details(id, index.agents[String(id)].background, {
              ...(answer === undefined ? {} : { answerId: answer.id }),
              outcome: result.outcome,
            }),
          )
        },
      }),
    ],
  })
}
