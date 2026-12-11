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
import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { arr, lit, map, obj, opt, str, union, unknown, unsafe } from '@earendil-works/pi-schema'
import type { Static } from '@earendil-works/pi-schema'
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
import { MessageSent, MessagesApi } from '../messages/api.ts'
import type { MessagesService } from '../messages/api.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { gather } from './gather.ts'
import type { BlindInput, IntentBrief } from './gather.ts'
import {
  ParentOriginsAction,
  RepairAction,
  ScriptsDoc,
  Verified,
  VerifiedAction,
  VerifyFailed,
} from './refs.ts'
import type { ShowMeScript, ShowMeStep } from './refs.ts'

type Target = { conversation: ConversationId; message: number }
type Attempt = Target & {
  source:
    | { intent: string; askEntry: EntryId }
    | { steps: ShowMeStep[]; step: number; reason: string }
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
  {
    minItems: 1,
    description: 'Walkthrough steps; required unless reporting { found: false, stuck }.',
  },
)

const saveParameters = obj({
  steps: opt(steps),
  report: opt(
    str({
      minLength: 1,
      description: 'Anything else that does not work; ends this recording with nothing shown.',
    }),
  ),
  found: opt(
    lit(false, {
      description: 'Set to false with stuck when you cannot use the feature.',
    }),
  ),
  stuck: opt(
    str({
      minLength: 1,
      description: 'Required when found is false: why you cannot use the feature.',
    }),
  ),
})

function parseShowMeSave(result: Static<typeof saveParameters>): {
  steps: ShowMeStep[] | undefined
  report: string | undefined
} {
  if (result.found === false) {
    if (result.stuck === undefined)
      throw new Error(
        'showme_save with found: false requires stuck describing why you cannot use the feature.',
      )
    if (result.report !== undefined)
      throw new Error(
        'showme_save does not accept report with found: false; put the reason in stuck.',
      )
    return { steps: result.steps, report: result.stuck }
  }
  if (result.stuck !== undefined)
    throw new Error(
      'showme_save requires found: false when stuck is set; pass { found: false, stuck } or omit stuck.',
    )
  if (result.steps === undefined)
    throw new Error('showme_save requires steps unless reporting { found: false, stuck }.')
  return { steps: result.steps, report: result.report }
}

function saveTool(host: ExtensionHost) {
  return defineTool({
    name: 'showme_save',
    deferred: true,
    callers: ['model'],
    ...safeToRerun(
      'A save is keyed by its call id: a rerun finds its own candidate or report and sends its report once.',
    ),
    description:
      'Save a candidate walkthrough {steps:[{say,do?,expect?}], report?} by visible labels, then verify it with the browser call the result names; only a passing replay is shown. {found:false,stuck} reports to the branch that you cannot use the feature. report: anything else that does not work; it goes to the branch to fix and ends this recording with nothing shown.',
    parameters: saveParameters,
    async execute(result, api, ctx) {
      const { steps: candidateSteps, report } = parseShowMeSave(result)
      for (const step of candidateSteps ?? []) {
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
      const verify = api.callId
      const { conversation, message } = await api.commit(async (tx) => {
        const claim = await tx.doc(SaveTarget, api.conversationId)
        if (!claim.target) throw new Error('Only the active ShowMe recorder may save; stop here.')
        const target = { ...claim.target }
        const script = (await tx.doc(Scripts, target.conversation))[target.message]
        if (claim.savedBy === api.callId) return target
        if (script.status !== 'recording' && script.status !== 'repairing')
          throw new Error('This walkthrough is already verified or reported; stop here.')
        if (report) {
          script.status = 'reported'
          script.reported = report
          delete script.steps
          delete script.candidate
          delete script.verify
        } else {
          script.candidate = candidateSteps
          script.verify = verify
          delete script.failed
        }
        claim.savedBy = api.callId
        return target
      }, ctx)
      if (report)
        await tell(
          host,
          api.conversationId,
          conversation,
          message,
          report,
          `showme:${api.callId}`,
          ctx,
        )
      if (report)
        return {
          output: [
            {
              type: 'text',
              text: 'Reported to the branch, which fixes it before the user sees a walkthrough. Stop here.',
            },
          ],
        }
      const url = new URL(host.system().process.url)
      url.searchParams.set('showme', `${conversation}:${message}`)
      url.searchParams.set('verify', verify)
      const call = {
        url: url.href,
        steps: [{ until: { event: Verified.name, where: { verify } }, timeoutMs: 120_000 }],
        screenshot: false,
      }
      return {
        output: [
          {
            type: 'text',
            text: `Saved as a candidate; nobody sees it yet. Verify it now with exactly this browser call, which replays your steps with the real player on the preview: ${JSON.stringify(call)}. If it fails, the result names the step and the reason: fix the route and save again. Stop once it passes.`,
          },
        ],
      }
    },
  })
}

async function tell(
  host: ExtensionHost,
  from: ConversationId,
  branch: ConversationId,
  message: number,
  problem: string,
  requestId: string,
  ctx: Parameters<MessagesService['send']>[3],
) {
  await host.need(MessagesApi).send(
    from,
    {
      to: `#${branch}`,
      text: `ShowMe, preparing the walkthrough for your question #${message} on its preview, found something that does not work. Fix it before the user sees it: ${problem}`,
      reply: false,
    },
    requestId,
    ctx,
  )
}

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
    source: string,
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
      source,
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
      !('quotedInBrief' in result) ||
      !Array.isArray(result.quotedInBrief) ||
      !result.quotedInBrief.every((words) => typeof words === 'string') ||
      !('question' in result) ||
      typeof result.question !== 'string' ||
      !result.question.trim()
    )
      throw new Error(noBrief)
    return {
      brief: result.brief.trim(),
      quotedInBrief: result.quotedInBrief,
      question: result.question.trim(),
    }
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
                  { message, entry: source.askEntry },
                  source.intent,
                  previewUrl,
                  (material) => rewrite(material, brief.instructions, runtime.signal),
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
      settle: async ({ input, id, state: { checkpoint } }, runtime, ctx) => {
        const script = (await runtime.snapshot(Scripts, input.conversation, ctx))?.[input.message]
        const unverified =
          script && (script.status === 'recording' || script.status === 'repairing')
        const reason = script?.failed
          ? `its last replay broke at step ${script.failed.step + 1}: ${script.failed.reason}`
          : 'it ended without a walkthrough that passed a replay'
        if (unverified)
          await tell(
            host,
            checkpoint.child,
            input.conversation,
            input.message,
            `ShowMe could not make a walkthrough work: ${reason}.`,
            `showme:${id}:settle`,
            ctx,
          )
        return runtime.commit(async (tx) => {
          await failed(
            tx,
            input,
            `ShowMe could not make a walkthrough work: ${reason}.`,
            checkpoint.child,
          )
          return completed
        }, ctx)
      },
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
  if (child !== undefined) delete (await tx.doc(SaveTarget, child)).target
  const script = (await tx.doc(Scripts, conversation))[message]
  if (script.status !== 'recording' && script.status !== 'repairing') return
  script.status = 'reported'
  script.reported = reason
  delete script.steps
  delete script.candidate
  delete script.verify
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
      scripts[message] = { status: 'recording', previewUrl: preview.url }
      await tx.createTask(
        task,
        { conversation: from, message, source: { intent: branch.intent, askEntry: event.id } },
        taskOwner(from),
      )
    },
    { from: 'now' },
  )
  return defineExtension({ name: 'showme', tasks: [task], tools: [saveTool(host)] })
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
      if (script?.status !== 'ready' || !script.steps?.[step])
        throw new Error('Repair needs a ready ShowMe walkthrough and a step within it.')
      await requireRecordedPreview(host, branch, script.previewUrl)
      script.status = 'repairing'
      delete script.changed
      await tx.createTask(
        task,
        { conversation: branch, message, source: { steps: script.steps, step, reason } },
        taskOwner(branch),
      )
      return { started: true }
    }, context)
  }),
  verified: implementAction(VerifiedAction, async (args, { host }) => {
    const { conversation, message, verify, ok, step, reason } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      typeof conversation !== 'number' ||
      typeof message !== 'number' ||
      typeof verify !== 'string' ||
      typeof ok !== 'boolean' ||
      (!ok && (typeof step !== 'number' || typeof reason !== 'string'))
    )
      throw new Error('Expected { conversation, message, verify, ok, step?, reason? }.')
    const branch = parseConversationId(conversation)
    await host.harness().commit(async (tx) => {
      const script = (await tx.doc(Scripts, branch))[message]
      if (!script || script.verify !== verify || !script.candidate)
        throw new Error('This verification replay is not the current one; save and verify again.')
      if (!ok) {
        const failure = { step: Number(step), reason: String(reason) }
        script.failed = failure
        await host.emit(tx, VerifyFailed, { verify, ...failure })
        return
      }
      const repaired = script.status === 'repairing'
      script.changed = repaired && !isDeepStrictEqual(script.steps, script.candidate)
      if (!script.changed) delete script.changed
      script.steps = script.candidate
      script.status = 'ready'
      delete script.candidate
      delete script.verify
      delete script.failed
      await host.emit(tx, Verified, { verify })
    }, context)
    return {}
  }),
}
