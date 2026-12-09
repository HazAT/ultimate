import type { ConversationId } from '@earendil-works/pi-durable'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, sourceCopy, temp } from '../../../test/helpers.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
})
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

it('forks the shown conversation read-only, answers there, and concludes it without touching the source', async () => {
  const home = await temp('ultimate-side-chat-')
  const server = await fauxServer({ ultimateRoot, home, userHome: home })
  servers.push(server)
  const echo: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([echo])
    const last = transcript.messages.findLast((message) => message.role === 'user')
    return fauxAssistantMessage(`answer to ${JSON.stringify(last?.content)}`)
  }
  server.host.faux!.setResponses([echo])
  const source = (await post(server, '/api/conversations', {})).data.id as ConversationId
  await post(server, `/api/conversations/${source}/submit`, { text: 'plan the thing' })
  await server.harness.waitForIdle(context)
  const entries = async (id: ConversationId) =>
    (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 100), context))
      .items
  const history = async () => JSON.stringify((await entries(source)).flatMap((e) => e.model ?? []))
  const before = await history()

  const opened = await post(server, '/api/extensions/side-chat/actions/open', { args: { source } })
  expect(opened.data.error).toBeUndefined()
  const fork = opened.data.result.id as ConversationId
  const agent = await (await server.harness.conversation(fork, context))!.agent(context)
  const tools = agent.tools.map((tool) => tool.name)
  expect(tools).toContain('read')
  expect(tools).not.toContain('edit')
  expect(tools).not.toContain('write')
  expect(agent.cwd).toBe(
    (await (await server.harness.conversation(source, context))!.agent(context)).cwd,
  )

  await post(server, `/api/conversations/${fork}/submit`, { text: 'why?' })
  await server.harness.waitForIdle(context)
  const said = (await entries(fork)).flatMap((entry) => entry.model ?? [])
  expect(JSON.stringify(said)).toContain('answer to \\"why?\\"')

  const concluded = await post(server, '/api/extensions/conversations/actions/conclude', {
    args: { ids: [fork] },
  })
  expect(concluded.data.result.concluded).toEqual([fork])
  expect(await history()).toBe(before)
})
