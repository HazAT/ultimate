import { defineDoc, LiveDoc } from '@earendil-works/pi-durable'
import type { EntryId, EntryRecord, GenerationHooks, JsonObject } from '@earendil-works/pi-durable'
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

function userInputText(entry: EntryRecord, requestId: string | undefined) {
  if (MessageEntry.is(entry) || ReplyEntry.is(entry))
    return entry.data.from === 'user' && entry.data.re !== undefined ? entry.data.text : undefined
  if (
    (entry.kind === 'pi.user' && requestId === undefined) ||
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

export function nudgeBehavior(host: ExtensionHost): GenerationHooks['onYield'] {
  return async (answer, api, ctx) => {
    const classify = host.want(ClassifyApi)
    if (!classify) return undefined
    const id = api.conversationId
    const run = (await api.snapshot(LiveDoc, id, ctx))?.run
    const first = run?.first
    if (!run?.inputs.length || first === undefined) return undefined
    const key = `nudge:${first}`
    const memo = await api.memo<boolean>(key, ctx)
    if (memo === false) return undefined
    const harness = host.harness()
    if (memo === undefined) {
      if ((await api.snapshot(Nudges, id, ctx))?.run === first) return undefined
      const conversation = await harness.conversation(id, ctx)
      if (!(await conversation?.agent(ctx))?.tools.some((tool) => tool.name === 'ask'))
        return undefined
      const userWrote = await harness.commit(async (tx) => {
        for (const submission of run.inputs.toReversed()) {
          const record = await tx.submission(submission)
          if (record?.type !== 'input' || record.entry === undefined) continue
          const entry = await tx.entry(record.entry)
          const text = entry && userInputText(entry, record.requestId)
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
      const timeout = AbortSignal.timeout(3000)
      const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, timeout]) : timeout
      let nudge = false
      try {
        const result = await classify.ask(
          { state: { userWrote, agentEnded }, questions: { decision: question } },
          signal,
        )
        const decision = result.answers.decision
        nudge = decision?.type === 'choice' && decision.probabilities.plain >= 0.9
      } catch (error) {
        if (ctx.abortSignal?.aborted) throw error
      }
      if (!(await api.memo(key, nudge, ctx))) return undefined
    }
    await harness.commit(async (tx) => {
      ;(await tx.doc(Nudges, id)).run = first
    }, ctx)
    return { kind: 'continue', continue: NUDGE_TEXT }
  }
}
