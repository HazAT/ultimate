import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterAll, expect, it } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { Messages } from '../../api.ts'
import { fauxServer, post, removeTemp, sourceCopy, temp, until } from '../../../../test/helpers.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const servers: Server[] = []
const homes: string[] = []
afterAll(async () => {
  // Capture both lists before close can yield to another test's setup.
  const closing = servers.splice(0)
  const taken = homes.splice(0)
  await Promise.all(closing.map((server) => server.close()))
  for (const home of taken) await removeTemp(home)
})
const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : ((content as { type: string; text?: string }[]) ?? [])
        .flatMap((part) => (part.type === 'text' ? [part.text!] : []))
        .join('')

/** One faux Ultimate whose @ultimate runs the codemode in `TELL <code>` inputs and echoes anything else. */
async function ultimate(userHome: string, ultimateRoot: string, name: string) {
  const projectRoot = join(userHome, name)
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await writeFile(join(projectRoot, '.ultimate/settings.json'), '{"summaryModel":"unavailable/x"}')
  const home = join(userHome, '.ultimate/projects', `${name}-1`)
  const server = await fauxServer({ ultimateRoot, projectRoot, home, userHome })
  servers.push(server)
  // The supervisor writes these; `ultimate.projects()` finds a running instance through them.
  await writeFile(
    join(home, 'project.json'),
    JSON.stringify({ root: projectRoot, name: basename(projectRoot) }),
  )
  await writeFile(
    join(home, 'ultimate.lock'),
    JSON.stringify({ pid: process.pid, port: Number(new URL(server.url).port) }),
  )
  const seen: string[] = []
  // The text of every non-system message, not only the last one: a remote tell that arrives while @ultimate is in a
  // tool round steers in right after that round's results, so the refusal the round ended with is one message earlier.
  const sent: string[] = []
  const route: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([route])
    const last = transcript.messages.findLast((message) => message.role !== 'system')!
    const text = textOf(last.content)
    seen.push(text)
    sent.push(
      transcript.messages
        .filter((message) => message.role !== 'system')
        .map((message) => textOf(message.content))
        .join('\n'),
    )
    if (last.role === 'user' && text.startsWith('TELL '))
      return fauxAssistantMessage([fauxToolCall('codemode', { code: text.slice(5) })], {
        stopReason: 'toolUse',
      })
    return fauxAssistantMessage(last.role === 'toolResult' ? 'Told.' : `Answer from ${name}`)
  }
  server.host.faux!.setResponses([route])
  const agent = (
    await post(server, '/api/extensions/subagents/actions/standing', {
      args: { name: 'ultimate' },
    })
  ).data.result as ConversationId
  const log = async () =>
    (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages ?? []
  return { server, agent, seen, sent, log }
}

it('tells another running Ultimate one-way, and its @ultimate answers with a tell of its own', async () => {
  const userHome = await temp('ultimate-remote-')
  homes.push(userHome)
  const ultimateRoot = await sourceCopy(userHome)
  const a = await ultimate(userHome, ultimateRoot, 'alpha')
  const b = await ultimate(userHome, ultimateRoot, 'beta')
  const tell = async (side: typeof a, code: string) =>
    (
      await (await side.server.harness.conversation(side.agent, context))!.submit(
        { type: 'input', content: `TELL ${code}` },
        context,
      )
    ).wait(context)
  await tell(a, `return await tools.tell({ project: 'beta', text: 'Did it land?' })`)
  // B's @ultimate got it, from A's Ultimate, one-way, and read how to answer.
  await until(async () => (await b.log()).some((m) => m.from === 'remote'))
  const received = (await b.log()).find((m) => m.from === 'remote')!
  expect(received).toMatchObject({ to: b.agent, reply: false, remote: { project: 'alpha' } })
  await until(() => b.seen.some((text) => text.startsWith('Message from @ultimate@alpha on ')))
  expect(b.seen.find((text) => text.startsWith('Message from @ultimate@alpha on '))).toContain(
    'tools.tell({ project: "alpha"',
  )
  const [told] = (await a.log()).filter((m) => m.to === 'remote')
  expect(told).toMatchObject({
    from: a.agent,
    reply: false,
    state: 'delivered',
    remote: { project: 'beta', id: received.id },
  })
  // B's answer to its own input stays there; the answer A gets is B's own tell.
  await b.server.harness.waitForIdle(context)
  expect((await a.log()).filter((m) => m.from === 'remote')).toEqual([])
  await tell(b, `return await tools.tell({ project: 'alpha', text: 'Landed abc.' })`)
  await until(async () => (await a.log()).some((m) => m.from === 'remote'))
  expect((await a.log()).find((m) => m.from === 'remote')).toMatchObject({
    to: a.agent,
    reply: false,
    text: 'Landed abc.',
    remote: { project: 'beta' },
  })
  // reply: true is refused before anything is sent.
  await tell(a, `return await tools.tell({ project: 'beta', text: 'Wait for me', reply: true })`)
  await a.server.harness.waitForIdle(context)
  expect(a.sent.some((text) => text.includes('tell is one-way: send it without reply: true'))).toBe(
    true,
  )
  expect((await b.log()).filter((m) => m.from === 'remote')).toHaveLength(1)
})
