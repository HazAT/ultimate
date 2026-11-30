import { defineTask, hookTask } from '@earendil-works/pi-durable'
import type {
  Cursor,
  EntryId,
  GenerationHooks,
  HookApi,
  JsonObject,
  Page,
  RunSummary,
  SubmissionRecord,
} from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ClassifyApi } from '../classify/api.ts'
import type { ClassifyQuestion } from '../classify/api.ts'
import { MessageEntry, ReplyEntry } from '../entries/api.ts'
import { NUDGE_TEXT, NudgeEntry, userTextOf } from './types.shared.ts'

const question = {
  type: 'choice',
  instructions:
    'The user wrote userWrote to a coding agent, and the agent ended its turn with agentEnded. The agent has an answer-card tool for decisions the user must make. Does agentEnded leave the user a decision to make (choose between options, approve something, answer a question before work can go on) written as plain text instead of on an answer card? A report with no open decision, an offer the user may ignore, or a question to another agent is no.',
  criteria: {
    plain: 'The user must make a decision, and it is asked in plain text.',
    none: 'No decision is left for the user in plain text.',
  },
} satisfies ClassifyQuestion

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

async function lastUserInput(host: ExtensionHost, api: HookApi, run: RunSummary, ctx: Context) {
  const prompts = new Map<EntryId, boolean>()
  let submissions: Page<SubmissionRecord, Cursor> | undefined
  let cursor: Cursor | undefined
  do {
    const page = await api.entries({ minEntryId: run.first, maxEntryId: run.last }, 64, cursor, ctx)
    for (const entry of page.items) {
      if (entry.input !== true || entry.conversationId !== api.conversationId) continue
      if (MessageEntry.is(entry) || ReplyEntry.is(entry)) {
        if (entry.data.from === 'user' && entry.data.re !== undefined) return entry.data.text
      } else if (entry.kind === 'voice.utterance' || entry.kind === 'review.comments') {
        return userTextOf(entry)
      } else if (entry.kind === 'pi.user') {
        while (!prompts.has(entry.id) && (!submissions || submissions.next !== undefined)) {
          submissions = await host.scanSubmissions(
            { conversationId: api.conversationId, order: 'descending' },
            64,
            submissions?.next,
            ctx,
          )
          for (const submitted of submissions.items) {
            if (
              submitted.type === 'input' &&
              submitted.entry !== undefined &&
              submitted.entry >= run.first &&
              submitted.entry <= run.last
            )
              prompts.set(
                submitted.entry,
                submitted.status === 'done' &&
                  submitted.answer === run.answer &&
                  submitted.requestId === undefined,
              )
          }
        }
        if (prompts.get(entry.id)) return userTextOf(entry)
      }
    }
    cursor = page.next
  } while (cursor !== undefined)
  return undefined
}

type NudgeInput = { answer: EntryId; userWrote: string; agentEnded: string }

export function nudgeBehavior(host: ExtensionHost) {
  const NudgeTask = defineTask<NudgeInput, { phase: 'classify' }, null>({
    name: 'recall.nudge',
    version: 1,
    initial: () => ({ phase: 'classify' }),
    phases: {
      classify: async (task, runtime, ctx) => {
        const { answer, userWrote, agentEnded } = task.input
        let nudge = await runtime.memo<boolean>('nudge', ctx)
        if (nudge === undefined) {
          let decision = false
          try {
            const result = await host
              .want(ClassifyApi)
              ?.ask(
                { state: { userWrote, agentEnded }, questions: { decision: question } },
                AbortSignal.any([runtime.signal, AbortSignal.timeout(3000)]),
              )
            const verdict = result?.answers.decision
            decision = verdict?.type === 'choice' && verdict.probabilities.plain >= 0.9
          } catch (error) {
            if (runtime.signal.aborted) throw error
          }
          nudge = await runtime.memo('nudge', decision, ctx)
        }
        const conversation = nudge
          ? (await runtime.conversation(runtime.conversationId, ctx))!
          : undefined
        await runtime.commit(async (tx) => {
          if (conversation)
            await conversation.admit(tx, {
              type: 'input',
              requestId: `recall-nudge:${answer}`,
              content: NUDGE_TEXT,
              entry: { kind: NudgeEntry.kind, data: { answer } },
              whenBusy: 'followUp',
            })
          return { status: 'terminal', outcome: { status: 'completed', result: null } }
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  const afterRun: GenerationHooks['afterRun'] = async (run, api, ctx) => {
    if (run.reason !== 'answer' || run.first === run.answer || !host.want(ClassifyApi))
      return undefined
    const conversation = await host.harness().conversation(api.conversationId, ctx)
    if (!(await conversation?.agent(ctx))?.tools.some((tool) => tool.name === 'ask'))
      return undefined
    const enabled =
      nudgesSetting(await host.projectSettings()) ??
      nudgesSetting(await readSettings(userSettingsPath(host.userHome)))
    if (enabled === false) return undefined
    const userWrote = await lastUserInput(host, api, run, ctx)
    if (userWrote === undefined) return undefined
    const answer = (await api.entry(run.answer, ctx))?.model?.find(
      (message) => message.role === 'assistant',
    )
    if (!answer) return undefined
    const agentEnded = answer.content
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n')
      .slice(-2000)
    return {
      tasks: [
        hookTask(NudgeTask, { answer: run.answer, userWrote: userWrote.slice(-1500), agentEnded }),
      ],
    }
  }
  return { NudgeTask, afterRun }
}
