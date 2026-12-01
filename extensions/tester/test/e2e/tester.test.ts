import { execFileSync } from 'node:child_process'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'
import { TestResultEntry } from '../../refs.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
let directory: string
let project: string
const servers: Server[] = []

beforeEach(async () => {
  directory = await temp('ultimate-tester-')
  project = join(directory, 'project')
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'README.md'), 'A project\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project })
  git('init', '-q', '-b', 'main')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-qm',
    'Start',
    '--allow-empty',
  )
})
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  await removeTemp(directory)
})

async function boot() {
  const server = await fauxServer({
    ultimateRoot: process.cwd(),
    projectRoot: project,
    home: join(directory, 'home'),
    userHome: directory,
  })
  servers.push(server)
  answer(server)
  return server
}

const create = async (server: Server) =>
  (await post(server, '/api/conversations', {})).data.id as ConversationId

/** Each user input naming a command calls `test` with it; every other request (results, summaries) gets "ok". */
function answer(server: Server) {
  const reply: FauxResponseFactory = (request) => {
    const last = request.messages.at(-1)
    const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
    const command = /^Run: (.*)$/s.exec(text)?.[1]
    return command
      ? fauxAssistantMessage([fauxToolCall('test', { command })], { stopReason: 'toolUse' })
      : fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses(Array.from({ length: 100 }, () => reply))
}

async function callTest(server: Server, conversation: ConversationId, command: string) {
  const handle = (await server.harness.conversation(conversation, context))!
  await (await handle.submit({ type: 'input', content: `Run: ${command}` }, context)).wait(context)
}

async function delivered(server: Server, conversation: ConversationId, count: number) {
  const handle = (await server.harness.conversation(conversation, context))!
  const results = async () =>
    (await handle.context(context)).entries.filter((entry) => TestResultEntry.is(entry))
  await until(async () => (await results()).length >= count)
  await handle.waitForIdle(context)
  const found = await results()
  expect(found).toHaveLength(count)
  return found.map((entry) => {
    if (!TestResultEntry.is(entry)) throw new Error('Not a test result')
    return entry
  })
}

const logs = async (server: Server) =>
  (await readdir(join(server.host.home, 'tester')).catch(() => [])).filter((file) =>
    file.endsWith('.log'),
  )

it('delivers a pass and a failure with its failing lines, each as one input', async () => {
  const server = await boot()
  const id = await create(server)
  await callTest(server, id, 'node --test --version >/dev/null; echo all good')
  const [passed] = await delivered(server, id, 1)
  expect(passed.data).toMatchObject({ status: 'passed', exitCode: 0, tail: 'all good' })
  await callTest(server, id, `node --test -e 1 || printf ' FAIL  a.test.ts > breaks\\n' && exit 3`)
  const [, failed] = await delivered(server, id, 2)
  expect(failed.data).toMatchObject({
    status: 'failed',
    exitCode: 3,
    failed: ['FAIL  a.test.ts > breaks'],
  })
  expect(JSON.stringify(failed.model)).toContain('failed (exit 3)')
})

it('joins an identical request to the running one, and reuses a pass of the same files without running', async () => {
  const server = await boot()
  const [first, second] = [await create(server), await create(server)]
  const go = join(directory, 'go')
  const command = `vitest --version >/dev/null 2>&1; until [ -e '${go}' ]; do sleep 0.05; done; echo passed`
  await callTest(server, first, command)
  await callTest(server, second, command)
  expect(await logs(server)).toHaveLength(1)
  await writeFile(go, '')
  const [one] = await delivered(server, first, 1)
  const [two] = await delivered(server, second, 1)
  expect(one.data.run).toBe(two.data.run)
  expect(one.data.reused).toBeUndefined()

  await callTest(server, first, command)
  const [, again] = await delivered(server, first, 2)
  expect(again.data).toMatchObject({ status: 'passed', reused: { at: expect.any(Number) } })
  expect(await logs(server)).toHaveLength(1)
})
