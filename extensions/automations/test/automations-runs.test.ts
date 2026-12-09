import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { fauxAssistantMessage, fauxText } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { JsonValue } from '@earendil-works/chord/json'
import type { Automation } from '../types.shared.ts'
import { Automations } from '../server.ts'
import { context } from '../../../server/harness.ts'
import { UiState } from '../../../shared/ui-state.ts'
import { fauxServer, removeTemp, temp, until } from '../../../test/helpers.ts'

const homes: string[] = []
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterAll(async () => {
  const closing = servers.splice(0)
  const taken = homes.splice(0)
  await Promise.all(closing.map((server) => server.close()))
  for (const home of taken) await removeTemp(home)
})

async function fixture() {
  const home = await temp('ultimate-automation-runs-')
  homes.push(home)
  await mkdir(join(home, 'project'))
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: join(home, 'project'),
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)
  const turn: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([turn])
    const last = transcript.messages.at(-1)!
    const text = typeof last.content === 'string' ? last.content : JSON.stringify(last.content)
    if (text.includes('FAIL'))
      return fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'Provider exploded' })
    return fauxAssistantMessage([fauxText('Report done.')])
  }
  server.host.faux!.setResponses([turn])
  const subscriber = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const invoke = (action: string, args: JsonValue) =>
    server.extensions.invoke('automations', action, args, new AbortController().signal)
  const create = async (prompt: string) =>
    (await invoke('create', {
      name: 'Nightly',
      prompt,
      schedule: 'every 1d',
      subscribers: [subscriber.id],
    })) as Automation
  const run = async (id: string) =>
    (await server.harness.snapshot(Automations, context))!.automations[id].runs[0]
  const concluded = async (id: ConversationId | undefined) =>
    (
      (await server.harness.snapshot(UiState, ROOT_CONVERSATION_ID, context))?.[
        'ext.conversations.concluded'
      ] as number[] | undefined
    )?.includes(id!) ?? false
  const finished = async () =>
    (await (await server.harness.conversation(subscriber.id, context))!.context(context)).entries
      .filter((e) => e.conversationId === subscriber.id && e.kind === 'automations.finished')
      .map((e) => (e.data as { text: string }).text)
  return { server, invoke, create, run, concluded, finished }
}

it('concludes a prompt run’s conversation once its run is done', async () => {
  // Run conversations are subagents of the root, which never concludes, and nothing concluded them: a project
  // collected one open conversation per fire, 66 over two weeks.
  const f = await fixture()
  const a = await f.create('Nightly report')
  await f.invoke('run', { id: a.id })
  await until(async () => (await f.run(a.id))?.status === 'done')
  expect(await f.concluded((await f.run(a.id)).conversationId)).toBe(true)
  await until(async () => (await f.finished()).length === 1)
  expect(await f.finished()).toEqual(['Report done.'])
})

it('keeps a failed run’s conversation open until a continuation answers, then marks it done and concludes it', async () => {
  const f = await fixture()
  const a = await f.create('FAIL')
  await f.invoke('run', { id: a.id })
  await until(async () => (await f.run(a.id))?.status === 'failed')
  const { conversationId } = await f.run(a.id)
  expect(await f.concluded(conversationId)).toBe(false)
  const child = (await f.server.harness.conversation(conversationId!, context))!
  await (
    await child.submit(
      { type: 'input', content: 'Continue', requestId: 'watchdog-retry:1' },
      context,
    )
  ).wait(context)
  await until(async () => (await f.run(a.id)).status === 'done')
  expect(await f.concluded(conversationId)).toBe(true)
  await until(async () => (await f.finished()).length === 2)
  expect((await f.finished())[1]).toBe('Report done.')
})
