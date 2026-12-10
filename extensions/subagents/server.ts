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
  SubmissionRecord,
  TaskRuntime,
} from '@earendil-works/pi-durable'
import { settledSubmission, submitAndSleep } from '../../lib/settled.ts'
import { existsSync } from 'node:fs'
import { onCommit } from '../../lib/commits.ts'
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
  ToolResultEntry,
  defineDoc,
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
  deleteDefinition,
  agentDefinitions,
  hasLogin,
  hostDefault,
  previewModel,
  saveDefinition,
  saveOverlay,
} from '../../lib/agents.ts'
import type { AgentDefinition, AgentDiscovery, DefinitionFields } from '../../lib/agents.ts'
import { createChild, reconfigure, started } from './children.ts'
import { chapterHolding } from '../../lib/chapters.ts'
import { appendRecap, chapterRecap, chapterTitle, standingRecap } from './continue.ts'
import { implementAction } from '../../lib/actions.ts'
import { exec } from '../../lib/exec.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import { shortTitle } from '../../lib/title.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { MessageEntry } from '../entries/api.ts'
import { ConversationsApi, Marks } from '../conversations/api.ts'
import type { ConversationsService } from '../conversations/api.ts'
import type { AgentMarkStyle } from '../conversations/refs.ts'
import type { SubagentCallDetails } from './types.ts'
import { Pin } from '../models/api.ts'
import { ChildFailures, Profile, Runs, Standing, Subagents, SubagentsApi } from './api.ts'
import type { ChildFailuresService, SubagentsService } from './api.ts'
import { definitionRuns, refName, refOf } from '../../lib/families.shared.ts'
import { readFamilies } from '../../lib/families-settings.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import {
  ChapterOfAction,
  ContinueAction,
  DefinitionAction,
  DefinitionsAction,
  DeleteDefinitionAction,
  SaveDefinitionAction,
  StandingAction,
} from './refs.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import {
  configPathRefusal,
  isConfigPath,
  isInWriteRoot,
  writeRootsSetting,
} from './config-paths.ts'

const Continued = defineDoc<Record<string, ConversationId>>({
  kind: 'subagents.continued',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export const docs = [Subagents, Standing, Profile, Runs, Continued]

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
export const Recovered = defineDoc<{
  highWater?: number
  answersSince?: { input: number; open: number[] }
}>({
  kind: 'ultimate.subagents-recovered',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({}),
})
const textOf = (message: AssistantMessage | undefined) =>
  (message?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
const reportRequestForAnswer = (answer: EntryId) => `subagent-answer:${answer}`
const hasCompletedTextAnswer = (message: AssistantMessage | undefined) =>
  message !== undefined &&
  message.stopReason !== 'aborted' &&
  message.stopReason !== 'error' &&
  textOf(message).trim() !== ''
const unanswered = (message: AssistantMessage | undefined) =>
  `ended its turn without an answer${message?.stopReason === 'aborted' || message?.stopReason === 'error' ? ` (${message.stopReason})` : ''}`
const answerText = (message: AssistantMessage | undefined) =>
  `Returned model: ${message?.provider && message?.model ? `${message.provider}/${message.model}` : 'unknown'}\n${textOf(message)}`
const reportText = (id: ConversationId, agent: string, message: AssistantMessage | undefined) =>
  hasCompletedTextAnswer(message)
    ? `[subagent ${id} (${agent}) answered] ${answerText(message)}`
    : `[subagent ${id} failed: ${unanswered(message)}]`
const STOPPED = 'stopped by the user before it answered'
async function lastWordsOfRun(tx: Tx, input: SubmissionRecord & { entry: EntryId }) {
  const failure = (await tx.doc(LiveDoc, input.conversationId)).runFailure
  const inputs = new Set<EntryId>([input.entry])
  if (failure?.inputs.includes(input.id))
    for (const id of failure.inputs) {
      const entry = (await tx.submission(id))?.entry
      if (entry !== undefined) inputs.add(entry)
    }
  let said: string | undefined
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: input.conversationId, minEntryId: input.entry, order: 'ascending' },
      50,
      cursor,
    )
    for (const entry of page.items) {
      const message = entry.model?.[0]
      if (message?.role === 'user' && !inputs.has(entry.id)) return said
      const text = message?.role === 'assistant' ? textOf(message).trim() : ''
      if (text) said = text
    }
    cursor = page.next
  } while (cursor)
  return said
}
const failureText = ({ reason, detail }: { reason: string; detail?: JsonValue }) =>
  typeof detail === 'string' ? `${reason}: ${detail}` : reason
async function treeConcluded(
  conversations: Pick<ConversationsService, 'concludedIn'>,
  tx: Tx,
  id: ConversationId,
) {
  const concluded = await conversations.concludedIn(tx)
  for (let at: ConversationId | undefined = id; at !== undefined;)
    if (concluded.has(at)) return true
    else at = (await tx.conversation(at))?.owner?.conversationId
  return false
}
const failedRunReceipt = (entry: EntryId) => `subagent-failed:${entry}`
async function claimFailedRun(
  conversations: Pick<ConversationsService, 'concludedIn'>,
  tx: Tx,
  parent: ConversationId,
  input: SubmissionRecord,
) {
  if (await treeConcluded(conversations, tx, input.conversationId)) return false
  const failure = (await tx.doc(LiveDoc, input.conversationId)).runFailure
  return claimInputs(tx, parent, failure?.inputs.includes(input.id) ? failure.inputs : [input.id])
}
async function claimInputs(tx: Tx, parent: ConversationId, inputs: SubmissionId[]) {
  const entries: EntryId[] = []
  for (const id of inputs) {
    const entry = (await tx.submission(id))?.entry
    if (entry === undefined) continue
    if (await tx.submissionByRequest(parent, failedRunReceipt(entry))) return false
    entries.push(entry)
  }
  for (const entry of entries)
    await tx.createSubmission({
      conversationId: parent,
      requestId: failedRunReceipt(entry),
      type: 'input',
      status: 'unanswered',
      reason: 'subagent-run-claimed',
    })
  return true
}
async function settleLegacyReported(tx: Tx) {
  const legacy: { id: ConversationId; agent: { reported?: EntryId[] }; requests: string[] }[] = []
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanConversations({}, 256, cursor)
    for (const { id } of page.items)
      for (const agent of Object.values((await tx.doc(Subagents, id)).agents) as {
        reported?: EntryId[]
      }[]) {
        if (!agent.reported) continue
        const requests = []
        for (const entry of agent.reported)
          if (!(await tx.submissionByRequest(id, failedRunReceipt(entry))))
            requests.push(failedRunReceipt(entry))
        legacy.push({ id, agent, requests })
      }
    cursor = page.next
  } while (cursor)
  for (const { id, agent, requests } of legacy) {
    for (const requestId of requests)
      await tx.createSubmission({
        conversationId: id,
        requestId,
        type: 'input',
        status: 'unanswered',
        reason: 'subagent-reported-before-call-records',
      })
    delete agent.reported
  }
}
const answerOf = (id: ConversationId, message: AssistantMessage | undefined) =>
  hasCompletedTextAnswer(message)
    ? { text: answerText(message), outcome: 'answered' as const }
    : {
        text: `Subagent ${id} ${unanswered(message)}. Message it to continue.`,
        outcome: 'unanswered' as const,
      }
type ReporterInput = {
  conversationId: ConversationId
  text: string
  steer: boolean
  sourceEntry?: EntryId
  images?: EntryId
  answer?: EntryId
  failed?: true
  said?: string
}
type ReporterCheckpoint =
  | { phase: 'deliver' }
  | { phase: 'settled' }
  | { phase: 'report'; report?: string; answer?: EntryId; said?: string }
async function reportFailure(
  reporter: TaskId,
  runtime: TaskRuntime<ReporterInput, ReporterCheckpoint, null, object>,
  error: unknown,
  context: Context,
) {
  if (runtime.signal.aborted) throw error
  await runtime.commit(async (tx) => {
    const state = await tx.doc(Subagents, runtime.conversationId)
    Object.values(state.actions).find((candidate) => candidate.reporter === reporter)!.status =
      'failed'
    return {
      status: 'running',
      checkpoint: {
        phase: 'report',
        report: error instanceof Error ? error.message : String(error),
      },
    }
  }, context)
}
function createReporter(
  failures: () => ChildFailuresService | undefined,
  conversations: Pick<ConversationsService, 'concludedIn'>,
) {
  return defineTask<ReporterInput, ReporterCheckpoint, null>({
    name: 'ultimate.subagent-reporter',
    version: 1,
    initial: (input) =>
      input.failed
        ? {
            phase: 'report',
            report: input.text,
            ...(input.said === undefined ? {} : { said: input.said }),
          }
        : input.answer === undefined
          ? { phase: 'deliver' }
          : { phase: 'report', report: input.text, answer: input.answer },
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
          await reportFailure(task.id, runtime, error, context)
        }
      },
      settled: async (task, runtime, context) => {
        try {
          const settled = await settledSubmission(runtime, context)
          const child = task.input.conversationId
          await runtime.commit(async (tx) => {
            const state = await tx.doc(Subagents, runtime.conversationId)
            const action = Object.values(state.actions).find(
              (candidate) => candidate.reporter === task.id,
            )!
            action.status = settled.status
            const agent = state.agents[String(child)]
            if (settled.status === 'done' && settled.type === 'input') {
              action.answer = settled.answer
              const answer = (await tx.entry(AssistantEntry, settled.answer))?.model?.[0] as
                | AssistantMessage
                | undefined
              return {
                status: 'running',
                checkpoint: {
                  phase: 'report',
                  report: reportText(child, agent.agent, answer),
                  answer: settled.answer,
                },
              }
            }
            if (settled.status === 'unanswered' && failures()?.holds(settled.reason)) {
              action.status = 'failed'
              return { status: 'running', checkpoint: { phase: 'report' } }
            }
            if (settled.status !== 'unanswered')
              return { status: 'running', checkpoint: { phase: 'report' } }
            const stopped = settled.reason === 'aborted'
            if (stopped) action.status = 'interrupted'
            const said =
              stopped && settled.entry !== undefined
                ? await lastWordsOfRun(tx, { ...settled, entry: settled.entry })
                : undefined
            if (!(await claimFailedRun(conversations, tx, runtime.conversationId, settled)))
              return { status: 'running', checkpoint: { phase: 'report' } }
            return {
              status: 'running',
              checkpoint: {
                phase: 'report',
                report: stopped ? STOPPED : failureText(settled),
                ...(said === undefined ? {} : { said }),
              },
            }
          }, context)
        } catch (error) {
          await reportFailure(task.id, runtime, error, context)
        }
      },
      report: async (task, runtime, context) => {
        const { report, answer, said } = task.state.checkpoint
        if (report !== undefined) {
          const parent = (await runtime.conversation(runtime.conversationId, context))!
          const agent = (await runtime.snapshot(Subagents, runtime.conversationId, context))!
            .agents[String(task.input.conversationId)].agent
          let message: AssistantMessage | undefined
          if (answer !== undefined)
            await runtime.commit(async (tx) => {
              message = (await tx.entry(answer))?.model?.[0] as AssistantMessage | undefined
            }, context)
          const failed = !hasCompletedTextAnswer(message)
          const lastWords = said === undefined ? '' : `\n\nIts last message:\n${said}`
          const body =
            answer === undefined
              ? `Failed: ${report}${lastWords}`
              : failed
                ? `Failed: ${unanswered(message)}`
                : answerText(message)
          await parent.submit(
            {
              type: 'input',
              content:
                answer === undefined
                  ? `[subagent ${task.input.conversationId} failed: ${report}]${said === undefined ? '' : `\nIts last message:\n${said}`}`
                  : report,
              entry: {
                kind: 'subagents.report',
                data: {
                  sender: task.input.conversationId,
                  kind: 'report',
                  agent,
                  failed,
                  body,
                  ...(answer ? { entry: answer } : {}),
                },
              },
              whenBusy: 'steer',
              requestId:
                answer === undefined
                  ? `subagent-report:${task.id}`
                  : reportRequestForAnswer(answer),
            },
            context,
          )
        }
        await runtime.commit(
          () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
          context,
        )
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
const reply = (text: string, info?: SubagentCallDetails) => ({
  output: [{ type: 'text' as const, text }],
  ...(info === undefined ? {} : { details: info }),
})

async function waitForChildLocally(
  api: ToolExecutionApi,
  id: ConversationId,
  reporters: TaskId[],
  idle: boolean,
  context: Context,
) {
  await api.commit(async (tx) => {
    await tx.doc(InboxDoc, api.conversationId)
  }, context)
  const local = withCancel(context)
  const inbox = (await api.watchDoc(InboxDoc, api.conversationId, local.context))!
  let wake!: () => void
  const steering = new Promise<void>((resolve) => {
    wake = resolve
  })
  const inspect = (value: typeof inbox.value) => {
    if (value?.items.some((item) => item.mode === 'steer')) wake()
  }
  inbox.start(async (call) => {
    if (call.kind === 'value') inspect(call.value)
  })
  inspect(inbox.value)
  const child = (await api.conversation(id, context))!
  const reportersReady = async () => {
    if (idle && (await api.snapshot(LiveDoc, id, context))?.run !== undefined) return false
    for (const reporter of reporters) {
      const task = await api.getTask(reporter, context)
      if (
        task?.state.status !== 'terminal' &&
        !(
          task?.state.status === 'running' &&
          (task.state.checkpoint as { phase?: string } | null)?.phase === 'report'
        )
      )
        return false
    }
    return true
  }
  const completion = async () => {
    for (const reporter of reporters) await api.waitForTask(reporter, local.context)
    if (idle) await child.waitForIdle(local.context)
  }
  try {
    const result = await Promise.race([
      completion().then(() => true),
      steering.then(async () => {
        if (await reportersReady()) {
          await completion()
          return true
        }
        return false
      }),
    ])
    return result
  } finally {
    local.cancel()
    await inbox.stop()
  }
}

export const reloadOnSettings = true

function actionId(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new Error('id must be a positive integer')
  return parseConversationId(value)
}

function discoveryError(name: string, errors: AgentDiscovery['errors']) {
  return new Error(
    `Cannot configure @${name} while agent discovery has errors: ${errors.map((error) => `${error.path}: ${error.error}`).join('; ')}`,
  )
}

export const actions = {
  continue: implementAction(ContinueAction, async (args, { host }) => {
    const from = actionId((args as { id?: unknown } | null)?.id)
    const ctx = BACKGROUND_CONTEXT
    const harness = host.harness()
    if (await harness.conversation(from, ctx))
      throw new Error(`Conversation #${from} is already in the active chapter`)
    const chapter = await chapterHolding(host.home, host.chapter.name, from)
    if (!chapter) throw new Error(`No closed chapter holds conversation #${from}`)
    const mapped = (await harness.snapshot(Continued, ROOT_CONVERSATION_ID, ctx))?.[from]
    if (mapped !== undefined && (await harness.conversation(mapped, ctx))) return mapped
    const recap = chapterRecap(host.home, chapter, from)
    const name = recap.standingName ?? recap.definition
    const root = (await harness.conversation(ROOT_CONVERSATION_ID, ctx))!
    const parentAgent = await root.agent(ctx)
    const model = hasLogin(host.modelRuntime.getAvailableSnapshot(), recap.model)
      ? recap.model
      : undefined
    return harness.commit(async (tx) => {
      const index = await tx.doc(Continued, ROOT_CONVERSATION_ID)
      const existing = index[from]
      if (existing !== undefined && (await tx.conversation(existing))) return existing
      const discovered = name === undefined ? undefined : await agentDefinitions(host)
      if (name && discovered?.errors.length) throw discoveryError(name, discovered.errors)
      const definition = discovered?.definitions.find((item) => item.name === name)
      const child = await createChild(host, tx, {
        owner: { kind: 'ownerless' },
        definition,
        parentAgent,
        modelRuntime: host.modelRuntime,
        metadata: host.metadata,
        label: recap.standingName ?? recap.label,
        title: recap.title,
        cwd: recap.cwd && existsSync(recap.cwd) ? recap.cwd : host.projectRoot,
        model,
        thinking: model ? recap.thinking : undefined,
      })
      await appendRecap(tx, child.id, { ...recap, chapter, from })
      index[from] = child.id
      return child.id
    }, ctx)
  }),
  chapterOf: implementAction(ChapterOfAction, async (args, { host }) => {
    const id = actionId((args as { id?: unknown } | null)?.id)
    if (await host.harness().conversation(id, BACKGROUND_CONTEXT)) return null
    const chapter = await chapterHolding(host.home, host.chapter.name, id)
    if (!chapter) return null
    const title = chapterTitle(host.home, chapter, id)
    return { chapter, ...(title === undefined ? {} : { title }) }
  }),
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
        user: join(host.userHome, '.ultimate/agents'),
        project: join(host.projectRoot, '.ultimate/agents'),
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
      chapters,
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
    if (chapters !== undefined && chapters !== 'continue' && chapters !== 'fresh')
      throw new Error('chapters must be continue or fresh')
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
      ...(chapters ? { chapters } : {}),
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
    | 'chapter'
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
  const pruneRetired = async (ctx: Context) => {
    const { definitions, errors } = await agentDefinitions(host)
    const kept = new Set(
      definitions
        .filter((definition) => definition.resident === true)
        .map((definition) => definition.name),
    )
    await host.harness().commit(async (tx) => {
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
          const recap =
            id === undefined && definition.chapters !== 'fresh'
              ? await standingRecap(host.home, host.chapter.name, name)
              : undefined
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
            if (recap) await appendRecap(tx, created.id, recap)
            await started(host, tx, created, name, 'standing')
          }
          return { id }
        }, ctx)
      if ('missing' in result) {
        await pruneRetired(ctx)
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
  const Reporter = createReporter(failures, conversations)
  const recoverUnreportedAnswer = async (
    submission: SubmissionRecord,
    settledReporter?: TaskId,
  ) => {
    if (
      submission.type !== 'input' ||
      submission.status !== 'done' ||
      submission.requestId?.startsWith('subagent:')
    )
      return undefined
    return host.harness().commit(async (tx): Promise<TaskId | undefined> => {
      const child = await tx.conversation(submission.conversationId)
      const parent = child?.owner?.conversationId
      if (parent === undefined) return undefined
      const state = await tx.doc(Subagents, parent)
      const agent = state.agents[String(submission.conversationId)]
      if (
        !agent ||
        state.actions[reportRequestForAnswer(submission.answer)] ||
        (await tx.submissionByRequest(parent, reportRequestForAnswer(submission.answer)))
      )
        return undefined
      const childActions = Object.values(state.actions).filter(
        (candidate) => candidate.conversationId === submission.conversationId,
      )
      for (const action of childActions) {
        const call = await tx.submissionByRequest(
          submission.conversationId,
          `subagent:${action.reporter}`,
        )
        if (call?.status === 'done' && call.answer === submission.answer) return undefined
      }
      const input = await tx.entry(submission.entry)
      const parentMessage = MessageEntry.is(input) && input.data.from === parent
      if (!parentMessage && !failures()?.continues(submission)) {
        const earlierActions = []
        for (const action of childActions) {
          const instruction = await tx.submissionByRequest(
            submission.conversationId,
            `subagent:${action.reporter}`,
          )
          const startedAfter = instruction
            ? instruction.id > submission.id
            : action.status === undefined
          if (!startedAfter) earlierActions.push(action)
        }
        const action =
          settledReporter === undefined
            ? earlierActions.at(-1)
            : childActions.find(({ reporter }) => reporter === settledReporter)
        if (action?.status === undefined)
          return settledReporter === undefined ? action?.reporter : undefined
      }
      const answer = (await tx.entry(AssistantEntry, submission.answer))?.model?.[0] as
        | AssistantMessage
        | undefined
      const reporter = await tx.createTask(
        Reporter,
        {
          conversationId: submission.conversationId,
          text: reportText(submission.conversationId, agent.agent, answer),
          steer: false,
          answer: submission.answer,
        },
        { conversationId: parent, ownership: { kind: 'conversation' }, background: true },
      )
      state.actions[reportRequestForAnswer(submission.answer)] = {
        conversationId: submission.conversationId,
        reporter,
        answer: submission.answer,
        status: 'done',
      }
      return undefined
    }, BACKGROUND_CONTEXT)
  }
  const reportFailedRun = (submission: SubmissionRecord) => {
    if (
      submission.type !== 'input' ||
      submission.status !== 'unanswered' ||
      submission.entry === undefined ||
      submission.requestId?.startsWith('subagent:') ||
      failures()?.holds(submission.reason)
    )
      return undefined
    return host.harness().commit(async (tx) => {
      const parent = (await tx.conversation(submission.conversationId))?.owner?.conversationId
      if (parent === undefined) return
      const state = await tx.doc(Subagents, parent)
      const agent = state.agents[String(submission.conversationId)]
      if (!agent) return
      const input = await tx.entry(submission.entry!)
      if (!MessageEntry.is(input) || input.data.from !== parent) return
      const stopped = submission.reason === 'aborted'
      const said = stopped
        ? await lastWordsOfRun(tx, { ...submission, entry: submission.entry! })
        : undefined
      if (!(await claimFailedRun(conversations, tx, parent, submission))) return
      await tx.createTask(
        Reporter,
        {
          conversationId: submission.conversationId,
          text: stopped ? STOPPED : failureText(submission),
          steer: false,
          failed: true,
          ...(said === undefined ? {} : { said }),
        },
        { conversationId: parent, ownership: { kind: 'conversation' }, background: true },
      )
    }, BACKGROUND_CONTEXT)
  }
  host.onOpen(async (opened) => {
    await pruneRetired(BACKGROUND_CONTEXT)
    for (const { name } of await residentDefinitions()) {
      const eagerResident = name !== 'ultimate'
      if (eagerResident)
        await service
          .standing(name, BACKGROUND_CONTEXT)
          .catch((error: unknown) => host.notice(`Standing agent @${name}: ${String(error)}`))
    }
    const pending = new Map<TaskId, Map<SubmissionRecord['id'], SubmissionRecord>>()
    const recover = async (submission: SubmissionRecord, news = true) => {
      await reportFailedRun(submission)
      if (!news) return false
      const reporter = await recoverUnreportedAnswer(submission)
      if (reporter === undefined) return false
      const submissions = pending.get(reporter) ?? new Map()
      submissions.set(submission.id, submission)
      pending.set(reporter, submissions)
      return true
    }
    let recovery = Promise.resolve().then(async () => {
      await host.harness().commit(settleLegacyReported, BACKGROUND_CONTEXT)
      const marks = await host
        .harness()
        .snapshot(Recovered, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      const recovered = marks?.highWater ?? 0
      const unseen: SubmissionRecord[] = []
      let cursor: Cursor | undefined
      do {
        const page = await host.scanSubmissions(
          { order: 'descending' },
          50,
          cursor,
          BACKGROUND_CONTEXT,
        )
        unseen.push(...page.items.filter((submission) => submission.id > recovered))
        cursor = (page.items.at(-1)?.id ?? 0) > recovered ? page.next : undefined
      } while (cursor)
      const cutoff = await host.harness().commit(async (tx) => {
        const doc = await tx.doc(Recovered, ROOT_CONVERSATION_ID)
        doc.answersSince ??= {
          input: unseen[0]?.id ?? recovered,
          open: unseen.flatMap((submission) =>
            submission.status === 'queued' || submission.status === 'placed' ? [submission.id] : [],
          ),
        }
        return { input: doc.answersSince.input, open: new Set(doc.answersSince.open) }
      }, BACKGROUND_CONTEXT)
      let unsettled: SubmissionRecord | undefined
      for (const submission of unseen.toReversed()) {
        const waitingForReporter = await recover(
          submission,
          submission.id > cutoff.input || cutoff.open.has(submission.id),
        )
        if (submission.status === 'queued' || submission.status === 'placed' || waitingForReporter)
          unsettled ??= submission
      }
      await host.harness().commit(async (tx) => {
        ;(await tx.doc(Recovered, ROOT_CONVERSATION_ID)).highWater = unsettled
          ? unsettled.id - 1
          : (unseen[0]?.id ?? recovered)
      }, BACKGROUND_CONTEXT)
    })
    const unsubscribe = onCommit(host.harness(), (publication) => {
      for (const change of publication.changes) {
        const reporterSettled =
          change.type === 'task' &&
          change.value.kind === Reporter.definition.name &&
          change.value.state.status === 'terminal'
        if (change.type !== 'submission' && !reporterSettled) continue
        recovery = recovery
          .then(async () => {
            if (change.type === 'submission') await recover(change.value)
            else {
              const submissions = pending.get(change.value.id)
              pending.delete(change.value.id)
              if (submissions)
                for (const submission of submissions.values())
                  await recoverUnreportedAnswer(submission, change.value.id)
            }
          })
          .catch((error: unknown) => {
            host.notice(`Subagent answer recovery failed: ${String(error)}`)
          })
      }
    })
    opened.defer(async () => {
      unsubscribe()
      await recovery
    })
    await recovery
  })
  return defineExtension({
    name: 'subagents',
    tasks: [Anchor, Reporter],
    hooks: [
      hook(GenerationTask, {
        afterTools: async (_assistant, results, api, context) => {
          await host.harness().commit(async (tx) => {
            const answers = new Set<EntryId>()
            for (const id of results) {
              const message = (await tx.entry(ToolResultEntry, id))?.model?.[0]
              if (message?.role !== 'toolResult' || message.isError) continue
              const info = message.details as { answerId?: EntryId } | undefined
              if (message.toolName === 'subagent' && info?.answerId !== undefined)
                answers.add(info.answerId)
            }
            if (!answers.size) return
            const submissions = []
            for (const answer of answers)
              submissions.push({
                answer,
                submission: await tx.submissionByRequest(
                  api.conversationId,
                  reportRequestForAnswer(answer),
                ),
              })
            const queued = submissions.flatMap(({ submission }) =>
              submission?.status === 'queued' ? [submission.id] : [],
            )
            const inbox = await tx.doc(InboxDoc, api.conversationId)
            inbox.items = inbox.items.filter((item) => !queued.includes(item.id))
            for (const { answer, submission } of submissions) {
              const receiptMissing = !submission
              if (receiptMissing)
                await tx.createSubmission({
                  conversationId: api.conversationId,
                  requestId: reportRequestForAnswer(answer),
                  type: 'input',
                  status: 'unanswered',
                  reason: 'subagent-tool-delivered',
                })
              else if (submission.status === 'queued')
                tx.settleSubmission(submission.id, {
                  status: 'unanswered',
                  reason: 'subagent-tool-delivered',
                })
            }
          }, context)
        },
        // Pi upstream: @earendil-works/pi-durable@1.9.0 — patched transactional beforeInput hook.
        prepareInput: async () => {
          await agentDefinitions(host)
        },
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
            if (ultimate !== api.conversationId) return undefined
            const cwd =
              (await api.snapshot(AgentDoc, api.conversationId, context))?.cwd ?? host.projectRoot
            const roots = { project: host.projectRoot, userHome: host.userHome }
            if (isConfigPath(path, { ...roots, cwd })) return undefined
            const writeRoots = writeRootsSetting(
              await readSettings(userSettingsPath(host.userHome)),
            )
            return isInWriteRoot(path, writeRoots, cwd)
              ? undefined
              : { block: configPathRefusal(path, roots, writeRoots) }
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
        const definitions = discovered.definitions
          .map((agent) => {
            const runs = runsLabel(agent.runs)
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
          'Delegate to an agent. images on start or message forwards images to the child, which must run on a model that reads images. start returns its answer (foreground) or id (background; its answer joins your run after the tool round, or wakes you). message steers a busy child (steer: false queues it); wait returns the latest answer; stop stops current work and lists files left uncommitted (children outlive their parent until stopped); list shows your children; land fast-forwards a finished worktree child; discard removes its worktree, keeping the branch. fork: true starts it with your history.',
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
          text: opt(str()),
          steer: opt(bool()),
          isolate: opt(strEnum(['none', 'worktree'])),
          images: opt(imagesParameter),
        }),
        execute: async (args, api, context) => {
          const cached = await api.memo<ReturnType<typeof reply>>('result', context)
          if (cached) return cached
          const finish = (text: string, info?: SubagentCallDetails) =>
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
          if (
            args.action !== 'start' &&
            (!args.id || !Object.hasOwn(index.agents, String(args.id)))
          )
            throw new Error('id must identify a child of this conversation')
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
                api.conversationId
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
            const parentTools = [...parent.tools, ...parent.deferred]
            const lacking =
              definition?.tools?.filter(
                (name) => !parentTools.some((tool) => tool.name === name),
              ) ?? []
            if (lacking.length) {
              const own =
                (await api.snapshot(Profile, api.conversationId, context))?.definition ??
                '<this agent>'
              throw new Error(
                `${definition!.name} needs ${lacking.join(', ')}, which this agent lacks; a child gets only its parent's tools. Add them to ${own}: an overlay .ultimate/agents/${own}.md with \`addTools: [${lacking.join(', ')}]\` (or its own tools list). Passing tools on start does not help.`,
              )
            }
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
            // Pi upstream: @earendil-works/pi-durable@1.9.0 src/harness/tool.ts — internal ToolTaskInput.assistant locates the calling assistant; a nested call (codemode) has it on its model-issued ancestor. Drop when ToolExecutionApi exposes the calling assistant entry ID.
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
            const model = definition ? await conversations.summaryModel() : undefined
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
                await conversations.requestSummary(
                  tx,
                  api.conversationId,
                  { reason: 'spawn', answer: assistant!, agent: label!, task: text },
                  model,
                )
                const owner = await tx.createTask(Anchor, null, {
                  ownership: { kind: 'conversation' },
                  background: true,
                })
                const child = await createChild(host, tx, {
                  owner: { kind: 'task', taskId: owner },
                  definition,
                  parentAgent: parent,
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
                Reporter,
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
            const isolateInfo = isolate
              ? `\nIsolate: ${isolate.path}\nBranch: ${isolate.branch}${warning}`
              : ''
            const background =
              args.background === true ||
              (index.agents[String(action.conversationId)]?.background ?? false)
            await api.details(details(action.conversationId, background), context)
            if (background)
              return finish(
                `${args.action === 'message' ? 'Sent message to subagent' : 'Started subagent'} ${action.conversationId}. Its report wakes you when it answers; no need to call notify.${isolateInfo}`,
                details(action.conversationId, background),
              )
            if (
              !(await waitForChildLocally(
                api,
                action.conversationId,
                [action.reporter],
                false,
                context,
              ))
            )
              return finish(
                `Wait yielded for subagent ${action.conversationId}; work continues. ${YIELDED}${isolateInfo}`,
                details(action.conversationId, background, { yielded: true }),
              )
            const settled = (await api.snapshot(Subagents, api.conversationId, context))!.actions[
              api.callId
            ]
            const answer =
              settled.answer === undefined
                ? undefined
                : await api.commit((tx) => tx.entry(AssistantEntry, settled.answer!), context)
            const result = answer
              ? answerOf(action.conversationId, answer.model?.[0] as AssistantMessage | undefined)
              : {
                  text: `Subagent ${action.conversationId}: ${settled.status}`,
                  outcome: 'unanswered' as const,
                }
            return finish(
              result.text + isolateInfo,
              details(action.conversationId, background, {
                ...(settled.answer === undefined ? {} : { answerId: settled.answer }),
                outcome: result.outcome,
              }),
            )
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
            const memoized = await api.memo(
              'stopTarget',
              {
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
            const queuedReports = await api.commit(async (tx) => {
              const childActions = Object.values(
                (await tx.doc(Subagents, api.conversationId)).actions,
              ).filter((action) => capturedStopTarget.reporters.includes(action.reporter))
              const reports = await Promise.all(
                childActions.flatMap(({ answer }) =>
                  answer === undefined
                    ? []
                    : [tx.submissionByRequest(api.conversationId, reportRequestForAnswer(answer))],
                ),
              )
              return reports.flatMap((report) => (report?.status === 'queued' ? [report.id] : []))
            }, context)
            for (const report of queuedReports)
              await host.harness().abortSubmission(report, context, api.conversationId)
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
              await api.commit((tx) => claimInputs(tx, api.conversationId, run.inputs), context)
              await host.harness().abortTask(run.taskId, context)
              await api.waitForTask(run.taskId, context)
            }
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
          const reporters = Object.values(index.actions).flatMap((action) =>
            action.conversationId === id ? [action.reporter] : [],
          )
          if (!(await waitForChildLocally(api, id, reporters, true, context)))
            return finish(
              `Wait yielded for subagent ${id}; work continues. ${YIELDED}`,
              details(id, index.agents[String(id)].background, { yielded: true }),
            )
          const answer = await api.commit(async (tx) => {
            let cursor: Cursor | undefined
            let latest: EntryRecord | undefined
            do {
              const page = await tx.scanEntries({ conversationId: id }, 256, cursor)
              latest = page.items.find((entry) => AssistantEntry.is(entry))
              cursor = page.next
            } while (!latest && cursor !== undefined)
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
