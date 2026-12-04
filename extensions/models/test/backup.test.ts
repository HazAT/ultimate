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
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import models from '../server.ts'
import { Limits } from '../backup.ts'
import { Family } from '../api.ts'
import { writeFamilies } from '../../../lib/families-settings.ts'
import { saveFamilies } from '../families.ts'
import { readFamilies } from '../../../lib/families-settings.ts'
import { apis, createTestExtensionHost, openers, removeTemps, temp } from '../../../test/helpers.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const close of cleanups.splice(0)) await close()
  await removeTemps()
})

const HOUR = 60 * 60_000
const primary = { provider: 'faux', modelId: 'faux-1' }
const backup = { provider: 'spare', modelId: 'spare-1' }

async function fixture() {
  vi.useFakeTimers({ toFake: ['Date'], now: 10 * HOUR })
  const now = () => Date.now()
  const catalog = createModels()
  for (const provider of [
    fauxProvider(),
    fauxProvider({ provider: 'spare', api: 'spare', models: [{ id: 'spare-1' }] }),
  ]) {
    catalog.setProvider(provider.provider)
    provider.setResponses([
      function answer() {
        provider.appendResponses([answer])
        return fauxAssistantMessage('ok')
      },
    ])
  }
  const userHome = await temp('ultimate-backup-')
  await writeFamilies(userHome, userHome, {
    families: { cloud: { model: 'faux/faux-1', backup: 'spare/spare-1' } },
  })
  const registry = createRegistry()
  const storage = new MemoryStorage()
  const harness = await Harness.open(
    storage,
    { models: catalog, registry, now, settings: { retry: { maxRetries: 0 } } },
    context,
  )
  const services = apis()
  const lifecycle = openers()
  const host = createTestExtensionHost({
    ...services,
    harness: () => harness,
    userHome,
    projectRoot: userHome,
    onOpen: lifecycle.onOpen,
    onClose: () => {},
    resource: <T>(_key: string, create: () => T) => create(),
    modelRuntime: {
      getAvailableSnapshot: () => catalog.getModels(),
      getModel: (provider: string, id: string) => catalog.getModel(provider, id),
      getProvider: (provider: string) => catalog.getProvider(provider),
    },
  })
  registry.install(models(host))
  await harness.root(context, { agent: { model: primary } })
  await lifecycle.open()
  cleanups.push(() => harness.close(context))
  const conversation = await harness.commit(async (tx) => {
    const id = (await tx.createConversation({ ownership: { kind: 'ownerless' } })).id
    await configure(tx, id, { model: primary })
    ;(await tx.doc(Family, id)).name = 'cloud'
    return id
  }, context)
  const ask = async (id: ConversationId, text: string) =>
    (await harness.conversation(id, context))!
      .submit({ type: 'input', content: text }, context)
      .then((submission) => submission.wait(context))
  const limit = (marked: boolean) =>
    harness.commit(async (tx) => {
      const limits = await tx.doc(Limits, ROOT_CONVERSATION_ID)
      if (marked) limits.providers.faux = { since: now(), error: 'weekly', model: 'faux/faux-1' }
      else delete limits.providers.faux
    }, context)
  const model = async (id: ConversationId) =>
    (await (await harness.conversation(id, context))!.agent(context)).model
  const fallbacks = async (id: ConversationId) =>
    (
      await harness.commit(
        (tx) => tx.scanEntries({ conversationId: id, order: 'ascending' }, 500),
        context,
      )
    ).items
      .filter((entry) => entry.kind === 'models.fallback')
      .map((entry) => entry.data)
  return {
    conversation,
    ask,
    limit,
    model,
    fallbacks,
    userHome,
    advance: (ms: number) => vi.setSystemTime(now() + ms),
  }
}

it('moves a family conversation to its backup while its provider is limited, and back once the mark is gone and its cache is cold', async () => {
  const f = await fixture()
  await f.limit(true)
  await f.ask(f.conversation, 'first')
  expect(await f.model(f.conversation)).toEqual(backup)
  // Still limited: it stays on the backup.
  f.advance(2 * HOUR)
  await f.ask(f.conversation, 'second')
  expect(await f.model(f.conversation)).toEqual(backup)
  // The mark is gone but the newest answer is fresh: a warm cache keeps it on the backup.
  await f.limit(false)
  f.advance(30 * 60_000)
  await f.ask(f.conversation, 'warm')
  expect(await f.model(f.conversation)).toEqual(backup)
  f.advance(HOUR + 1)
  await f.ask(f.conversation, 'cold')
  expect(await f.model(f.conversation)).toEqual(primary)
  expect(await f.fallbacks(f.conversation)).toEqual([
    { from: 'faux/faux-1', to: 'spare/spare-1', reason: 'limit' },
    { from: 'spare/spare-1', to: 'faux/faux-1', reason: 'back' },
  ])
})

it('keeps a backup through a save', async () => {
  const userHome = await temp('ultimate-backup-save-')
  const host = createTestExtensionHost({
    userHome,
    projectRoot: userHome,
    projectSettings: async () => ({}),
  })
  await saveFamilies(host, {
    families: {
      cloud: {
        model: 'faux/faux-1',
        color: 'sky',
        backup: 'spare/spare-1',
        backupOnRateLimit: true,
      },
    },
    assign: {},
    unpin: [],
  })
  expect((await readFamilies(userHome, userHome)).families.cloud).toMatchObject({
    backup: 'spare/spare-1',
    backupOnRateLimit: true,
  })
})
