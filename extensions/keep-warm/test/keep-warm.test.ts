import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { Message } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import {
  configure,
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { EventFeed } from '../../../server/events.ts'
import { Metadata } from '../../../server/metadata.ts'
import { accountResponse } from '../../conversations/summary.ts'
import { Standing } from '../../subagents/api.ts'
import { readOnly } from '../../../lib/replay.ts'
import { apis, createTestExtensionHost, eventHost, openers, until } from '../../../test/helpers.ts'
import keepWarm from '../server.ts'

const MINUTE = 60_000
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function fixture(
  modelId: 'priced' | 'free' | 'fiveMinute',
  options: { provider?: 'claude-code' | 'anthropic'; ask?: boolean } = {},
) {
  const provider = options.provider ?? 'claude-code'
  vi.useFakeTimers({ toFake: ['Date'] })
  const models = createModels()
  const faux = fauxProvider({
    provider,
    models: [
      { id: 'priced', cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 10 } },
      { id: 'fiveMinute', cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 } },
      { id: 'free' },
    ],
  })
  models.setProvider(faux.provider)
  let sent: Message[] = []
  const answer: FauxResponseFactory = (transcript) => {
    sent = transcript.messages
    faux.appendResponses([answer])
    return fauxAssistantMessage('ok')
  }
  faux.setResponses(
    options.ask
      ? [fauxAssistantMessage([fauxToolCall('ask', {})], { stopReason: 'toolUse' }), answer]
      : [answer],
  )
  const registry = createRegistry()
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, context)
  await harness.root(context)
  const events = eventHost(() => harness, 'keep-warm')
  const lifecycle = openers()
  const services = apis()
  services.provided.set('conversations', { accountResponse })
  const notices: string[] = []
  const host = createTestExtensionHost({
    ...services,
    ...events,
    harness: () => harness,
    metadata: Metadata,
    modelRuntime: models,
    notice: (message: string) => void notices.push(message),
    onOpen: lifecycle.onOpen,
  })
  registry.install(keepWarm(host))
  registry.install(
    defineExtension({
      name: 'ask-test',
      tools: [
        defineTool({
          name: 'ask',
          ...readOnly,
          description: 'Ends the run and waits for the user',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
          execute: async () => ({
            output: [{ type: 'text', text: 'asked' }],
            control: { terminate: true },
          }),
        }),
      ],
    }),
  )
  const ultimate = await harness.commit(async (tx) => {
    const { id } = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, id, { model: { provider, modelId } })
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = id
    return id
  }, context)
  await lifecycle.open()
  await events.start()
  harness.resume()
  cleanups.push(async () => {
    await events.stop()
    await lifecycle.close()
    await harness.close(context)
  })
  const tasks = async () =>
    (await harness.commit((tx) => tx.scanTasks({ kind: 'keep-warm.renew' }, 100), context)).items
  return {
    calls: () => faux.state.callCount,
    sent: () => sent,
    tasks,
    advance: async (ms: number) => {
      vi.setSystemTime(Date.now() + ms)
      harness.resume()
      await harness.waitForIdle(context)
    },
    talk: async () => {
      const conversation = (await harness.conversation(ultimate, context))!
      await (
        await conversation.submit({ type: 'input', content: 'x'.repeat(400_000) }, context)
      ).wait(context)
      await conversation.waitForIdle(context)
      await harness.commit(async (tx) => {
        ;(await tx.doc(Metadata, ultimate)).inputAt = Date.now()
      }, context)
      await until(events.settled)
    },
    notices,
    pings: async () =>
      (await harness.snapshot(EventFeed, ROOT_CONVERSATION_ID, context))!.events
        .filter((event) => event.name === 'keep-warm.ping')
        .map((event) => event.data),
  }
}

it('pings @ultimate 54 minutes after its answer and again after each ping, until 8 h after the last input', async () => {
  const f = await fixture('priced')
  await f.talk()
  const calls = f.calls()
  const [task] = await f.tasks()
  expect(task.state.status).toBe('sleeping')

  await f.advance(53 * MINUTE)
  expect(f.calls()).toBe(calls)
  await f.advance(MINUTE)
  await until(async () => f.calls() === calls + 1)
  await until(async () => (await f.tasks())[0].state.status === 'sleeping')

  await f.advance(54 * MINUTE)
  await until(async () => f.calls() === calls + 2)
  expect(await f.pings()).toEqual([
    { read: expect.any(Number), written: expect.any(Number) },
    { read: expect.any(Number), written: expect.any(Number) },
  ])

  for (let hour = 0; hour < 8; hour++) await f.advance(54 * MINUTE)
  await until(async () => (await f.tasks())[0].state.status === 'terminal')
  const sent = f.calls()
  await f.advance(54 * MINUTE)
  expect(f.calls()).toBe(sent)
  expect(sent - calls).toBeLessThanOrEqual(9)
  expect(f.notices).toEqual([])
})

it('a newer answer takes over and the older task ends without pinging', async () => {
  const f = await fixture('priced')
  await f.talk()
  await f.advance(10 * MINUTE)
  await f.talk()
  const calls = f.calls()
  await f.advance(44 * MINUTE)
  await until(async () => (await f.tasks()).some((t) => t.state.status === 'terminal'))
  expect(f.calls()).toBe(calls)
  await f.advance(10 * MINUTE)
  await until(async () => f.calls() === calls + 1)
})

it('sends nothing when pi-ai finds the ping does not pay for itself', async () => {
  const f = await fixture('free')
  await f.talk()
  const calls = f.calls()
  await f.advance(54 * MINUTE)
  await until(async () => (await f.tasks())[0].state.status === 'terminal')
  expect(f.calls()).toBe(calls)
})

it('keeps the cache warm after a run ended by a terminating tool', async () => {
  const f = await fixture('priced', { ask: true })
  await f.talk()
  const calls = f.calls()
  const [task] = await f.tasks()
  expect(task.state.status).toBe('sleeping')
  await f.advance(54 * MINUTE)
  await until(async () => f.calls() === calls + 1)
  expect(f.sent().map((m) => m.role)).toEqual([
    'system',
    'user',
    'user',
    'assistant',
    'toolResult',
    'user',
  ])
  expect(f.sent().at(-1)).toMatchObject({ content: expect.stringContaining('keep-warm') })
})

it.each(['claude-code', 'anthropic'] as const)(
  'prices %s cache writes as one hour, so a 100k-token prompt is warmed',
  async (provider) => {
    vi.stubEnv('PI_CACHE_RETENTION', provider === 'anthropic' ? 'long' : '')
    const f = await fixture('fiveMinute', { provider })
    await f.talk()
    const calls = f.calls()
    await f.advance(54 * MINUTE)
    await until(async () => f.calls() === calls + 1)
    expect(f.calls()).toBe(calls + 1)
  },
)
