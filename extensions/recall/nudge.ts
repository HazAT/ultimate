import { defineDoc, defineTask, hookTask, LiveDoc } from '@earendil-works/pi-durable'
import type {
  EntryId,
  EntryRecord,
  GenerationHooks,
  JsonObject,
  YieldDecision,
} from '@earendil-works/pi-durable'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { ClassifyApi } from '../classify/api.ts'
import type { ClassifyQuestion } from '../classify/api.ts'
import { MessageEntry, ReplyEntry } from '../entries/api.ts'
import { NUDGE_TEXT, userTextOf } from './types.shared.ts'

export const Nudges = defineDoc<{ run?: EntryId }>({
  kind: 'recall.nudges',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

const question = {
  type: 'choice',
  instructions:
    'The user wrote userWrote to a coding agent, and the agent ended its turn with agentEnded. The agent has an answer-card tool for decisions the user must make. Does agentEnded leave the user a decision to make (choose between options, approve something, answer a question before work can go on) written as plain text instead of on an answer card? A report with no open decision, an offer the user may ignore, or a question to another agent is no.',
  criteria: {
    plain: 'The user must make a decision, and it is asked in plain text.',
    none: 'No decision is left for the user in plain text.',
  },
} satisfies ClassifyQuestion

function userInputText(entry: EntryRecord) {
  if (MessageEntry.is(entry) || ReplyEntry.is(entry))
    return entry.data.from === 'user' && entry.data.re !== undefined ? entry.data.text : undefined
  if (
    entry.kind === 'pi.user' ||
    entry.kind === 'voice.utterance' ||
    entry.kind === 'review.comments'
  )
    return userTextOf(entry)
  return undefined
}

function nudgesSetting({ recall }: JsonObject) {
  if (
    recall &&
    typeof recall === 'object' &&
    !Array.isArray(recall) &&
    typeof recall.nudges === 'boolean'
  )
    return recall.nudges
  return undefined
}

export function nudgeBehavior(host: ExtensionHost) {
  const NudgeTask = defineTask<
    { run: EntryId; userWrote: string; agentEnded: string },
    { phase: 'classify' },
    YieldDecision
  >({
    name: 'recall.nudge',
    version: 1,
    initial: () => ({ phase: 'classify' }),
    abort: async (_task, runtime, ctx) => {
      await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx)
    },
    phases: {
      classify: async (task, runtime, ctx) => {
        let nudge = false
        try {
          const memo = await runtime.memo<boolean>('nudge', ctx)
          const classify = host.want(ClassifyApi)
          if (memo !== undefined) nudge = memo
          else if (classify) {
            const { userWrote, agentEnded } = task.input
            const result = await classify.ask(
              { state: { userWrote, agentEnded }, questions: { decision: question } },
              AbortSignal.any([runtime.signal, AbortSignal.timeout(3000)]),
            )
            const answer = result.answers.decision
            nudge = await runtime.memo(
              'nudge',
              answer?.type === 'choice' && answer.probabilities.plain >= 0.9,
              ctx,
            )
          }
        } catch (error) {
          const advisoryFailureWithoutCancellation = !runtime.signal.aborted
          if (!advisoryFailureWithoutCancellation) throw error
        }
        await runtime.commit(async (tx) => {
          if (nudge) (await tx.doc(Nudges, runtime.conversationId)).run = task.input.run
          return {
            status: 'terminal',
            outcome: { status: 'completed', result: nudge ? { continue: NUDGE_TEXT } : {} },
          }
        }, ctx)
      },
    },
  })

  const onYield: GenerationHooks['onYield'] = async (answer, api, ctx) => {
    if (!host.want(ClassifyApi)) return undefined
    const id = api.conversationId
    const run = (await api.snapshot(LiveDoc, id, ctx))?.run
    if (!run?.inputs.length || run.first === undefined) return undefined
    if ((await api.snapshot(Nudges, id, ctx))?.run === run.first) return undefined
    const harness = host.harness()
    const conversation = await harness.conversation(id, ctx)
    if (!(await conversation?.agent(ctx))?.tools.some((tool) => tool.name === 'ask'))
      return undefined
    const userWrote = await harness.commit(async (tx) => {
      for (const submission of run.inputs.toReversed()) {
        const record = await tx.submission(submission)
        if (record?.type !== 'input' || record.entry === undefined) continue
        const entry = await tx.entry(record.entry)
        const text = entry && userInputText(entry)
        if (text !== undefined) return text.slice(-1500)
      }
      return undefined
    }, ctx)
    if (userWrote === undefined) return undefined
    const enabled =
      nudgesSetting(await host.projectSettings()) ??
      nudgesSetting(await readSettings(userSettingsPath(host.userHome)))
    if (enabled === false) return undefined
    const agentEnded = answer.content
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n')
      .slice(-2000)
    return {
      kind: 'tasks',
      tasks: [hookTask(NudgeTask, { run: run.first, userWrote, agentEnded })],
    }
  }

  return { NudgeTask, onYield }
}
