import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { defineDoc, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { failureOf, replayAfterAnswer, usageReceipt } from '../../lib/context-replay.ts'
import { isInput } from '../../lib/entries.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { ConversationsApi, Thread } from '../conversations/api.ts'
import { NextCountsDoc, NextDoc, NextSeenAction } from './refs.ts'
import type { NextCounts, NextPrompt } from './refs.ts'

const NOTHING = 'NONE'

export const NEXT_QUESTION = `Ultimate asks this, not the user; the exchange is not kept. What will the user most likely type next in this conversation, now that they have read your last answer? Write that message the way they write: their language, tone and usual length, on one line, under 200 characters, ready to send. Go by what they want and what is still open, not by what would be polite. Call no tools. Reply with the message alone, or with ${NOTHING} when nothing is clearly next, such as when the work is done or you are waiting on something that is not theirs.`

export const Next = defineDoc<NextPrompt>({
  kind: NextDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export const NextCount = defineDoc<NextCounts>({
  kind: NextCountsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({
    asked: 0,
    quiet: 0,
    failed: 0,
    shown: 0,
    accepted: 0,
    read: 0,
    written: 0,
    output: 0,
  }),
})

function suggestionIn(answer: AssistantMessage) {
  if (answer.stopReason !== 'stop') return undefined
  const text = answer.content
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text && !text.startsWith(NOTHING) ? text : undefined
}

export function nextTask(host: ExtensionHost) {
  const done = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
  return defineTask<{ entry: EntryId }, { phase: 'ask' }, null>({
    name: 'topics.next',
    version: 1,
    initial: () => ({ phase: 'ask' }),
    phases: {
      ask: async (task, runtime, ctx) => {
        const { entry } = task.input
        const conversation = runtime.conversationId
        const threadRoot = (await host.harness().snapshot(Thread, conversation, ctx))?.root
        const replay = await replayAfterAnswer(
          host,
          { conversation, answer: entry, threadRoot },
          ctx,
        )
        if (!replay || replay.entries.some((later) => later.id > entry && isInput(later)))
          return runtime.commit(() => done, ctx)
        const answer = await replay.ask(
          NEXT_QUESTION,
          AbortSignal.any([AbortSignal.timeout(180_000), runtime.signal]),
        )
        const failed = failureOf(answer)
        const text = suggestionIn(answer)
        await runtime.commit(async (tx) => {
          await host.need(ConversationsApi).accountResponse(tx, conversation, usageReceipt(answer))
          const counts = await tx.doc(NextCount, ROOT_CONVERSATION_ID)
          counts.asked++
          counts.read += answer.usage.cacheRead
          counts.written += answer.usage.cacheWrite + answer.usage.input
          counts.output += answer.usage.output
          if (failed) {
            counts.failed++
            counts.lastError = failed
          } else if (!text) counts.quiet++
          const next = await tx.doc(Next, conversation)
          const newer = (next.suggestion?.after ?? 0) < entry
          if (newer && text) next.suggestion = { after: entry, text }
          else if (newer) delete next.suggestion
          return done
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

export const nextSeen = implementAction(NextSeenAction, async (args, { host, by }) => {
  const { conversation, after, accepted } =
    args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  if (typeof conversation !== 'number' || typeof after !== 'number')
    throw new Error('Expected { conversation, after, accepted? }')
  if (by.source === 'agent') return { counted: false }
  return host.harness().commit(async (tx) => {
    const { suggestion } = await tx.doc(Next, conversation as ConversationId)
    if (suggestion?.after !== after) return { counted: false }
    const counts = await tx.doc(NextCount, ROOT_CONVERSATION_ID)
    const newlyShown = !suggestion.shown
    const newlyAccepted = accepted === true && !suggestion.accepted
    if (newlyShown) {
      suggestion.shown = true
      counts.shown++
    }
    if (newlyAccepted) {
      suggestion.accepted = true
      counts.accepted++
    }
    return { counted: newlyShown || newlyAccepted }
  }, BACKGROUND_CONTEXT)
})
