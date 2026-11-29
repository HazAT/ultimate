import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { TranscriptContext } from '@earendil-works/pi-ai'
import { configure, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Conversation } from '@earendil-works/pi-durable'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentDefinitions } from '../../../lib/agents.ts'
import { FIRST_CHAPTER, prepareChapterRequest } from '../../../lib/chapters.ts'
import { context, prepareHarness } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { emit } from '../../../server/events.ts'
import {
  createTestExtensionHost,
  idleNeed,
  openers,
  removeTemp,
  temp,
} from '../../../test/helpers.ts'
import subagents, { actions } from '../server.ts'
import { Profile, Standing, SubagentsApi } from '../api.ts'
import type { SubagentsService } from '../api.ts'

async function fixture(settings = '') {
  const path = await temp('ultimate-continue-')
  const home = join(path, 'state')
  const faux = fauxProvider({ models: [{ id: 'faux-1', reasoning: true }] })
  const prepared = await prepareHarness({
    ultimateRoot: path,
    projectRoot: path,
    userHome: path,
    home,
    faux,
  })
  const lifecycle = openers()
  let opened = await prepared.open()
  let service!: SubagentsService
  const host = createTestExtensionHost({
    ...prepared,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
    metadata: Metadata,
    projectSettings: async () => ({}),
    implement: (_api, value) => {
      service = value as SubagentsService
    },
    need: (api) => (api === SubagentsApi ? service : idleNeed(api)),
    want: () => undefined,
    resource: (_key, create) => create(),
    extensions: () => [],
    notice: () => {},
    onOpen: lifecycle.onOpen,
    emit,
  })
  prepared.registry.install(subagents(host))
  await mkdir(join(path, 'agents'))
  await writeFile(
    join(path, 'agents/x.md'),
    `---\nname: x\ndescription: Test\n${settings}---\nOriginal instructions\n`,
  )
  const ctx = { host } as ActionContext
  const find = async (id: Conversation['id']) => (await host.harness().conversation(id, context))!
  return {
    path,
    faux,
    host,
    service,
    find,
    ctx,
    async nextChapter() {
      await opened.close()
      await prepareChapterRequest(home, 'next')()
      opened = await prepared.open()
      await lifecycle.open()
    },
    async [Symbol.asyncDispose]() {
      await lifecycle.close()
      await opened.close()
      await removeTemp(path)
    },
  }
}

const send = async (chat: Conversation, content: string) =>
  (await chat.submit({ type: 'input', content }, context)).wait(context)

it('continues an old chat once with its definition, metadata, and a model-visible recap as the first entry', async () => {
  await using f = await fixture()
  const root = await f.find(ROOT_CONVERSATION_ID)
  const [definition] = (await agentDefinitions(f.host)).definitions
  const parentAgent = await root.agent(context)
  const cwd = join(f.path, 'work')
  await mkdir(cwd)
  const old = await f.host.harness().commit(async (tx) => {
    const child = await f.service.createChild(tx, {
      owner: { kind: 'ownerless' },
      definition,
      parentAgent,
      cwd,
      modelRuntime: f.host.modelRuntime,
      metadata: Metadata,
      title: 'Old chat',
      label: 'Named task',
      model: { provider: 'faux', modelId: 'faux-1' },
      thinking: 'low',
    })
    await configure(tx, child.id, { compaction: { keepRecentTokens: 1 } })
    return child.id
  }, context)
  const original = await f.find(old)
  f.faux.setResponses(
    ['Before', 'The compacted decision.', 'After'].map((text) => fauxAssistantMessage(text)),
  )
  await send(original, 'An earlier question')
  await f.host.harness().waitForTask(await original.compact(undefined, context), context)
  expect(
    (await original.context(context)).entries.some((entry) => entry.kind === 'pi.compaction'),
  ).toBe(true)
  await send(original, 'The latest question')
  await original.waitForIdle(context)
  await f.nextChapter()

  expect(await actions.chapterOf({ id: old }, f.ctx)).toEqual({
    chapter: FIRST_CHAPTER,
    title: 'Old chat',
  })
  const ids = await Promise.all([
    actions.continue({ id: old }, f.ctx),
    actions.continue({ id: old }, f.ctx),
  ])
  const [id] = ids
  expect(ids).toEqual([id, id])
  expect(await actions.continue({ id: old }, f.ctx)).toBe(id)
  expect(id).not.toBe(old)
  const continued = await f.find(id)
  const entries = (await continued.context(context)).entries
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    kind: 'subagents.continued',
    data: { chapter: FIRST_CHAPTER, from: old, title: 'Old chat' },
  })
  const recap = entries[0].model?.[0]?.content
  expect(recap).toContain(`Continued from \`${FIRST_CHAPTER}#${old}\` (Old chat).`)
  expect(recap).toContain('The compacted decision.')
  expect(recap).toContain('User: The latest question\nAssistant: After')
  expect(recap).not.toContain('An earlier question')
  expect(await f.host.harness().snapshot(Metadata, id, context)).toMatchObject({
    title: 'Old chat',
    label: 'Named task',
  })
  expect(await f.host.harness().snapshot(Profile, id, context)).toEqual({ definition: 'x' })
  expect(await f.host.harness().commit((tx) => tx.conversation(id), context)).not.toHaveProperty(
    'owner',
  )
  expect(await continued.agent(context)).toMatchObject({
    cwd,
    thinkingLevel: 'low',
    instructions: 'Original instructions',
  })

  let request: TranscriptContext | undefined
  f.faux.setResponses([
    (transcript) => {
      request = transcript
      return fauxAssistantMessage('Done')
    },
  ])
  expect(await send(continued, 'Go on')).toMatchObject({ status: 'done' })
  expect(
    request?.messages
      .filter((message) => message.role === 'user')
      .map((message) => JSON.stringify(message.content))
      .join('\n'),
  ).toContain(`Continued from \`${FIRST_CHAPTER}#${old}\``)
})

it.each([false, true])(
  'creates a standing agent lazily in the next chapter (fresh: %s)',
  async (fresh) => {
    await using f = await fixture(`resident: true\n${fresh ? 'chapters: fresh\n' : ''}`)
    const old = await f.service.standing('x', context)
    f.faux.setResponses([fauxAssistantMessage('Standing answer')])
    const original = await f.find(old)
    await send(original, 'Standing question')
    await original.waitForIdle(context)
    await f.nextChapter()
    expect(
      (await f.host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, context))?.x,
    ).toBeUndefined()
    const current = await f.service.standing('x', context)
    expect(await actions.continue({ id: old }, f.ctx)).toBe(current)
    const chat = await f.find(current)
    const entries = (await chat.context(context)).entries
    const continued = expect.objectContaining({
      kind: 'subagents.continued',
      data: expect.objectContaining({ chapter: FIRST_CHAPTER, from: old }),
      model: [
        expect.objectContaining({
          content: expect.stringContaining('User: Standing question\nAssistant: Standing answer'),
        }),
      ],
    })
    expect(entries).toEqual(fresh ? [] : [continued])
  },
)
