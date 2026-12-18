import { sideSession } from '../../lib/side-session.ts'
import { join } from 'node:path'
import { offsetEntryId } from '../../lib/ids.shared.ts'
import { underwayOf } from '../../lib/underway.shared.ts'
import type {
  ConversationId,
  Cursor,
  HookApi,
  JsonObject,
  TaskId,
  ToolExecutionResult,
  ToolHookCall,
  Tx,
} from '@earendil-works/pi-durable'
import { withAbortSignal } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { arr, num, obj, opt, str, unknown } from '@earendil-works/pi-schema'
import {
  CODEMODE_OPTIONS_PREFIX,
  CodemodeSandbox,
  parseCodemodeSource,
} from '@earendil-works/pi-codemode'
import { CodemodeStoreDoc, createCodemodeExtension } from '@earendil-works/pi-durable/codemode'
import type { CodemodeGlobal, CodemodeToolDetails } from '@earendil-works/pi-durable/codemode'
import {
  AgentDoc,
  InboxDoc,
  LiveDoc,
  UsageDoc,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  hook,
  ROOT_CONVERSATION_ID,
  section,
  ToolTask,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import { shortTitle } from '../../lib/title.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { apiSource, apiSummaries } from '../../lib/api-files.ts'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { ActionContext } from '../../server/actions.ts'
import { READS, readProject } from './projects.ts'
import { REMOTE_BYTES } from '../../lib/remote.ts'
import type { Read } from './projects.ts'
import { compactEntry, concludedWithOwners, id, limit, searchHit } from './history.ts'
import type { EntriesOptions, SearchOptions } from './history.ts'
import { BackgroundGroups, PendingWork } from '../coding-tools/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import type { ResponseReceipt } from '../conversations/summary.ts'
import type { SummaryModel } from '../conversations/summary-model.ts'
import { Summarized } from './refs.ts'
import type { CallSummary } from './refs.ts'
import { PendingDoc, SummaryDoc } from './api.ts'
import {
  fixedLine,
  parseSummary,
  SCRIPT_FAILED,
  SUMMARY_SYSTEM,
  summaryCalls,
  summaryInput,
} from './summary.ts'
import type { Call } from './summary.ts'
import { MAX_MODEL_CALLS, modelCallLimits } from './models.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { SQLInputValue } from 'node:sqlite'

const RetiredStore = defineDoc({
  kind: 'codemode.store',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  fork: 'asOf',
  history: 'rewindable',
  initial: (): JsonObject => ({}),
})
const StoreCopied = defineDoc({
  kind: 'codemode.store-copied',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'rewindable',
  fork: 'asOf',
  initial: (): { copied: boolean } => ({ copied: false }),
})
const KEPT_SUMMARY_LIMIT = 1000
export { SummaryDoc }
export const docs = [CodemodeStoreDoc, SummaryDoc, PendingDoc]
const terminal = { status: 'terminal', outcome: { status: 'completed', result: null } } as const

function localReads(host: ExtensionHost, context: Context) {
  const conversations = () =>
    host.harness().commit(async (tx) => {
      const items = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanConversations({}, 100, cursor)
        items.push(...page.items)
        cursor = page.next
      } while (cursor)
      return items
    }, context)
  const entries = async (conversation: unknown, options: EntriesOptions = {}) => {
    const found = await host.harness().conversation(id(conversation), context)
    if (!found) throw new Error(`Unknown conversation #${id(conversation)}`)
    const items: unknown[] = []
    let cursor: Cursor | undefined
    const count = limit(options.limit)
    do {
      const page = await found.entries(
        options.before === undefined
          ? {}
          : {
              maxEntryId: offsetEntryId(options.before, -1),
            },
        100,
        cursor,
        context,
      )
      for (const entry of page.items) {
        if (!options.kinds || options.kinds.includes(entry.kind))
          items.push(options.full ? entry : compactEntry(entry))
        if (items.length === count) return items
      }
      cursor = page.next
    } while (cursor)
    return items
  }
  const search = async (text: unknown, options: SearchOptions = {}) => {
    if (typeof text !== 'string' || !text) throw new Error('search text must be nonempty')
    const count = limit(options.limit)
    const records =
      options.conversationId === undefined
        ? await conversations()
        : [{ id: id(options.conversationId) }]
    const matches: unknown[] = []
    for (const conversation of records) {
      let cursor: Cursor | undefined
      do {
        const found = await host.harness().conversation(conversation.id, context)
        if (!found) throw new Error(`Unknown conversation #${conversation.id}`)
        const page = await found.entries({}, 100, cursor, context)
        for (const entry of page.items) {
          const hit = searchHit(entry, text, options)
          if (hit) matches.push(hit)
          if (matches.length === count) return matches
        }
        cursor = page.next
      } while (cursor)
    }
    return matches
  }
  const listed = async () => {
    const harness = host.harness()
    const graph = await harness.watchTaskGraph(context)
    await graph.stop()
    const [ui, records, groups, work] = await Promise.all([
      host.uiState(context),
      conversations(),
      harness.snapshot(BackgroundGroups, ROOT_CONVERSATION_ID, context),
      harness.snapshot(PendingWork, ROOT_CONVERSATION_ID, context),
    ])
    const live = host.conversations()
    const summaries = new Map(live.map((summary) => [summary.id, summary]))
    const underway = underwayOf(live, {
      started: groups?.started,
      pending: work?.pending,
      live: graph.value.tasks,
    })
    const done = concludedWithOwners(records, ui['ext.conversations.concluded'])
    return records.map((record) => {
      const summary = summaries.get(record.id)
      return {
        ...record,
        ...(summary && {
          title: summary.title === undefined ? undefined : shortTitle(summary.title),
          label: summary.label,
          cwd: summary.cwd,
          busy: summary.busy,
          inputAt: summary.inputAt,
        }),
        underway: underway(record.id) !== undefined,
        ...(done.has(record.id) && { concluded: true }),
      }
    })
  }
  return {
    system: () => host.system(),
    conversations: () => listed(),
    entries: ([conversation, options]) => entries(conversation, options as EntriesOptions),
    search: ([text, options]) => search(text, options as SearchOptions),
    trace: ([query]) => host.trace.query(query ?? {}),
    traceTree: ([traceId]) => {
      if (typeof traceId !== 'string' || !traceId) throw new Error('traceId must be nonempty')
      return host.trace.tree(traceId)
    },
    doc: async ([kind, conversation]) => {
      const snapshot = await host
        .harness()
        .snapshot(docToken(host, kind), id(conversation), context)
      return snapshot ?? docToken(host, kind).definition.initial()
    },
    agents: () => agentDefinitions(host),
  } satisfies Record<Read, (args: unknown[]) => unknown>
}

function docToken(host: ExtensionHost, kind: unknown) {
  const token =
    host.doc(kind as string) ??
    [AgentDoc, InboxDoc, LiveDoc, UsageDoc].find((doc) => doc.definition.kind === kind)
  if (!token) throw new Error(`Unknown conversation document: ${String(kind)}`)
  return token
}

type Helper = {
  name: string
  summary: string
  execute(args: unknown[], conversationId: ConversationId, context: Context): unknown
}

function helpers(host: ExtensionHost): Helper[] {
  const remoteMachine = (machine: unknown) => {
    if (machine !== undefined && (typeof machine !== 'string' || !machine))
      throw new Error('machine must be nonempty')
    return machine
  }
  const read =
    (op: Read, at: number): Helper['execute'] =>
    async (values, _conversation, context) => {
      const args = [...values]
      const options = args[at]
      const project =
        options && typeof options === 'object' && 'project' in options ? options.project : undefined
      if (project !== undefined) {
        if (typeof project !== 'string' || !project) throw new Error('project must be nonempty')
        const { project: _project, machine, ...rest } = options as Record<string, unknown>
        args[at] = rest
        const remote = await readProject(
          host,
          { project, machine: remoteMachine(machine) },
          op,
          args as JsonValue[],
          context.abortSignal,
        )
        if (remote) return remote.value
      }
      return localReads(host, context)[op](args)
    }
  return [
    {
      name: 'system',
      summary: '(options?) — host, process and build',
      execute: read('system', 0),
    },
    {
      name: 'projects',
      summary: '() — known projects and URLs',
      execute: () => host.projects(),
    },
    {
      name: 'uiState',
      summary: '() — root UI state',
      execute: (_args, _conversation, context) => host.uiState(context),
    },
    {
      name: 'extensions',
      summary: '() — facets, tools and load errors',
      execute: () => host.extensions(),
    },
    {
      name: 'catalogue',
      summary: '() — extension API dependencies',
      execute: () => host.catalogue(),
    },
    {
      name: 'apis',
      summary: '() — extension contract summaries',
      execute: () => apiSummaries(host.extensions()),
    },
    {
      name: 'api',
      summary: '(name) — extension contract source',
      execute: ([name]) => {
        if (typeof name !== 'string' || !name) throw new Error('name must be nonempty')
        return apiSource(host.extensions(), name)
      },
    },
    {
      name: 'trace',
      summary: '(query?) — recorded calls',
      execute: read('trace', 0),
    },
    {
      name: 'traceTree',
      summary: '(traceId, options?) — nested calls',
      execute: read('traceTree', 1),
    },
    {
      name: 'conversations',
      summary:
        '(options?) — stored conversations; busy tracks own foreground work, underway includes owned subagents and background work',
      execute: read('conversations', 0),
    },
    {
      name: 'entries',
      summary:
        "(conversationId, options?) — conversation history: an array of entries, newest first ({ id, kind, role?, tool?, text?, tools?, cost?, data? }): tool calls, results and each turn's cost included; data, when present, is a JSON string cut at 500 characters. full: true returns stored records instead, with messages under model and no text",
      execute: read('entries', 1),
    },
    {
      name: 'search',
      summary: '(text, options?) — case-sensitive history search',
      execute: read('search', 1),
    },
    {
      name: 'taskGraph',
      summary: '() — live tasks and owners',
      execute: async (_args, _conversation, context) => {
        const graph = await host.harness().watchTaskGraph(context)
        await graph.stop()
        return graph.value
      },
    },
    {
      name: 'models',
      summary: '() — model metadata',
      execute: () => host.models(),
    },
    {
      name: 'agents',
      summary: '(options?) — agent definitions and errors',
      execute: read('agents', 0),
    },
    {
      name: 'doc',
      summary: '(kind, conversationId?, options?) — conversation document',
      execute: async ([kind, conversation, options], conversationId, context) => {
        const project =
          options && typeof options === 'object' && 'project' in options
            ? options.project
            : undefined
        if (project !== undefined) {
          if (typeof project !== 'string' || !project) throw new Error('project must be nonempty')
          const args = [kind, conversation ?? ROOT_CONVERSATION_ID] as JsonValue[]
          const machine = remoteMachine((options as Record<string, unknown>).machine)
          const remote = await readProject(
            host,
            { project, machine },
            'doc',
            args,
            context.abortSignal,
          )
          if (remote) return remote.value
        }
        return localReads(host, context).doc([kind, conversation ?? conversationId])
      },
    },
  ]
}

const asJson = (value: unknown) =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as JsonValue)

export const actions = {
  async read(input: JsonValue, { host, signal }: ActionContext) {
    const { op, args } = (input ?? {}) as { op?: unknown; args?: unknown }
    if (!READS.includes(op as Read)) throw new Error(`op must be one of ${READS.join(', ')}`)
    if (args !== undefined && !Array.isArray(args)) throw new Error('args must be an array')
    const value = await localReads(host, withAbortSignal(signal, BACKGROUND_CONTEXT))[op as Read](
      args ?? [],
    )
    const result = asJson(value) ?? null
    if (Buffer.byteLength(JSON.stringify(result)) > REMOTE_BYTES)
      throw new Error('The answer is larger than 1 MiB; ask for a smaller limit')
    return result
  },
}

const DEFAULT_TIMEOUT_MS = 60_000
export function withDefaultTimeout(code: string) {
  let parsed: ReturnType<typeof parseCodemodeSource>
  try {
    parsed = parseCodemodeSource(code)
  } catch {
    return code
  }
  if (parsed.options.timeoutMs !== undefined) return code
  const options = {
    ...(parsed.options.maxOutputTokens === undefined
      ? {}
      : { max_output_tokens: parsed.options.maxOutputTokens }),
    timeout_ms: DEFAULT_TIMEOUT_MS,
  }
  const line = `${CODEMODE_OPTIONS_PREFIX} ${JSON.stringify(options)}`
  return parsed.code.startsWith('\n') ? `${line}${parsed.code}` : `${line}\n${parsed.code}`
}

function isScriptTypeError(result: ToolExecutionResult) {
  if (!result.isError) return false
  for (let index = (result.output?.length ?? 0) - 1; index >= 0; index--) {
    const item = result.output![index]
    if (item.type !== 'text' || typeof item.text !== 'string') continue
    const marker = item.text.lastIndexOf('Script error:\n')
    if (marker !== -1)
      return item.text.slice(marker + 'Script error:\n'.length).startsWith('TypeError:')
  }
  return false
}

function awaitedPromiseCombinatorSpans(code: string) {
  const spans: [number, number][] = []
  const pattern = /\bawait\s+Promise\.(?:all|allSettled|race|any)\s*\(/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code))) {
    const start = match.index + match[0].length - 1
    let depth = 1
    let index = start + 1
    while (index < code.length && depth > 0) {
      if (code[index] === '(') depth++
      else if (code[index] === ')') depth--
      index++
    }
    spans.push([start, index])
    pattern.lastIndex = index
  }
  return spans
}

function unawaitedUltimateCall(code: string, names: readonly string[]) {
  if (code.length > 50_000) return undefined
  const combinatorSpans = awaitedPromiseCombinatorSpans(code)
  const pattern = new RegExp(`\\bultimate\\.(${names.join('|')})\\s*\\(`, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code))) {
    if (combinatorSpans.some(([start, end]) => match!.index >= start && match!.index < end))
      continue
    const lineStart = code.lastIndexOf('\n', match.index - 1) + 1
    if (/(?:^|[\s;])\/\//.test(code.slice(lineStart, match.index))) continue
    const before = code.slice(Math.max(0, match.index - 40), match.index)
    if (/\bawait[\s(]+$/.test(before)) continue
    const assigned = /(?:^|[\s;,])(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*=\s*$/.exec(before)
    if (assigned) {
      const name = assigned[1].replaceAll('$', '\\$')
      if (new RegExp(`\\bawait[\\s(]+${name}\\b`).test(code)) continue
    }
    return `ultimate.${match[1]}`
  }
  return undefined
}

export function withAwaitHint(
  code: unknown,
  result: ToolExecutionResult,
  helperNames: readonly string[],
): ToolExecutionResult | undefined {
  if (typeof code !== 'string' || !isScriptTypeError(result)) return undefined
  const missed = unawaitedUltimateCall(code, helperNames)
  if (!missed) return undefined
  return {
    ...result,
    output: [
      ...(result.output ?? []),
      {
        type: 'text',
        text: `Hint: missing await on ultimate.*? All ultimate.* globals return promises (saw unawaited ${missed}()).`,
      },
    ],
  }
}

export default function codemode(host: ExtensionHost) {
  const sandbox = host.resource('codemode.sandbox', () => {
    const created = new CodemodeSandbox({ memoryLimitBytes: 256 * 1024 * 1024 })
    host.onClose(() => created.close())
    return created
  })
  const ultimateHelpers = helpers(host)
  const helperNames = ultimateHelpers.map(({ name }) => name)
  const helperCallsByTask = new Map<TaskId, Call[]>()
  const globals: CodemodeGlobal[] = ultimateHelpers.map((helper) => ({
    name: `ultimate.${helper.name}`,
    spread: true,
    execute: async (args, api, context) => {
      const values = Array.isArray(args) ? args : []
      const record = (status: string) =>
        helperCallsByTask
          .get(api.taskId)
          ?.push({ name: `ultimate.${helper.name}`, args: values, status })
      try {
        const value = asJson(await helper.execute(values, api.conversationId, context)) ?? null
        record('ok')
        return value
      } catch (error) {
        if (!context.abortSignal?.aborted) record('error')
        throw error
      }
    },
  }))
  const reference = ultimateHelpers
    .map(({ name, summary }) => `- ultimate.${name}${summary}`)
    .join('\n')
  // Pi upstream: @earendil-works/pi-durable@1.10.0 src/codemode/codemode.ts — CodemodeToolOptions.globals is @internal. Drop when Pi exports host globals for code mode.
  const pi = createCodemodeExtension({ sandbox, models: true, globals })
  const piSection = pi.sections![0]
  const actionTool = defineTool({
    name: 'action',
    description:
      "Call an extension action, as the UI does, on behalf of this conversation; ultimate.extensions() lists each extension's actions, ultimate.api(name) their arguments.",
    parameters: obj({ extension: str(), action: str(), args: opt(unknown()) }),
    structuredOutputSchema: unknown(),
    callers: ['tools'],
    replay: 'unsafe',
    async execute({ extension, action, args }, api, context) {
      const value = await host.invoke(
        extension,
        action,
        (args ?? null) as JsonValue,
        context.abortSignal!,
        api.conversationId,
      )
      return {
        output: [{ type: 'text', text: JSON.stringify(value) ?? 'null' }],
        structuredOutput: asJson(value) ?? null,
      }
    },
  })
  const sqlTool = defineTool({
    name: 'sql',
    description:
      "SQL on the live database (state.sqlite) through the harness's own connection: {query, params?} for one statement, or {statements: [{query, params?}, …]} run in one transaction that rolls back when any fails; returns the rows (a list per statement). Transaction control, ATTACH and pragmas other than schema reads (table_info, index_list, …) are refused. The running harness caches documents, conversations and tasks and does not see raw writes to them; change those with tools.setDoc or tools.action.",
    parameters: obj({
      query: opt(str()),
      params: opt(arr(unknown())),
      statements: opt(arr(obj({ query: str(), params: opt(arr(unknown())) }))),
    }),
    structuredOutputSchema: unknown(),
    callers: ['tools'],
    replay: 'unsafe',
    async execute({ query, params, statements }) {
      if ((query === undefined) === (statements === undefined))
        throw new Error('Pass query or statements, not both')
      if (statements && params !== undefined)
        throw new Error('Put params on each statement: {statements: [{query, params}]}')
      const batch = statements ?? [{ query: query!, params }]
      const results = await host.sql(
        batch.map((statement) => [statement.query, (statement.params ?? []) as SQLInputValue[]]),
      )
      const value = asJson(statements ? results : results[0]) ?? null
      return {
        output: [{ type: 'text', text: JSON.stringify(value) }],
        structuredOutput: value,
      }
    },
  })
  const setDocTool = defineTool({
    name: 'setDoc',
    description:
      'Replace a conversation document of kind (as ultimate.doc reads it) with value in one harness commit; conversationId defaults to this conversation. Returns the new value.',
    parameters: obj({ kind: str(), value: unknown(), conversationId: opt(num()) }),
    structuredOutputSchema: unknown(),
    callers: ['tools'],
    replay: 'unsafe',
    async execute({ kind, value, conversationId }, api, context) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('value must be an object')
      const written = await host.harness().commit(async (tx) => {
        const doc = await tx.doc(docToken(host, kind), id(conversationId ?? api.conversationId))
        for (const key of Object.keys(doc)) delete doc[key]
        Object.assign(doc, value)
        return asJson(doc)
      }, context)
      return {
        output: [{ type: 'text', text: JSON.stringify(written) }],
        structuredOutput: written ?? null,
      }
    },
  })
  const copyRetiredStoreOnce = (api: HookApi, context: Context) =>
    host.harness().commit(async (tx) => {
      const marker = await tx.doc(StoreCopied, api.conversationId)
      if (marker.copied) return
      marker.copied = true
      const old = await tx.doc(RetiredStore, api.conversationId)
      if (!Object.keys(old).length) return
      const store = await tx.doc(CodemodeStoreDoc, api.conversationId)
      for (const [key, value] of Object.entries(old))
        if (!Object.hasOwn(store.values, key)) store.values[key] = value
    }, context)
  const summarize = async (api: HookApi, call: ToolHookCall, result: ToolExecutionResult) => {
    const details = result.details as CodemodeToolDetails | undefined
    const helperCalls = helperCallsByTask.get(api.taskId)
    helperCallsByTask.delete(api.taskId)
    const calls = [...(helperCalls ?? []), ...summaryCalls(details?.calls ?? [])]
    const error = result.isError ? SCRIPT_FAILED : undefined
    return host.harness().commit(async (tx) => {
      const doc = await tx.doc(SummaryDoc, api.conversationId)
      const pending = await tx.doc(PendingDoc, api.conversationId)
      if (doc.calls[call.id] || pending.calls.includes(call.id)) return
      const fixed = fixedLine(calls, error, helperCalls === undefined)
      if (fixed) return recordSummaryLineAndEvent(tx, api.conversationId, call.id, fixed)
      pending.calls.push(call.id)
      await tx.createTask(
        Summary,
        { call: call.id, input: summaryInput(calls, error) },
        {
          ownership: { kind: 'conversation' },
          conversationId: api.conversationId,
          background: true,
        },
      )
    }, BACKGROUND_CONTEXT)
  }
  const Summary = defineTask<{ call: string; input: string }, { phase: 'summarize' }, null>({
    name: 'codemode.summary',
    version: 1,
    initial: () => ({ phase: 'summarize' }),
    phases: {
      summarize: async (task, runtime, ctx) => {
        const conversations = host.need(ConversationsApi)
        let response = await runtime.memo<ResponseReceipt>('response', ctx)
        let model = await runtime.memo<SummaryModel>('model', ctx)
        const requestMarkedBeforeSend = await runtime.memo<boolean>('asked', ctx)
        let summary: CallSummary | undefined
        try {
          if (!model) {
            const chosen = await conversations.summaryModel()
            if (chosen) model = await runtime.memo('model', chosen, ctx)
          }
          if (model && (response || !requestMarkedBeforeSend)) {
            if (!response) await runtime.memo('asked', true, ctx)
            response = await conversations.askSummaryModel(
              runtime.models,
              SUMMARY_SYSTEM,
              task.input.input,
              AbortSignal.any([runtime.signal, AbortSignal.timeout(60_000)]),
              {
                model,
                response,
                session: await sideSession(runtime, runtime.conversationId, ctx),
                save: (received) => runtime.memo('response', received, ctx),
              },
            )
            if (response.stopReason === 'stop') summary = parseSummary(response.text)
          }
        } catch (error) {
          if (runtime.signal.aborted) throw error
        }
        await runtime.commit(async (tx) => {
          await conversations.accountResponse(tx, runtime.conversationId, response)
          await settle(tx, runtime.conversationId, task.input.call, summary)
          return terminal
        }, ctx)
      },
    },
    abort: async (task, runtime, ctx) => {
      const response = await runtime.memo<ResponseReceipt>('response', ctx)
      await runtime.commit(async (tx) => {
        await host.need(ConversationsApi).accountResponse(tx, runtime.conversationId, response)
        await settle(tx, runtime.conversationId, task.input.call)
        return { status: 'terminal', outcome: { status: 'aborted' } } as const
      }, ctx)
    },
  })
  async function settle(tx: Tx, conversation: ConversationId, call: string, summary?: CallSummary) {
    const pending = await tx.doc(PendingDoc, conversation)
    pending.calls = pending.calls.filter((open) => open !== call)
    if (summary) await recordSummaryLineAndEvent(tx, conversation, call, summary)
  }
  async function recordSummaryLineAndEvent(
    tx: Tx,
    conversation: ConversationId,
    call: string,
    summary: CallSummary,
  ) {
    const doc = await tx.doc(SummaryDoc, conversation)
    doc.calls[call] = summary
    const ids = Object.keys(doc.calls)
    for (const old of ids.slice(0, Math.max(0, ids.length - KEPT_SUMMARY_LIMIT)))
      delete doc.calls[old]
    await host.emit(tx, Summarized, {
      conversation,
      call,
      line: summary.line,
      effect: summary.effect === true,
    })
  }
  const topLevelCodemode = (call: ToolHookCall) => call.name === 'codemode' && !call.parent
  return defineExtension({
    name: 'codemode',
    tasks: [Summary],
    tools: [
      ...pi.tools!.map((tool) =>
        tool.name === 'pi.codemode.models.classify'
          ? {
              ...tool,
              ...safeToRerun(
                'A classifier call only reads its input; a rerun bills one more call of a fraction of a cent.',
              ),
            }
          : tool,
      ),
      actionTool,
      sqlTool,
      setDocTool,
    ],
    hooks: [
      modelCallLimits(() => host.harness()),
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (!topLevelCodemode(call)) return undefined
          helperCallsByTask.set(api.taskId, [])
          await copyRetiredStoreOnce(api, context)
          const code = call.arguments.code
          return typeof code === 'string'
            ? { arguments: { ...call.arguments, code: withDefaultTimeout(code) } }
            : undefined
        },
        afterTool: async (call, result, api) => {
          if (!topLevelCodemode(call)) return undefined
          await summarize(api, call, result)
          return withAwaitHint(call.arguments.code, result, helperNames)
        },
      }),
    ],
    sections: [
      section('codemode', async (input, context) => {
        if (!input.agent.tools.some((tool) => tool.name === 'codemode')) return undefined
        const topLevel = new Set(input.agent.tools.map((tool) => tool.name))
        const scriptOnly = await piSection.render(
          {
            ...input,
            agent: {
              ...input.agent,
              callable: input.agent.callable.filter((tool) => !topLevel.has(tool.name)),
            },
          },
          context,
        )
        const inScripts = new Set(input.agent.callable.map((tool) => tool.name))
        const modelOnly = input.agent.tools
          .filter((tool) => !inScripts.has(tool.name) && tool.name !== 'codemode')
          .map((tool) => `\`${tool.name}\``)
        const objects = input.agent.tools
          .filter(
            (tool) =>
              inScripts.has(tool.name) &&
              tool.structuredOutputSchema &&
              tool.name !== 'bash' &&
              tool.name !== 'read',
          )
          .map((tool) => `\`${tool.name}\``)
        const sameTools =
          'Every other top-level tool' +
          (modelOnly.length ? ` except ${modelOnly.join(', ')}` : '') +
          ' is also `await tools.<name>(same args)` in a script. It resolves to its text output; `bash` resolves to `{output, truncated, exitCode, fullOutputPath?}` and does not reject on a nonzero exit, so check `exitCode`; `read` resolves to the text, or `{type: "image", data, mimeType}` for an image' +
          (objects.length ? `; ${objects.join(', ')} resolve to an object.` : '.')
        return [
          'Use codemode for dependent/parallel calls, filtered results or introspection; single calls use tools directly.' +
            ' Only text(), image() and return values enter context; filter to concise findings.' +
            ' Discover extension contracts with await ultimate.apis() and read one with await ultimate.api(name); act on them through await tools.action({extension, action, args}).' +
            ' A subagent started from a script runs in the background; wait for it at top level.',
          `A script makes at most ${MAX_MODEL_CALLS} models.classify/generateImages calls; its result ends with a usage line. A script resumes after a restart; keep long-run progress with store() so a later call can continue.`,
          `Globals over the whole harness (all return promises; each result is journaled):\n${reference}\nTo change any of it: \`tools.action\` calls every action the UI calls, \`tools.setDoc\` replaces a document and \`tools.sql\` runs SQL on the live database.\nFull signatures: \`${join(host.ultimateRoot, 'extensions/codemode/README.md')}\` (Introspection).`,
          sameTools,
          scriptOnly,
        ]
          .filter(Boolean)
          .join('\n\n')
      }),
    ],
  })
}
