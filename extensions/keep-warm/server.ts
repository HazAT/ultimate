import { evaluateCacheWarming, getCacheWarmingDelayMs } from '@earendil-works/pi-ai'
import type { Message, Model } from '@earendil-works/pi-ai'
import { copyJson } from '@earendil-works/chord/json'
import type { Context } from '@earendil-works/chord/context'
import {
  defineExtension,
  defineTask,
  GenerationTask,
  hook,
  hookTask,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { conversationIdentity } from '../../lib/ids.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import type { ResponseReceipt } from '../conversations/summary.ts'
import { Standing } from '../subagents/api.ts'
import { PingEvent } from './refs.ts'

const TTL = 60 * 60_000
const DELAY = getCacheWarmingDelayMs(TTL)!
const IDLE_STOP = 8 * 60 * 60_000
const QUESTION = 'Cache keep-warm check from Ultimate, not from the user. Reply with just: ok'

export const hourLong = (provider: string) =>
  provider === 'claude-code' ||
  (provider === 'anthropic' && process.env.PI_CACHE_RETENTION === 'long')

const hourPriced = <T extends Model<string>>(model: T): T => {
  const write = (rates: { input: number; cacheWrite: number }) =>
    Math.max(rates.cacheWrite, rates.input * 2)
  const { cost } = model
  return {
    ...model,
    cost: {
      ...cost,
      cacheWrite: write(cost),
      ...(cost.tiers && {
        tiers: cost.tiers.map((tier) => ({ ...tier, cacheWrite: write(tier) })),
      }),
    },
  }
}

type Input = { conversation: ConversationId; answer: EntryId; at: number }
type Checkpoint = { phase: 'wait'; renewed: number }

const stop = { status: 'terminal', outcome: { status: 'completed', result: null } } as const

async function request(host: ExtensionHost, input: Input, now: number, ctx: Context) {
  const { conversation, answer } = input
  const harness = host.harness()
  if ((await harness.snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate !== conversation)
    return undefined
  if ((await harness.snapshot(LiveDoc, conversation, ctx))?.run) return undefined
  const inputAt = (await harness.snapshot(host.metadata, conversation, ctx))?.inputAt
  if (inputAt === undefined || now - inputAt > IDLE_STOP) return undefined
  const handle = (await harness.conversation(conversation, ctx))!
  const agent = await handle.agent(ctx)
  const ref = agent.model
  const model =
    ref && hourLong(ref.provider) && host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (!model) return undefined
  const view = await handle.context(ctx)
  const last = view.entries.findLast((entry) => entry.model?.[0]?.role === 'assistant')
  const message = last?.model?.[0]
  if (last?.id !== answer || message?.role !== 'assistant') return undefined
  const { input: fresh, cacheRead, cacheWrite } = message.usage
  if (
    evaluateCacheWarming(hourPriced(model), fresh + cacheRead + cacheWrite, 'idle').action ===
    'stop'
  )
    return undefined
  const identity = conversationIdentity(conversation)
  const messages: Message[] = [...view.messages]
  if (!messages.some((m) => m.role === 'user' && m.content === identity))
    messages.splice(messages[0]?.role === 'system' ? 1 : 0, 0, {
      role: 'user',
      content: identity,
      timestamp: 0,
    })
  messages.push({ role: 'user', content: QUESTION, timestamp: now })
  return { model, thinking: agent.thinkingLevel, messages }
}

function warmer(host: ExtensionHost) {
  return defineTask<Input, Checkpoint, null>({
    name: 'keep-warm.renew',
    version: 1,
    initial: (input) => ({ phase: 'wait', renewed: input.at }),
    phases: {
      wait: async (task, runtime, ctx) => {
        const { renewed } = task.state.checkpoint
        const now = runtime.now()
        if (now < renewed + DELAY)
          return runtime.sleepUntil(renewed + DELAY, { phase: 'wait', renewed }, ctx)
        const ping = now < renewed + TTL && (await request(host, task.input, now, ctx))
        if (!ping) return runtime.commit(() => stop, ctx)
        const answer = await host.modelRuntime
          .streamSimple(
            ping.model,
            { messages: ping.messages },
            {
              ...(ping.thinking && ping.thinking !== 'off' ? { reasoning: ping.thinking } : {}),
              signal: AbortSignal.any([AbortSignal.timeout(180_000), runtime.signal]),
            },
          )
          .result()
        const failed = answer.stopReason === 'error' || answer.stopReason === 'aborted'
        await runtime.commit(async (tx) => {
          await host.need(ConversationsApi).accountResponse(tx, task.input.conversation, {
            provider: answer.provider,
            model: answer.model,
            usage: copyJson(answer.usage, {
              omitUndefinedProperties: true,
            }) as ResponseReceipt['usage'],
            text: '',
            stopReason: answer.stopReason,
          })
          await host.emit(
            tx,
            PingEvent,
            failed
              ? { error: answer.errorMessage ?? answer.stopReason }
              : { read: answer.usage.cacheRead, written: answer.usage.cacheWrite },
          )
          if (failed) return stop
          return {
            status: 'sleeping',
            until: now + DELAY,
            checkpoint: { phase: 'wait', renewed: now },
          }
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

function scheduler(Warmer: ReturnType<typeof warmer>) {
  return defineTask<{ entry: EntryId }, { phase: 'schedule' }, null>({
    name: 'keep-warm.schedule',
    version: 1,
    initial: () => ({ phase: 'schedule' }),
    phases: {
      schedule: (task, runtime, ctx) =>
        runtime.commit(async (tx) => {
          const conversation = runtime.conversationId
          const { entry } = task.input
          const message = (await tx.entry(entry))?.model?.[0]
          if (
            (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate === conversation &&
            message?.role === 'assistant' &&
            hourLong(message.provider)
          )
            await tx.createTask(
              Warmer,
              { conversation, answer: entry, at: message.timestamp },
              {
                conversationId: ROOT_CONVERSATION_ID,
                ownership: { kind: 'conversation' },
                background: true,
              },
            )
          return stop
        }, ctx),
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

export default function keepWarm(host: ExtensionHost) {
  const Warmer = warmer(host)
  const Schedule = scheduler(Warmer)
  host.need(ConversationsApi)
  const schedule = hook(GenerationTask, {
    afterRun: (run) =>
      run.reason === 'answer' || run.reason === 'terminate'
        ? { tasks: [hookTask(Schedule, { entry: run.answer })] }
        : undefined,
  })
  return defineExtension({ name: 'keep-warm', tasks: [Warmer, Schedule], hooks: [schedule] })
}
