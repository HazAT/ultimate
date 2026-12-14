import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  configure,
  createRegistry,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { EventFeed } from '../../../server/events.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Answered } from '../../conversations/api.ts'
import { accountResponse } from '../../conversations/summary.ts'
import { Standing } from '../../subagents/api.ts'
import { apis, createTestExtensionHost, eventHost, openers, until } from '../../../test/helpers.ts'
import { GITHUB_COPILOT_MODELS } from '@earendil-works/pi-ai/providers/github-copilot.models'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import keepWarm, { hourCache, hourLong } from '../server.ts'

const MINUTE = 60_000
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
  vi.useRealTimers()
})

async function fixture(modelId: 'priced' | 'free') {
  vi.useFakeTimers({ toFake: ['Date'] })
  const models = createModels()
  const faux = fauxProvider({
    provider: 'claude-code',
    models: [
      { id: 'priced', cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 10 } },
      { id: 'free' },
    ],
  })
  models.setProvider(faux.provider)
  const answer = () => {
    faux.appendResponses([answer])
    return fauxAssistantMessage('ok')
  }
  faux.setResponses([answer])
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
    modelRuntime: Object.assign(models, { registerProvider() {}, unregisterProvider() {} }),
    notice: (message: string) => void notices.push(message),
    onOpen: lifecycle.onOpen,
    onClose: async () => {},
    resource: <T>(_key: string, create: () => T) => create(),
  })
  registry.install(keepWarm(host))
  const ultimate = await harness.commit(async (tx) => {
    const { id } = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, id, { model: { provider: 'claude-code', modelId } })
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
      const { entries } = await conversation.context(context)
      const entry = entries.findLast((e) => e.model?.[0]?.role === 'assistant')!.id
      await harness.commit(async (tx) => {
        ;(await tx.doc(Metadata, ultimate)).inputAt = Date.now()
        await host.emit(tx, Answered, { conversation: ultimate, entry })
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

it('Claude on github-copilot caches for an hour, measured to read after 10 idle minutes where 5-minute caches rewrite', async () => {
  const model = GITHUB_COPILOT_MODELS['claude-opus-5.5']
  const sent = async (cacheRetention?: 'none') => {
    let payload = ''
    await hourCache(anthropicMessagesApi())(
      model,
      normalizeContext({ messages: [{ role: 'user', content: 'hi', timestamp: 0 }] }),
      {
        apiKey: 'test',
        ...(cacheRetention ? { cacheRetention } : {}),
        onPayload: (body) => void (payload = JSON.stringify(body)),
        fetch: () => Promise.reject(new Error('offline')),
      },
    ).result()
    return payload.match(/"cache_control":\{[^}]*\}/g)
  }
  expect(await sent()).toContain('"cache_control":{"type":"ephemeral","ttl":"1h"}')
  expect(await sent('none')).toBeNull()
  expect(hourLong('github-copilot', model.api)).toBe(true)
  expect(hourLong('github-copilot', 'openai-responses')).toBe(false)
})
