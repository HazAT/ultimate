import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID, type ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'
import { PendingWork } from '../../../coding-tools/api.ts'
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
  await writeFile(join(project, '.gitignore'), 'signals/\n')
  await mkdir(join(project, 'signals'))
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
  vi.useRealTimers()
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

/** A user input `Run: <command>` calls `test` with it, `Wait: <command>` with `wait: true`, `RunAt: <json>` with raw args; every other request gets "ok". */
function answer(server: Server) {
  const reply: FauxResponseFactory = (request) => {
    const last = request.messages.at(-1)
    const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
    const [, how, payload] = /^(Run|Wait|RunAt): (.*)$/s.exec(text) ?? []
    if (!payload) return fauxAssistantMessage('ok')
    const args =
      how === 'RunAt'
        ? (JSON.parse(payload) as { command: string; cwd?: string; wait?: boolean })
        : how === 'Wait'
          ? { command: payload, wait: true }
          : { command: payload }
    return fauxAssistantMessage([fauxToolCall('test', args)], { stopReason: 'toolUse' })
  }
  server.host.faux!.setResponses(Array.from({ length: 100 }, () => reply))
}

async function callTest(
  server: Server,
  conversation: ConversationId,
  command: string,
  cwd?: string,
) {
  const handle = (await server.harness.conversation(conversation, context))!
  const content =
    cwd === undefined ? `Run: ${command}` : `RunAt: ${JSON.stringify({ command, cwd })}`
  await (await handle.submit({ type: 'input', content }, context)).wait(context)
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

/** A `node --test` file in the project whose one test runs `body`; returns the command that runs it. */
async function nodeTest(name: string, body: string) {
  await writeFile(
    join(project, name),
    `import { test } from 'node:test'\nimport { existsSync, appendFileSync } from 'node:fs'\ntest('${name}', async () => {\n${body}\n})\n`,
  )
  return `node --test ${name}`
}

const printsThenWaits = (name: string) =>
  nodeTest(
    name,
    "console.log('first')\nwhile (!existsSync('signals/go')) await new Promise((r) => setTimeout(r, 50))",
  )

const logged = async (server: Server, text: string) =>
  until(async () => {
    const [log] = await logs(server)
    return !!log && (await readFile(join(server.host.home, 'tester', log), 'utf8')).includes(text)
  })

const logs = async (server: Server) =>
  (await readdir(join(server.host.home, 'tester')).catch(() => [])).filter((file) =>
    file.endsWith('.log'),
  )

it('delivers a pass and a failure with its failing lines, each as one input', async () => {
  const server = await boot()
  const id = await create(server)
  await callTest(server, id, await nodeTest('passes.test.mjs', ''))
  const [passed] = await delivered(server, id, 1)
  expect(passed.data).toMatchObject({ status: 'passed', exitCode: 0 })
  expect(passed.data.tail).toContain('pass 1')
  await callTest(server, id, await nodeTest('breaks.test.mjs', "throw new Error('boom')"))
  const [, failed] = await delivered(server, id, 2)
  expect(failed.data).toMatchObject({ status: 'failed', exitCode: 1 })
  expect(failed.data.failed[0]).toMatch(/^✖ breaks\.test\.mjs/)
  expect(JSON.stringify(failed.model)).toContain('failed (exit 1)')
})

it('joins an identical request to the running one, and reuses a pass of the same files without running', async () => {
  const server = await boot()
  const [first, second] = [await create(server), await create(server)]
  const command = await nodeTest(
    'waits.test.mjs',
    "while (!existsSync('signals/go')) await new Promise((r) => setTimeout(r, 50))",
  )
  const pending = async () =>
    (await server.harness.snapshot(PendingWork, ROOT_CONVERSATION_ID, context))?.pending
  await callTest(server, first, command)
  const firstWaiter = (await pending())?.[first]
  expect(Object.entries(firstWaiter ?? {})).toEqual([[expect.stringMatching(/^\d+$/), 'test']])
  await callTest(server, second, command)
  expect(await pending()).toEqual({ [first]: firstWaiter, [second]: firstWaiter })
  expect(await logs(server)).toHaveLength(1)
  await writeFile(join(project, 'signals/go'), '')
  const [one] = await delivered(server, first, 1)
  const [two] = await delivered(server, second, 1)
  expect(one.data.run).toBe(two.data.run)
  expect(firstWaiter).toEqual({ [one.data.run]: 'test' })
  expect(await pending()).toEqual({})
  expect(one.data.reused).toBeUndefined()

  await callTest(server, first, command)
  const [, again] = await delivered(server, first, 2)
  expect(again.data).toMatchObject({ status: 'passed', reused: { at: expect.any(Number) } })
  expect(await logs(server)).toHaveLength(1)
})

it('does not cache a pass whose files changed during the run, so a repeat runs again', async () => {
  const server = await boot()
  const id = await create(server)
  const command = await nodeTest('touches.test.mjs', "appendFileSync('README.md', 'touched\\n')")
  await callTest(server, id, command)
  const [first] = await delivered(server, id, 1)
  expect(first.data).toMatchObject({
    status: 'passed',
    note: 'Not cached: files changed during the run.',
  })
  await writeFile(join(project, 'README.md'), 'A project\n')
  await callTest(server, id, command)
  const [, second] = await delivered(server, id, 2)
  expect(second.data.reused).toBeUndefined()
  expect(second.data.run).not.toBe(first.data.run)
  expect(await logs(server)).toHaveLength(2)
})

const lastToolResult = async (server: Server, conversation: ConversationId) => {
  const handle = (await server.harness.conversation(conversation, context))!
  const result = (await handle.context(context)).entries
    .filter((entry) => entry.kind === 'pi.tool-result')
    .at(-1)
  return JSON.stringify(result?.model)
}

it('refuses a compound command and suggests cwd', async () => {
  const server = await boot()
  const id = await create(server)
  await callTest(server, id, 'pnpm test && ls')
  const result = await lastToolResult(server, id)
  expect(result).toContain('`test` runs one test command in your working directory')
  expect(result).toContain('pass `cwd` instead of chaining `cd`')
  expect(await logs(server)).toHaveLength(0)
})

it('runs `cd <checkout> && <test>` in a nested checkout of the project, keyed by its tree, and refuses other folders', async () => {
  const leaf = join(project, 'v2/web')
  const outside = join(directory, 'outside')
  await writeFile(join(project, '.gitignore'), 'signals/\nv2/\n')
  for (const checkout of [leaf, outside]) {
    await mkdir(checkout, { recursive: true })
    await writeFile(
      join(checkout, 'leaf.test.mjs'),
      "import { test } from 'node:test'\ntest('leaf', () => {})\n",
    )
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: checkout,
      })
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('commit', '-qm', 'Start')
  }
  const server = await boot()
  const id = await create(server)
  const command = 'cd v2/web && env -u WATCH_REPORT_DEPENDENCIES node --test leaf.test.mjs'
  await callTest(server, id, command)
  const [first] = await delivered(server, id, 1)
  expect(first.data).toMatchObject({
    status: 'passed',
    cwd: await realpath(leaf),
    command: 'env -u WATCH_REPORT_DEPENDENCIES node --test leaf.test.mjs',
  })
  await callTest(server, id, command)
  const [, reused] = await delivered(server, id, 2)
  expect(reused.data.reused).toBeDefined()
  await writeFile(join(leaf, 'leaf.test.mjs'), '\n// changed', { flag: 'a' })
  await callTest(server, id, command)
  const [, , changed] = await delivered(server, id, 3)
  expect(changed.data.status).toBe('passed')
  expect(changed.data.reused).toBeUndefined()
  expect(await logs(server)).toHaveLength(2)

  for (const dir of [outside, 'signals']) {
    await callTest(server, id, `cd ${dir} && node --test leaf.test.mjs`)
    const result = await lastToolResult(server, id)
    expect(result).toContain('must name the top of a Git checkout')
    expect(result).toContain('cwd:')
  }
  expect(await logs(server)).toHaveLength(2)
})

it('runs in an explicit cwd (relative subdir, absolute path, and ~/…), keyed by its repo and prefix', async () => {
  const pkgA = join(project, 'packages/a')
  const pkgB = join(project, 'packages/b')
  await mkdir(pkgA, { recursive: true })
  await mkdir(pkgB, { recursive: true })
  await writeFile(
    join(pkgA, 'unit.test.mjs'),
    "import { test } from 'node:test'\ntest('a', () => console.log('ran-a'))\n",
  )
  await writeFile(
    join(pkgB, 'unit.test.mjs'),
    "import { test } from 'node:test'\ntest('b', () => console.log('ran-b'))\n",
  )
  const monorepo = join(directory, 'external-mono')
  const zone = join(monorepo, 'areas/app')
  await mkdir(zone, { recursive: true })
  await writeFile(
    join(zone, 'zone.test.mjs'),
    "import { test } from 'node:test'\ntest('zone', () => console.log('ran-zone'))\n",
  )
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: monorepo,
    })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-qm', 'Start')

  const server = await boot()
  const id = await create(server)

  await callTest(server, id, 'node --test unit.test.mjs', 'packages/a')
  const [firstA] = await delivered(server, id, 1)
  expect(firstA.data).toMatchObject({ status: 'passed', cwd: await realpath(pkgA) })
  expect(firstA.data.tail).toContain('ran-a')

  await callTest(server, id, 'node --test unit.test.mjs', 'packages/b')
  const [, firstB] = await delivered(server, id, 2)
  expect(firstB.data).toMatchObject({ status: 'passed', cwd: await realpath(pkgB) })
  expect(firstB.data.reused).toBeUndefined()
  expect(firstB.data.tail).toContain('ran-b')

  await callTest(server, id, 'node --test zone.test.mjs', '~/external-mono/areas/app')
  const [, , firstZone] = await delivered(server, id, 3)
  expect(firstZone.data).toMatchObject({ status: 'passed', cwd: await realpath(zone) })
  expect(firstZone.data.tail).toContain('ran-zone')

  await callTest(server, id, 'node --test zone.test.mjs', zone)
  const [, , , reusedZone] = await delivered(server, id, 4)
  expect(reusedZone.data.reused).toBeDefined()

  await writeFile(join(zone, 'zone.test.mjs'), '\n// changed', { flag: 'a' })
  await callTest(server, id, 'node --test zone.test.mjs', zone)
  const [, , , , changedZone] = await delivered(server, id, 5)
  expect(changedZone.data.status).toBe('passed')
  expect(changedZone.data.reused).toBeUndefined()
  expect(await logs(server)).toHaveLength(4)

  await callTest(server, id, 'node --test unit.test.mjs', 'packages/missing')
  expect(await lastToolResult(server, id)).toContain('does not exist')
  expect(await logs(server)).toHaveLength(4)
})

it('tells an agent a steer released that the run is still going, with its id, time so far and last lines', async () => {
  const server = await boot()
  const id = await create(server)
  const handle = (await server.harness.conversation(id, context))!
  const command = await printsThenWaits('steered.test.mjs')
  const turn = await handle.submit({ type: 'input', content: `Wait: ${command}` }, context)
  await logged(server, 'first')
  await handle.submit({ type: 'input', content: 'why so long?', whenBusy: 'steer' }, context)
  await turn.wait(context)
  await handle.waitForIdle(context)
  const released = JSON.stringify(
    (await handle.context(context)).entries.find((entry) => entry.kind === 'pi.tool-result')?.model,
  )
  expect(released).toMatch(/is still running \(\d+(\.\d)?(ms|s) so far\)/)
  expect(released).toContain('first')
  await writeFile(join(project, 'signals/go'), '')
  const [result] = await delivered(server, id, 1)
  expect(released).toContain(`Test run ${result.data.run} is still running`)
  expect(released).toContain(`Log: ${result.data.log}`)
})

it('counts a run from its first start when a restart ran it again, and says so', async () => {
  const server = await boot()
  const id = await create(server)
  await callTest(server, id, await printsThenWaits('restarted.test.mjs'))
  await logged(server, 'first')
  await server.close()
  servers.splice(0)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 3_600_000)
  await writeFile(join(project, 'signals/go'), '')
  const [result] = await delivered(await boot(), id, 1)
  expect(result.data.ms).toBeGreaterThanOrEqual(3_600_000)
  expect(result.data.note).toContain('Ultimate restarted during the run')
})

it('stops a run that prints nothing for tester.idleTimeout seconds and reports it failed', async () => {
  await mkdir(join(project, '.ultimate'))
  await writeFile(join(project, '.ultimate/settings.json'), '{ "tester": { "idleTimeout": 1 } }\n')
  const server = await boot()
  const id = await create(server)
  await callTest(server, id, await printsThenWaits('hangs.test.mjs'))
  const [result] = await delivered(server, id, 1)
  expect(result.data.status).toBe('failed')
  expect(result.data.note).toContain('Stopped: no output for 1.0s')
  expect(result.data.note).toContain('tester.idleTimeout')
})
