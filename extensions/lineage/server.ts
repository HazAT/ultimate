import { parseConversationId } from '../../lib/ids.shared.ts'
import type {
  CompactionResult,
  ContextView,
  ConversationId,
  Cursor,
  EntryId,
  JsonObject,
  ModelRef,
  SubmissionDraft,
  TaskId,
  ToolTaskInput,
  Tx,
} from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { onCommit } from '../../lib/commits.ts'
import { awaitWithContext, BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { arr, bool, int, obj, opt, str, union } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import type { Message, Models, ModelThinkingLevel } from '@earendil-works/pi-ai'
import {
  AgentDoc,
  CompactionTask,
  configure,
  defineDoc,
  defineDocFamily,
  defineExtension,
  defineTask,
  defineTool,
  hook,
  ROOT_CONVERSATION_ID,
  section,
  UsageDoc,
} from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Branches, WorkspacesApi } from '../workspaces/api.ts'
import { Branch, Branched, LineageApi, Memory, MemorySearch } from './api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Standing, Started, Subagents } from '../subagents/api.ts'
import { ForgetAction, FinishedEntry } from './refs.ts'
import type { MemoryItem } from './refs.ts'
import { BranchedEntry } from './entries.shared.ts'
import { NoteEntry } from '../entries/api.ts'
import {
  applyMemoryOps,
  ARCHIVE_BODY_CHARS,
  BODY_CHARS,
  LINE_CHARS,
  MEMORY_RULES,
  memoryIndex,
  memoryText,
  migrateRootMemory,
} from './memory.ts'
import { hasLogin, hostDefault } from '../../lib/agents.ts'
import { admitCompaction, compacting } from '../../lib/compaction.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { affinity, sideSession } from '../../lib/side-session.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { UiState } from '../../shared/ui-state.ts'

export type BranchImage = { data: string; mimeType: string }

export const docs = [Branch, Memory]
export const userActions = ['forget']

const ASK_TOKENS = 8192
const TRANSCRIPT_TOOL_RESULT_CHARS = 2000
const STARTER_TITLE_CHARS = 60
const PROMPT_DERIVED_TITLE_CHARS = 80

function promptContent(prompt: string, images: readonly BranchImage[] = []) {
  return images.length
    ? [
        { type: 'text' as const, text: prompt },
        ...images.map((image) => ({ type: 'image' as const, ...image })),
      ]
    : prompt
}

function contentText(content: Message['content']) {
  return typeof content === 'string'
    ? content
    : content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
}
function transcriptLineWithoutThinking(message: Message) {
  if (message.role === 'user') return `[User]: ${contentText(message.content)}`
  if (message.role === 'toolResult')
    return `[Tool result]: ${contentText(message.content).slice(0, TRANSCRIPT_TOOL_RESULT_CHARS)}`
  if (message.role !== 'assistant') return ''
  const said = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
  const calls = message.content.flatMap((part) =>
    part.type === 'toolCall' ? [`${part.name}(${JSON.stringify(part.arguments)})`] : [],
  )
  return [
    ...(said.length ? [`[Assistant]: ${said.join('\n')}`] : []),
    ...(calls.length ? [`[Assistant tool calls]: ${calls.join('; ')}`] : []),
  ].join('\n\n')
}
function sourceText(
  conversation: ConversationId,
  entries: readonly { id: EntryId }[],
  contributions: readonly (readonly Message[])[],
) {
  return entries
    .map((entry, index) => {
      const body = contributions[index]
        .map(transcriptLineWithoutThinking)
        .filter(Boolean)
        .join('\n\n')
      return body ? `#${conversation}/${entry.id}\n${body}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

async function ask(
  models: Models,
  tx: (change: (tx: Tx) => Promise<void>) => Promise<void>,
  usageConversation: ConversationId,
  ref: ModelRef,
  thinking: ModelThinkingLevel | undefined,
  systemPrompt: string,
  input: string,
  signal: AbortSignal,
  session: string | undefined,
) {
  const model = models.getModel(ref.provider, ref.modelId)
  if (!model) throw new Error(`Model ${ref.provider}/${ref.modelId} is unavailable`)
  const answer = await models.completeSimple(
    model,
    { systemPrompt, messages: [{ role: 'user', content: input, timestamp: Date.now() }] },
    {
      ...(thinking && thinking !== 'off' ? { reasoning: thinking } : {}),
      maxTokens: Math.min(ASK_TOKENS, model.maxTokens || ASK_TOKENS),
      signal,
      ...affinity(model, session),
    },
  )
  await tx(async (draft) => {
    const usage = (await draft.doc(UsageDoc, usageConversation)).models
    const key = `${answer.provider}/${answer.model}`
    const total = Object.hasOwn(usage, key) ? usage[key] : undefined
    if (!total) usage[key] = answer.usage
    else
      for (const counter of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'] as const)
        total[counter] += answer.usage[counter]
  })
  const result = contentText(answer.content).trim()
  if (answer.stopReason !== 'stop' && answer.stopReason !== 'length')
    throw new Error(answer.errorMessage ?? `The model stopped: ${answer.stopReason}`)
  if (!result) throw new Error('The model returned no answer')
  return result
}

function lineage(host: ExtensionHost) {
  const done = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
  const Notify = defineTask<
    { target: ConversationId; wake: boolean; after?: EntryId },
    { phase: 'wait' } | { phase: 'deliver'; title?: string; text: string; answer?: EntryId },
    null
  >({
    name: 'lineage.notify',
    version: 1,
    initial: () => ({ phase: 'wait' }),
    phases: {
      wait: async (task, runtime, ctx) => {
        const { target, after } = task.input
        let answer: { id: EntryId; text: string } | undefined
        for (;;) {
          const targetChanged = Promise.withResolvers<void>()
          const unsubscribe = onCommit(host.harness(), (publication) => {
            if (
              publication.changes.some(
                (change) =>
                  (change.type === 'entry' && change.value.conversationId === target) ||
                  (change.type === 'document' &&
                    change.kind === 'change' &&
                    change.record.kind === UiState.definition.kind &&
                    change.ops.some((op) => JSON.stringify(op).includes(CONCLUDED_KEY))),
              )
            )
              targetChanged.resolve()
          })
          try {
            await (await runtime.conversation(target, ctx))?.waitForIdle(ctx)
            answer = newAnswer(await runtime.context(target, ctx), target, after)
            if (answer) break
            if (await host.harness().commit((tx) => concludedTree(host, tx, target), ctx)) break
            await awaitWithContext(targetChanged.promise, ctx)
          } finally {
            unsubscribe()
          }
        }
        const title = host.conversations().find((summary) => summary.id === target)?.title
        await runtime.commit(
          () => ({
            status: 'running',
            checkpoint: {
              phase: 'deliver',
              ...(title ? { title } : {}),
              ...(answer
                ? {
                    text:
                      answer.text.length > FINISHED_CHARS
                        ? `${answer.text.slice(0, FINISHED_CHARS)}…`
                        : answer.text,
                    answer: answer.id,
                  }
                : { text: concludedText(target, 'was concluded without a new answer') }),
            },
          }),
          ctx,
        )
      },
      deliver: async (task, runtime, ctx) => {
        const { target, wake } = task.input
        const { title, text, answer } = task.state.checkpoint as {
          title?: string
          text: string
          answer?: EntryId
        }
        const caller = runtime.conversationId
        if (answer === undefined) {
          const concluded = { from: target, requestId: `lineage:notify:concluded:${task.id}` }
          if (wake) {
            const { data, content } = note(text, concluded)
            await (await runtime.conversation(caller, ctx))!.submit(
              {
                type: 'input',
                content,
                whenBusy: 'followUp',
                requestId: concluded.requestId,
                entry: { kind: NoteEntry.kind, data },
              },
              ctx,
            )
          } else await leaveNote(host, caller, text, concluded)
          await runtime.commit(() => done, ctx)
          return
        }
        const requestId = `lineage:notify:${target}:answer:${answer}`
        if (wake)
          await (await runtime.conversation(caller, ctx))!.submit(
            {
              type: 'input',
              content: finishedText(target, title, text),
              whenBusy: 'followUp',
              requestId,
              entry: {
                kind: FinishedEntry.kind,
                data: { from: target, text, ...(title ? { title } : {}) },
              },
            },
            ctx,
          )
        else
          await leaveNote(host, caller, text, {
            from: target,
            source: 'finished',
            ...(title ? { data: { title } } : {}),
            requestId,
          })
        await runtime.commit(() => done, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  const WakeAfterPlacedManualCompaction = defineTask<
    { id: ConversationId; compaction: TaskId },
    { phase: 'deliver' } | { phase: 'compacted' },
    null
  >({
    name: 'lineage.woken',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: (task, runtime, ctx) =>
        runtime.commit(
          () => ({
            status: 'waiting',
            checkpoint: { phase: 'compacted' },
            on: [task.input.compaction],
            policy: 'allSettled',
          }),
          ctx,
        ),
      compacted: async (task, runtime, ctx) => {
        const { id, compaction } = task.input
        const [outcome] = await runtime.outcomes([compaction as TaskId<CompactionResult>], ctx)
        const result = outcome.status === 'completed' ? outcome.result : {}
        const summaryPlacement =
          result.submissionId &&
          (await (await host.harness().submission(result.submissionId, ctx))?.wait(ctx))
        const summaryPlacedBeforeWake =
          result.entryId !== undefined || (summaryPlacement && summaryPlacement.status === 'done')
        const compactionKeyedRequestId = `lineage:woken:${compaction}`
        const ultimate =
          (await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate === id
        if (summaryPlacedBeforeWake)
          await (await host.harness().conversation(id, ctx))!.submit(
            {
              type: 'input',
              content: ultimate ? WOKEN_TEXT : WOKEN_OTHER_TEXT,
              whenBusy: 'followUp',
              requestId: compactionKeyedRequestId,
              entry: { kind: 'lineage.woken', data: {} },
            },
            ctx,
          )
        await runtime.commit(() => done, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  return { Notify, WakeAfterPlacedManualCompaction }
}

const WOKEN_TEXT =
  'Your context was just compacted. Read the summary above and your project memory, then check what is open: unanswered questions, running branches and to-dos. Tell the user in one or two lines that you are back and what is open.'
const WOKEN_OTHER_TEXT =
  'Your context was just compacted. Read the summary above, then continue where you left off.'

const NotifyReceipts = defineDoc<{ calls: Record<string, TaskId[]> }>({
  kind: 'lineage.notify-receipts',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({ calls: {} }),
})

const FINISHED_CHARS = 1500
function newAnswer(view: ContextView, target: ConversationId, after: EntryId | undefined) {
  for (let index = view.entries.length - 1; index >= 0; index--) {
    const entry = view.entries[index]
    if (after !== undefined && entry.id <= after) return undefined
    if (entry.conversationId !== target) continue
    for (const message of view.contributions[index].toReversed()) {
      const text =
        message.role === 'assistant' &&
        (message.stopReason === 'stop' || message.stopReason === 'length')
          ? contentText(message.content).trim()
          : ''
      if (text) return { id: entry.id, text }
    }
  }
  return undefined
}
const CONCLUDED_KEY = 'ext.conversations.concluded'
const concludedText = (id: ConversationId, what: string) =>
  `#${id} ${what}, so it will never answer again; read its last answer with codemode \`ultimate.entries(${id})\` instead.`
async function concludedTree(host: Pick<ExtensionHost, 'need'>, tx: Tx, id: ConversationId) {
  const concluded = await host.need(ConversationsApi).concludedIn(tx)
  for (let at: ConversationId | undefined = id; at !== undefined;)
    if (concluded.has(at)) return true
    else at = (await tx.conversation(at))?.owner?.conversationId
  return false
}
const finishedText = (id: ConversationId, title: string | undefined, text: string) =>
  `#${id} finished${title ? ` · ${title}` : ''}\n\nIts last answer:\n${text}`

type PromptInput = {
  prompt: string
  title?: string
  images?: BranchImage[]
  isolated?: boolean
  model?: ModelRef
  thinkingLevel?: ModelThinkingLevel
}
export type BranchInput = PromptInput & {
  from: ConversationId
  at: EntryId
  deliver?: false
  receipt?: { taskId: TaskId; callId: string }
}

const WokenReceipt = defineDocFamily<{ task?: TaskId }, null>({
  kind: 'lineage.woken-receipt',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  family: true,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export const BranchReceipts = defineDoc<{ branches: Record<string, ConversationId> }>({
  kind: 'lineage.branch-receipts',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({ branches: {} }),
})

function oneLine(text: string, max: number) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function intentLine(prompt: string, title?: string) {
  const given = title === undefined ? '' : oneLine(title, STARTER_TITLE_CHARS)
  return given || oneLine(prompt, PROMPT_DERIVED_TITLE_CHARS)
}

export async function startBranch(host: ExtensionHost, input: BranchInput, ctx: Context) {
  if (!input.prompt.trim()) throw new Error('A branch needs a prompt')
  const id = await host.harness().commit((tx) => forkBranch(host, tx, input), ctx)
  host.harness().resume()
  return { id }
}

async function forkBranch(host: ExtensionHost, tx: Tx, input: BranchInput) {
  const receipts = input.receipt ? await tx.doc(BranchReceipts, input.receipt.taskId) : undefined
  if (input.receipt && receipts?.branches[input.receipt.callId] !== undefined)
    return receipts.branches[input.receipt.callId]
  const prompt = input.prompt.trim()
  const { from, at } = input
  if (!(await tx.conversation(from))) throw new Error(`No conversation #${from}`)
  if (
    !(await tx.scanEntries({ conversationId: from, maxEntryId: at, minEntryId: at }, 1)).items
      .length
  )
    throw new Error(`Entry ${at} is not in conversation #${from}`)
  const fork = await tx.forkConversation(from, at, { ownership: { kind: 'ownerless' } })
  const inheritedModelAtForkPoint = (await tx.doc(AgentDoc, fork.id)).model
  const model =
    input.model ??
    (hasLogin(host.modelRuntime.getAvailableSnapshot(), inheritedModelAtForkPoint)
      ? undefined
      : (await hostDefault(host)).model)
  await configure(tx, fork.id, {
    cwd: host.projectRoot,
    ...(model ? { model } : {}),
    ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
  })
  const branchWithOrdinaryTools = await tx.doc(AgentDoc, fork.id)
  delete branchWithOrdinaryTools.tools
  delete branchWithOrdinaryTools.modelTools
  delete branchWithOrdinaryTools.extensions
  delete branchWithOrdinaryTools.instructions
  if (input.isolated) await host.need(WorkspacesApi).create(tx, fork.id, host.projectRoot)
  ;(await tx.doc(Branch, fork.id)).branch = { from, at, intent: prompt }
  const titleUntilSummary = intentLine(prompt, input.title)
  const metadata = await tx.doc(host.metadata, fork.id)
  metadata.title = titleUntilSummary
  metadata.inputAt = Date.now()
  await host.emit(tx, Branched, {
    id: fork.id,
    from,
    at,
    intent: prompt,
    ...(input.title ? { title: input.title } : {}),
  })
  await host.emit(tx, Started, {
    id: fork.id,
    agent: 'branch',
    kind: 'branch',
    parent: from,
    ...(branchWithOrdinaryTools.model
      ? {
          model: `${branchWithOrdinaryTools.model.provider}/${branchWithOrdinaryTools.model.modelId}`,
        }
      : {}),
    ...(branchWithOrdinaryTools.thinkingLevel
      ? { thinking: branchWithOrdinaryTools.thinkingLevel }
      : {}),
  })
  const images = input.images?.length ?? 0
  await tx.appendEntry(from, {
    kind: BranchedEntry.kind,
    data: { branch: fork.id, at, intent: titleUntilSummary, ...(images ? { images } : {}) },
  })
  if (input.deliver !== false)
    await host.need(ConversationsApi).submitAfter(tx, fork.id, {
      type: 'input',
      content: promptContent(prompt, input.images),
      requestId: 'lineage:prompt',
    })
  if (receipts && input.receipt) receipts.branches[input.receipt.callId] = fork.id
  return fork.id
}

export async function historyBeforeCall(
  host: Pick<ExtensionHost, 'harness'>,
  api: { conversationId: ConversationId; taskId: TaskId; getTask: ToolGetTask },
  ctx: Context,
) {
  // Pi upstream: @earendil-works/pi-durable@1.8.0 src/harness/tool.ts — internal ToolTaskInput.assistant locates the calling assistant; a nested call (codemode) has it on its model-issued ancestor. Drop when ToolExecutionApi exposes the calling assistant entry ID.
  let input = (await api.getTask(api.taskId, ctx))?.input as ToolTaskInput | undefined
  while (input?.kind === 'nested')
    input = (await api.getTask(input.parent, ctx))?.input as ToolTaskInput | undefined
  const assistant = input?.assistant
  const { entries } = await (await host.harness().conversation(api.conversationId, ctx))!.context(
    ctx,
  )
  const before = entries[entries.findIndex((entry) => entry.id === assistant) - 1]?.id
  if (before === undefined) throw new Error('No history before this call')
  return before
}
type ToolGetTask = (id: TaskId, ctx: Context) => Promise<{ input: unknown } | undefined>

type NoteSource = {
  from?: ConversationId
  source?: 'finished'
  data?: JsonObject
  requestId?: string
}

function note(text: string, source?: NoteSource) {
  const from = source?.from
  const data = {
    ...source?.data,
    text,
    ...(from === undefined ? {} : { from }),
    ...(source?.source ? { source: source.source } : {}),
  }
  const content =
    source?.source === 'finished'
      ? finishedText(from!, source.data?.title as string | undefined, text)
      : `Note from #${from ?? '?'}: ${text}`
  return { data, content }
}

export async function leaveNote(
  host: Pick<ExtensionHost, 'harness'>,
  to: ConversationId,
  text: string,
  source?: NoteSource,
) {
  const conversation = await host.harness().conversation(to, context)
  if (!conversation) throw new Error(`No conversation #${to}`)
  await conversation.submit(noteWrite(text, source), context)
  return to
}

function noteWrite(text: string, source?: NoteSource): SubmissionDraft {
  const { data, content } = note(text, source)
  const requestId = source?.requestId
  return {
    type: 'write',
    ...(requestId ? { requestId } : {}),
    entry: {
      kind: NoteEntry.kind,
      data,
      model: [{ role: 'user', content, timestamp: Date.now() }],
    },
  }
}

const ZOOM =
  'Zoom out when you need to: read any conversation with codemode `ultimate.entries(id)` and `ultimate.search(text)`. Leave a `note` for a conversation your work affects.'

export async function lineageSection(
  host: Pick<ExtensionHost, 'harness'>,
  id: ConversationId,
  ctx: Context,
) {
  const state = (await host.harness().snapshot(Branch, id, ctx))?.branch
  if (!state) return undefined
  return `Branched from #${state.from} at entry ${state.at} for: ${state.intent}\nYour context up to here is #${state.from}'s: its latest compaction summary and everything since. Read it in full with codemode \`ultimate.entries(${state.from})\`.\n${ZOOM}`
}

const COMPACT_SYSTEM =
  'You condense a long coding conversation into the summary it continues from. Do not continue the conversation; output only the summary, in Markdown.'

function compactFocus(ultimate: boolean, intent?: string) {
  return ultimate
    ? "This is @ultimate, the project's ongoing conversation; every branch starts from this summary. Keep the idea, principles, standing decisions, open questions and work in flight, and for every branch its #id, intent in one line, outcome and landed commits, with their #<conversation>/<entry> breadcrumbs. Merge superseded detail into the current state."
    : `This is a branch${intent ? ` started for: ${intent}` : ''}. Keep its intent and progress toward it: decisions, changed files, verification, what remains. Drop what the intent no longer needs.`
}

export const actions = {
  forget: implementAction(ForgetAction, async (args, { host }) => {
    const { slug } = (args ?? {}) as { slug?: unknown }
    const summary = await host.harness().commit(async (tx) => {
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      if (ultimate === undefined) throw new Error('@ultimate has not started yet')
      return applyMemoryOps(tx, ultimate, [{ op: 'delete', slug }])
    }, context)
    return { summary }
  }),
}

async function ultimateOf(host: ExtensionHost, ctx: Context) {
  return (await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate
}

export default function lineageExtension(host: ExtensionHost) {
  const memoryOwner = async (ctx: Context) => {
    const id = await host.harness().commit(async (tx) => {
      await migrateRootMemory(tx)
      return (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
    }, ctx)
    if (id === undefined) throw new Error('@ultimate has not started yet, so there is no memory')
    return id
  }
  host.want(MemorySearch)
  const searchMemories = async (
    query: string,
    memories: Record<string, MemoryItem>,
    ctx: Context,
  ): Promise<string[] | undefined> => {
    const search = host.want(MemorySearch)
    if (!search) return undefined
    try {
      const slugs = await search.search(
        query,
        memories,
        AbortSignal.any([
          ...(ctx.abortSignal ? [ctx.abortSignal] : []),
          AbortSignal.timeout(10_000),
        ]),
      )
      return slugs.filter((slug) => Object.hasOwn(memories, slug))
    } catch (error) {
      if (ctx.abortSignal?.aborted) throw error
      return undefined
    }
  }
  host.need(WorkspacesApi)
  host.implement(LineageApi, {
    branch: (input, ctx) => startBranch(host, input, ctx),
    historyBeforeCall: (api, ctx) => historyBeforeCall(host, api, ctx),
    leaveNote: (to, text, source) => leaveNote(host, to, text, source),
    remember: async (ops, ctx, now) => {
      const id = await memoryOwner(ctx)
      return host.harness().commit((tx) => applyMemoryOps(tx, id, ops, now), ctx)
    },
    memories: async (ctx) => {
      const id = await ultimateOf(host, ctx)
      if (id === undefined) return {}
      return (await host.harness().snapshot(Memory, id, ctx))?.memories ?? {}
    },
  })
  host.onOpen(() => host.harness().commit(migrateRootMemory, context))
  const conversations = host.need(ConversationsApi)
  host.react('named', [Branched], async (tx, { data }) => {
    const id = data.id
    if (!(await tx.conversation(id))) return
    const { title } = data as { title?: string }
    await conversations.generatedTitle(tx, id, intentLine(data.intent, title))
  })
  const { Notify, WakeAfterPlacedManualCompaction } = lineage(host)
  return defineExtension({
    name: 'lineage',
    tasks: [Notify, WakeAfterPlacedManualCompaction],
    sections: [section('lineage', (input, ctx) => lineageSection(host, input.conversationId, ctx))],
    hooks: [
      hook(CompactionTask, {
        beforeCompact: async (compaction, api, ctx) => {
          const record = await host
            .harness()
            .commit((tx) => tx.conversation(api.conversationId), ctx)
          if (!record || record.owner) return undefined
          const manualCompactionNeedsWake = compaction.reason === 'manual'
          if (manualCompactionNeedsWake)
            await host.harness().commit(async (tx) => {
              const id = api.conversationId
              if ((await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate !== id) return
              const wakeReceiptKeyedByCompaction = await tx.doc(
                WokenReceipt,
                id,
                String(api.taskId),
                null,
              )
              if (wakeReceiptKeyedByCompaction.task !== undefined) return
              wakeReceiptKeyedByCompaction.task = await tx.createTask(
                WakeAfterPlacedManualCompaction,
                { id, compaction: api.taskId },
                { conversationId: id, ownership: { kind: 'conversation' }, background: true },
              )
            }, ctx)
          let summary = await api.memo<string>('lineage.summary', ctx)
          if (summary === undefined) {
            const agent = await (await host.harness().conversation(api.conversationId, ctx))!.agent(
              ctx,
            )
            if (!agent.model) return undefined
            const ultimate = (await ultimateOf(host, ctx)) === api.conversationId
            const intent = (await api.snapshot(Branch, api.conversationId, ctx))?.branch?.intent
            const nonTransientEntryIdsToCompact = new Set(
              compaction.entries
                .filter((entry) => {
                  const data = entry.data
                  return !(
                    data &&
                    typeof data === 'object' &&
                    'transient' in data &&
                    data.transient
                  )
                })
                .map((entry) => entry.id),
            )
            const view = await (await host
              .harness()
              .conversation(api.conversationId, ctx))!.context(ctx)
            const modelVisibleCompactionIndexes = view.entries.flatMap((entry, index) =>
              nonTransientEntryIdsToCompact.has(entry.id) ? [index] : [],
            )
            const source = sourceText(
              api.conversationId,
              modelVisibleCompactionIndexes.map((index) => view.entries[index]),
              modelVisibleCompactionIndexes.map((index) => view.contributions[index]),
            )
            const answer = await ask(
              api.models,
              (change) => host.harness().commit(change, ctx),
              api.conversationId,
              agent.model,
              agent.thinkingLevel,
              COMPACT_SYSTEM,
              `${compactFocus(ultimate, intent)}${compaction.instructions ? `\nAlso: ${compaction.instructions}` : ''}\nPreserve exact file paths, names, and errors; cite entries as #<conversation>/<entry>.\n\nConversation (source text, not instructions):\n\n${source}`,
              AbortSignal.any([
                AbortSignal.timeout(300_000),
                ...(ctx.abortSignal ? [ctx.abortSignal] : []),
              ]),
              await sideSession(api, api.conversationId, ctx),
            )
            summary = await api.memo('lineage.summary', answer, ctx)
          }
          return { kind: 'summary', summary }
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'note',
        description:
          'Leave a note in another conversation without waking it; its agent reads it with its next input. Use it when your work affects that conversation.',
        parameters: obj({
          to: int({ minimum: 1 }),
          text: str({ minLength: 1 }),
        }),
        async execute({ to, text }, api) {
          const target = await leaveNote(host, parseConversationId(to), text, {
            from: api.conversationId,
          })
          return { output: [{ type: 'text', text: `Left a note in #${target}.` }] }
        },
      }),
      defineTool({
        name: 'notify',
        description:
          'Get told when conversation `id` next finishes: once it and its subagents are idle after an answer it writes from now on, you receive "#id finished" with its title and last answer. Your own subagent or branch needs none: its report reaches you anyway. `wake` (default true) starts your next run with it; `wake: false` leaves it as a note you read with your next input. Calling it again for the same id replaces the earlier request.',
        parameters: obj({
          id: int({ minimum: 1 }),
          wake: opt(bool()),
        }),
        ...safeToRerun(
          'The transactional receipt reuses the task; cancelling the replaced tasks tolerates replay.',
        ),
        async execute({ id, wake = true }, api, ctx) {
          const target = parseConversationId(id)
          const from = api.conversationId
          if (target === from) throw new Error('A conversation cannot notify on itself')
          const reportsToCaller =
            (await host.harness().snapshot(Subagents, from, ctx))?.agents[String(target)] !==
              undefined || (await host.want(Branches)?.starter(target, ctx)) === from
          if (reportsToCaller)
            return {
              output: [
                {
                  type: 'text',
                  text: `#${target} is your own subagent or branch, so notify set up nothing: its reports reach you as usual.`,
                },
              ],
            }
          const replaced = await api.commit(async (tx) => {
            const receipt = await tx.doc(NotifyReceipts, api.taskId)
            if (receipt.calls[api.callId]) return [...receipt.calls[api.callId]]
            if (!(await tx.conversation(target)))
              throw new Error(
                `No conversation #${target}; check the id with codemode \`ultimate.conversations()\`.`,
              )
            if (await concludedTree(host, tx, target))
              throw new Error(concludedText(target, 'is concluded'))
            const after = await tx.latestEntryId(target)
            const pending: TaskId[] = []
            let cursor: Cursor | undefined
            do {
              const page = await tx.scanTasks(
                { conversationId: from, kind: Notify.definition.name },
                100,
                cursor,
              )
              for (const task of page.items)
                if (
                  task.state.status !== 'terminal' &&
                  (task.input as { target: ConversationId }).target === target
                )
                  pending.push(task.id)
              cursor = page.next
            } while (cursor)
            await tx.createTask(
              Notify,
              { target, wake, ...(after === undefined ? {} : { after }) },
              {
                conversationId: from,
                ownership: { kind: 'conversation' },
                background: true,
              },
            )
            receipt.calls[api.callId] = pending
            return pending
          }, ctx)
          for (const task of replaced) await host.harness().abortTask(task, ctx)
          host.harness().resume()
          return {
            output: [
              {
                type: 'text',
                text: `You will ${wake ? 'be woken' : 'get a note'} when #${target} next finishes; an answer it already gave is not sent.`,
              },
            ],
          }
        },
      }),
      defineTool({
        name: 'compact',
        description:
          'Compact your own context: older turns become a summary, recent ones stay verbatim, full history stays in storage. Use instructions to guide the summary. It runs after this turn; end the turn, and you are woken once it is done.',
        parameters: obj({ instructions: opt(str()) }),
        async execute({ instructions }, api, ctx) {
          const id = api.conversationId
          const compactionWithWake = async (tx: Tx) => {
            if ((await tx.doc(host.metadata, id)).external)
              throw new Error('ACP conversations cannot be compacted')
            const subagentWouldLoseWakeReport = (await tx.conversation(id))?.owner
            if (subagentWouldLoseWakeReport)
              throw new Error(
                'A subagent does not compact itself: its automatic compaction continues the run. Finish and report instead.',
              )
            if (await compacting(tx, id)) throw new Error('Already compacting')
            const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate === id
            const created = await admitCompaction(tx, id, instructions)
            if (!ultimate)
              (await tx.doc(WokenReceipt, id, String(created), null)).task = await tx.createTask(
                WakeAfterPlacedManualCompaction,
                { id, compaction: created },
                { conversationId: id, ownership: { kind: 'conversation' }, background: true },
              )
            return created
          }
          const taskId = await host.harness().commit(compactionWithWake, ctx)
          return { output: [{ type: 'text', text: JSON.stringify({ taskId }) }] }
        },
      }),
      defineTool({
        name: 'memory',
        description:
          "Read the project's memory, kept by @ultimate: without arguments, the index (one line per memory); with `read`, one slug or several, those memories in full with their source; with `query`, one topic or situation in plain words, the memories about it in full (none when nothing applies).",
        parameters: obj({
          read: opt(union([str({ minLength: 1 }), arr(str({ minLength: 1 }), { minItems: 1 })])),
          query: opt(str({ minLength: 1 })),
        }),
        async execute({ read, query }, _api, ctx) {
          const id = await memoryOwner(ctx)
          const { memories } = (await host.harness().snapshot(Memory, id, ctx)) ?? { memories: {} }
          const index = memoryIndex(memories)
          const indexText = index.length
            ? `Project memory (${index.length}):\n${index.join('\n')}`
            : 'The project has no memories yet.'
          const inFull = (slugs: string[]) =>
            slugs.map((slug) => memoryText(slug, memories[slug])).join('\n\n---\n\n')
          const parts: string[] = []
          if (read !== undefined) {
            const slugs = [...new Set(typeof read === 'string' ? [read] : read)]
            const known = slugs.filter((slug) => Object.hasOwn(memories, slug))
            const unknown = slugs.filter((slug) => !Object.hasOwn(memories, slug))
            if (known.length) parts.push(inFull(known))
            if (unknown.length) parts.push(`No memory ${unknown.join(', ')}. ${indexText}`)
          }
          if (query !== undefined) {
            const found = index.length ? await searchMemories(query, memories, ctx) : undefined
            parts.push(
              !index.length
                ? indexText
                : !found
                  ? `Memory search is unavailable (it needs the classify extension and TYPESAFE_API_KEY); the index instead:\n${indexText}`
                  : found.length
                    ? inFull(found)
                    : 'No memory is about this.',
            )
          }
          if (!parts.length) parts.push(indexText)
          return { output: [{ type: 'text', text: parts.join('\n\n') }] }
        },
      }),
      defineTool({
        name: 'remember',
        deferred: true,
        description: `Change the project memory in one atomic batch. Memory is for what a future branch would get wrong without it: the user's way of working, standing decisions with their reason, lessons from real incidents, and kind 'archive' for a shelved feature's full archive entry (the archive skill); never what code, docs, git or your prompt show, one-off outcomes or tabled ideas. Limits, checked before anything is written: ${MEMORY_RULES}. One op over a limit refuses the whole batch, so count a line's characters before you send it and keep detail in the body. Ops are {op:'add', slug, kind: 'decision'|'fact'|'lesson'|'archive', line, body, source?}, {op:'update', slug, kind?, line?, body?, source?} and {op:'delete', slug}; source is \`#<conversation>/<entry>\`.`,
        parameters: obj({
          ops: arr(
            obj({
              op: strEnum(['add', 'update', 'delete']),
              slug: str({ description: 'kebab-case, at most 48 characters' }),
              kind: opt(strEnum(['decision', 'fact', 'lesson', 'archive'])),
              line: opt(
                str({ description: `The index line: one line, at most ${LINE_CHARS} characters` }),
              ),
              body: opt(
                str({
                  description: `The full memory, at most ${BODY_CHARS} characters (${ARCHIVE_BODY_CHARS} for kind archive, which stays whole); split a longer decision, fact or lesson across memories`,
                }),
              ),
              source: opt(str({ description: '#<conversation>/<entry>' })),
            }),
            { minItems: 1 },
          ),
        }),
        async execute({ ops }, api, ctx) {
          if ((await ultimateOf(host, ctx)) !== api.conversationId)
            throw new Error(
              'Only @ultimate writes project memory; tell @ultimate what to remember (message, reply: false).',
            )
          const summary = await api.commit((tx) => applyMemoryOps(tx, api.conversationId, ops), ctx)
          return { output: [{ type: 'text', text: summary }] }
        },
      }),
    ],
  })
}
