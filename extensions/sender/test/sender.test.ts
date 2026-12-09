import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { Context as ModelContext } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { apis, createTestExtensionHost } from '../../../test/helpers.ts'
import sender from '../server.ts'
import { SenderApi } from '../api.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

const textOf = (message: ModelContext['messages'][number]) =>
  typeof message.content === 'string'
    ? message.content
    : message.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')

it('names the writer before every message a person wrote, the same on every request', async () => {
  const models = createModels()
  const faux = fauxProvider({ tokensPerSecond: 100000 })
  models.setProvider(faux.provider)
  const requests: ModelContext['messages'][] = []
  const answer = (request: ModelContext) => {
    requests.push(structuredClone(request.messages))
    return fauxAssistantMessage('Ok')
  }
  faux.setResponses([answer, answer, answer, answer])
  const registry = createRegistry()
  const provided = apis()
  let harness: Harness
  registry.install(
    sender(
      createTestExtensionHost({
        harness: () => harness,
        implement: provided.implement,
        resource: (_key: string, create: () => unknown) => create(),
        notice: () => {},
      }),
    ),
  )
  const names = provided.want(SenderApi)!
  names.names((login) => (login === 'ada@example.com' ? 'Ada Example' : undefined))
  const storage = new MemoryStorage()
  storage.close = async () => {}
  harness = await Harness.open(storage, { models, registry }, context)
  cleanups.push(() => harness.close(context))
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' } },
  })
  harness.resume()
  const typed = (text: string, data: Record<string, string>) =>
    root.submit({ type: 'input', content: text, entry: { kind: 'pi.user', data } }, context)
  await (
    await typed('Open the preview', {
      device: 'phone chrome on android',
      login: 'ada@example.com',
      zone: 'Europe/Vienna',
    })
  ).wait(context)
  await (
    await root.submit({ type: 'input', content: 'An agent wrote this' }, context)
  ).wait(context)
  await (await typed('Yes', { device: 'desktop firefox on linux', zone: 'UTC' })).wait(context)

  const [, second, third] = requests
  const users = third.filter((message) => message.role === 'user').map(textOf)
  expect(users[0]).toMatch(
    /^\[Sender: Ada Example <ada@example\.com> · phone chrome on android · \w{3} \d{1,2} \w{3} \d{4} \d{2}:\d{2} Europe\/Vienna\]\n\nOpen the preview$/,
  )
  expect(users[1]).toBe('An agent wrote this')
  expect(users[2]).toMatch(
    /^\[Sender: this machine's browser · desktop firefox on linux · .* UTC\]\n\nYes$/,
  )
  // A request sent outside the turn (keep-warm's ping) carries the same lines, so it shares the turn's cache prefix.
  const view = await root.context(context)
  const outside = await names.attribute(root.id, view.messages.slice(0, third.length - 1), context)
  expect(outside).toEqual(third.slice(0, third.length - 1))
  // Earlier turns render the same on the next request, so the cached prompt prefix holds.
  expect(third.slice(0, second.length)).toEqual(second)
  // A source added later names only messages the model has not seen yet: earlier lines never change.
  names.names(() => 'Someone Else')
  await (
    await typed('Later', {
      device: 'desktop chrome on macos',
      login: 'ada@example.com',
      zone: 'UTC',
    })
  ).wait(context)
  const fourth = requests[3]
  expect(fourth.slice(0, third.length)).toEqual(third)
  expect(textOf(fourth.at(-1)!)).toMatch(/^\[Sender: Someone Else <ada@example\.com> · /)
  const stored = (await root.context(context)).entries.find((entry) => entry.kind === 'pi.user')
  expect(stored?.model?.[0]?.content).toBe('Open the preview')
})
