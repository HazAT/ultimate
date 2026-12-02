import { isDeepStrictEqual } from 'node:util'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import {
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { arr, lit, map, obj, opt, str, union, unknown, unsafe } from '@earendil-works/pi-schema'
import { agentDefinitions, hostDefault } from '../../lib/agents.ts'
import { implementAction } from '../../lib/actions.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { submitAndSleep } from '../../lib/settled.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { InstanceApi } from '../instance/api.ts'
import { Branch } from '../lineage/api.ts'
import { MessageSent } from '../messages/api.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { gather } from './gather.ts'
import type { BlindInput, IntentBrief } from './gather.ts'
import { ParentOriginsAction, RepairAction, ScriptsDoc } from './refs.ts'
import type { ShowMeScript, ShowMeStep } from './refs.ts'

type Target = { conversation: ConversationId; message: number }
type Attempt = Target & {
  source: { intent: string } | { steps: ShowMeStep[]; step: number; reason: string }
}

export const Scripts = defineDoc<Record<number, ShowMeScript>>({
  kind: ScriptsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

const BlindInputs = defineDoc<Record<number, BlindInput>>({
  kind: 'showme.inputs',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

const SaveTarget = defineDoc<{ target?: Target; savedBy?: string }>({
  kind: 'showme.save-target',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export const docs = [Scripts]

const text = () => str({ minLength: 1 })
const json = () => unsafe<JsonValue>(unknown())
const steps = arr(
  obj({
    say: text(),
    do: opt(
      union([
        obj({
          label: text(),
          kind: opt(text()),
          row: opt(text()),
          action: text(),
          args: opt(arr(json())),
        }),
        obj({ send: text() }),
      ]),
    ),
    expect: opt(obj({ label: text(), is: opt(map(json())) })),
  }),
  { minItems: 1 },
)

const save = defineTool({
  name: 'showme_save',
  deferred: true,
  callers: ['model'],
  ...safeToRerun(
    'Saving and consuming the one-use target commit together; a rerun of that call sees its receipt.',
  ),
  description:
    'Save the walkthrough: {steps:[{say,do?,expect?}]} by visible labels, or {found:false,stuck,steps?} when you cannot use the feature.',
  parameters: union([obj({ steps }), obj({ found: lit(false), stuck: text(), steps: opt(steps) })]),
  async execute(result, api, ctx) {
    for (const step of result.steps ?? []) {
      const target = step.do && 'label' in step.do ? step.do : undefined
      if (
        [target?.label, target?.row, step.expect?.label].some((label) =>
          /^c\d+$/.test(label?.trim() ?? ''),
        )
      )
        throw new Error(
          'Replace browser refs like c12 with the visible label and, if needed, kind and row text.',
        )
    }
    await api.commit(async (tx) => {
      const claim = await tx.doc(SaveTarget, api.conversationId)
      if (claim.savedBy === api.callId) return
      if (!claim.target)
        throw new Error(
          'Only the active ShowMe recorder may save, once; use repair to change a saved script.',
        )
      const { conversation, message } = claim.target
      const scripts = await tx.doc(Scripts, conversation)
      const { previewUrl, previewTailnet, broken, steps: previous } = scripts[message]
      const preview = { previewUrl, ...(previewTailnet ? { previewTailnet } : {}) }
      scripts[message] =
        'found' in result
          ? broken
            ? {
                ...preview,
                status: 'broken',
                steps: previous,
                broken: { step: broken.step, reason: result.stuck },
              }
            : { ...preview, status: 'stuck', ...result }
          : {
              ...preview,
              status: 'ready',
              steps: result.steps,
              ...(broken && !isDeepStrictEqual(previous, result.steps) ? { changed: true } : {}),
            }
      claim.savedBy = api.callId
      delete claim.target
    }, ctx)
    return { output: [{ type: 'text', text: 'Saved.' }] }
  },
})

const completed = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
const tools = ['browser', 'showme_save']
const recordings = new WeakMap<ExtensionHost, ReturnType<typeof recorder>>()

async function requireRecordedPreview(
  host: ExtensionHost,
  conversation: ConversationId,
  previewUrl: string,
) {
  const running = await host.want(InstanceApi)?.running()
  if (
    !running?.some(
      (preview) => preview.conversationId === conversation && preview.url === previewUrl,
    )
  )
    throw new Error(
      'The preview stopped. Start a new preview and ask a new question to record again.',
    )
}

function recorder(host: ExtensionHost) {
  const conversations = host.need(ConversationsApi)
  const children = host.need(SubagentsApi)
  const rewrite = async (
    intent: string,
    instructions: string,
    signal: AbortSignal,
  ): Promise<IntentBrief> => {
    const model = await conversations.summaryModel()
    if (!model)
      throw new Error(
        'Choose an available summary model in Settings to let ShowMe rewrite the brief.',
      )
    const response = await conversations.askSummaryModel(
      host.modelRuntime,
      instructions,
      intent,
      signal,
      { model },
    )
    const noBrief = 'The summary model did not return a brief; check the summary model in Settings.'
    if (response.stopReason !== 'stop') throw new Error(noBrief)
    let result: unknown
    try {
      result = JSON.parse(response.text)
    } catch (error) {
      throw new Error(noBrief, { cause: error })
    }
    if (
      !result ||
      typeof result !== 'object' ||
      !('brief' in result) ||
      typeof result.brief !== 'string' ||
      !result.brief.trim() ||
      !('userInputs' in result) ||
      !Array.isArray(result.userInputs) ||
      !result.userInputs.every((words) => typeof words === 'string')
    )
      throw new Error(noBrief)
    return { brief: result.brief.trim(), userInputs: result.userInputs }
  }
  const task = defineTask<
    Attempt,
    | { phase: 'create' }
    | { phase: 'submit'; child: ConversationId }
    | { phase: 'settle'; child: ConversationId },
    null
  >({
    name: 'showme.record',
    version: 1,
    initial: () => ({ phase: 'create' }),
    phases: {
      create: async ({ input: attempt, id }, runtime, ctx) => {
        try {
          const { conversation, message, source } = attempt
          const definitions = (await agentDefinitions(host)).definitions
          const definition = definitions.find(({ name }) => name === 'showme')
          const brief = definitions.find(({ name }) => name === 'showme-brief')
          if (!definition || !brief)
            throw new Error('Restore the ShowMe agent definitions to record a walkthrough.')
          const root = (await host.harness().conversation(ROOT_CONVERSATION_ID, ctx))!
          const parent = await root.agent(ctx)
          const parentAgent = {
            ...parent,
            ...(await hostDefault(host)),
            tools: parent.tools.filter(({ name }) => tools.includes(name)),
            deferred: parent.deferred.filter(({ name }) => tools.includes(name)),
            callable: [],
          }
          if (
            !tools.every((name) =>
              [...parentAgent.tools, ...parentAgent.deferred].some((tool) => tool.name === name),
            )
          )
            throw new Error('Enable browser and ShowMe to record a walkthrough.')
          const { previewUrl } = (await runtime.snapshot(Scripts, conversation, ctx))![message]
          await requireRecordedPreview(host, conversation, previewUrl)
          const input =
            'intent' in source
              ? await gather(
                  host,
                  conversation,
                  message,
                  source.intent,
                  previewUrl,
                  (intent) => rewrite(intent, brief.instructions, runtime.signal),
                  ctx,
                )
              : undefined
          await runtime.commit(async (tx) => {
            const child = await children.createChild(tx, {
              owner: { kind: 'task', taskId: id },
              definition,
              parentAgent,
              modelRuntime: host.modelRuntime,
              metadata: host.metadata,
              label: 'showme',
              title: 'ShowMe',
              cwd: host.projectRoot,
              excludeExtensions: parent.extensions.flatMap(({ name }) =>
                name === 'browser' || name === 'showme' ? [] : [name],
              ),
            })
            ;(await tx.doc(SaveTarget, child.id)).target = { conversation, message }
            if (input) (await tx.doc(BlindInputs, conversation))[message] = input
            return { status: 'running', checkpoint: { phase: 'submit', child: child.id } }
          }, ctx)
        } catch (error) {
          runtime.signal.throwIfAborted()
          await runtime.commit(async (tx) => {
            await failed(tx, attempt, error instanceof Error ? error.message : String(error))
            return completed
          }, ctx)
        }
      },
      submit: async ({ input: attempt, id, state: { checkpoint } }, runtime, ctx) => {
        const { child } = checkpoint
        try {
          const input = (await runtime.snapshot(BlindInputs, attempt.conversation, ctx))?.[
            attempt.message
          ]
          if (!input)
            throw new Error(
              'The original ShowMe brief is missing; ask a new question to record again.',
            )
          await submitAndSleep(
            runtime,
            (await runtime.conversation(child, ctx))!,
            {
              type: 'input',
              content: JSON.stringify(
                'intent' in attempt.source ? input : { ...input, repair: attempt.source },
              ),
              requestId: `showme:${id}`,
            },
            { phase: 'settle', child },
            ctx,
          )
        } catch (error) {
          runtime.signal.throwIfAborted()
          await runtime.commit(async (tx) => {
            await failed(tx, attempt, error instanceof Error ? error.message : String(error), child)
            return completed
          }, ctx)
        }
      },
      settle: ({ input, state: { checkpoint } }, runtime, ctx) =>
        runtime.commit(async (tx) => {
          await failed(
            tx,
            input,
            'ShowMe ended without saving a script. Check its conversation and ask a new question to record again.',
            checkpoint.child,
          )
          return completed
        }, ctx),
    },
    abort: ({ input, state: { checkpoint } }, runtime, ctx) =>
      runtime.commit(async (tx) => {
        await failed(
          tx,
          input,
          'ShowMe was stopped. Ask a new question to record again.',
          'child' in checkpoint ? checkpoint.child : undefined,
        )
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, ctx),
  })
  return task
}

async function failed(
  tx: Tx,
  { conversation, message }: Target,
  reason: string,
  child?: ConversationId,
) {
  if (child !== undefined) {
    const claim = await tx.doc(SaveTarget, child)
    if (!claim.target) return
    delete claim.target
  }
  const script = (await tx.doc(Scripts, conversation))[message]
  if (script.status === 'repairing' && script.broken) {
    script.status = 'broken'
    script.broken.reason = reason
  } else {
    script.status = 'stuck'
    script.stuck = reason
  }
}

const taskOwner = (conversationId: ConversationId) => ({
  ownership: { kind: 'conversation' as const },
  conversationId,
  background: true,
})

export default function showme(host: ExtensionHost) {
  const task = recorder(host)
  recordings.set(host, task)
  host.want(InstanceApi)
  host.react(
    'record',
    [MessageSent],
    async (tx, event) => {
      const { message, from, to, reply } = event.data
      if (to !== 'user' || !reply || typeof from !== 'number') return
      const branch = (await tx.doc(Branch, from)).branch
      if (!branch) return
      const scripts = await tx.doc(Scripts, from)
      if (scripts[message]) return
      const preview = (await host.want(InstanceApi)?.running())?.find(
        (item) => item.conversationId === from,
      )
      if (!preview) return
      scripts[message] = {
        status: 'recording',
        previewUrl: preview.url,
        ...(preview.tailnet ? { previewTailnet: preview.tailnet } : {}),
      }
      await tx.createTask(
        task,
        { conversation: from, message, source: { intent: branch.intent } },
        taskOwner(from),
      )
    },
    { from: 'now' },
  )
  return defineExtension({ name: 'showme', tasks: [task], tools: [save] })
}

export const actions = {
  parentOrigins: implementAction(
    ParentOriginsAction,
    async () => JSON.parse(process.env.ULTIMATE_PREVIEW_PARENT_ORIGINS ?? '[]') as string[],
  ),
  repair: implementAction(RepairAction, async (args, { host }) => {
    const { conversation, message, step, reason } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      typeof conversation !== 'number' ||
      !Number.isSafeInteger(conversation) ||
      conversation < 1 ||
      typeof message !== 'number' ||
      !Number.isSafeInteger(message) ||
      message < 1 ||
      typeof step !== 'number' ||
      !Number.isSafeInteger(step) ||
      step < 0 ||
      typeof reason !== 'string' ||
      !reason.trim()
    )
      throw new Error(
        'Expected { conversation, message, step, reason } with a zero-based step number.',
      )
    const branch = parseConversationId(conversation)
    const task = recordings.get(host)!
    return host.harness().commit(async (tx) => {
      const script = (await tx.doc(Scripts, branch))[message]
      if (script?.status === 'repairing') return { started: false }
      if ((script?.status !== 'ready' && script?.status !== 'broken') || !script.steps?.[step])
        throw new Error('Repair needs an existing ShowMe script and a step within it.')
      await requireRecordedPreview(host, branch, script.previewUrl)
      script.status = 'repairing'
      script.broken = { step, reason }
      delete script.changed
      await tx.createTask(
        task,
        { conversation: branch, message, source: { steps: script.steps, step, reason } },
        taskOwner(branch),
      )
      return { started: true }
    }, context)
  }),
}
