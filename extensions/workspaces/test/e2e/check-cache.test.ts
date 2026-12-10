import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID, type ConversationId } from '@earendil-works/pi-durable'
import { afterAll, expect, it, vi } from 'vitest'
import { context } from '../../../../server/harness.ts'
import {
  eventHost,
  fauxServer,
  notices,
  removeTemp,
  temp,
  until,
} from '../../../../test/helpers.ts'
import { TestResultEntry } from '../../../tester/refs.ts'
import type { TestResult } from '../../../tester/refs.ts'
import { CheckRan } from '../../api.ts'
import { LanderLog } from '../../entries.shared.ts'
import type { LanderEntry } from '../../types.ts'
import { Workspaces } from '../../workspaces.ts'

vi.setConfig({ maxConcurrency: 4 })

const cleanups: (() => Promise<void>)[] = []
afterAll(async () => {
  await Promise.all(cleanups.splice(0).map((close) => close()))
})

async function setup(options: { checks: string[]; disable?: string[] }) {
  const directory = await temp('ultimate-check-cache-')
  const project = join(directory, 'project')
  const runsFile = join(directory, 'runs.log')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(join(project, 'feature.txt'), 'initial\n')
  await writeFile(
    join(project, 'check.test.mjs'),
    `import { test } from 'node:test'\nimport { appendFileSync } from 'node:fs'\ntest('check', () => {\n  appendFileSync(${JSON.stringify(runsFile)}, 'run\\n')\n  console.log('CHECK_SUMMARY_LINE')\n})\n`,
  )
  await writeFile(
    join(project, '.ultimate/settings.json'),
    JSON.stringify({
      lander: { checks: options.checks },
      ...(options.disable ? { extensions: { disable: options.disable } } : {}),
    }),
  )
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim()
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'base')

  const server = await fauxServer({
    ultimateRoot: process.cwd(),
    projectRoot: project,
    home: join(directory, 'home'),
    userHome: directory,
  })
  const reply: FauxResponseFactory = (request) => {
    const last = request.messages.at(-1)
    const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
    const [, tool, raw] = /^(TEST|SUBMIT): (.*)$/s.exec(text) ?? []
    if (tool === 'TEST')
      return fauxAssistantMessage([fauxToolCall('test', { command: raw })], {
        stopReason: 'toolUse',
      })
    if (tool === 'SUBMIT')
      return fauxAssistantMessage(
        [fauxToolCall('workspace', { action: 'submit', divergence: raw })],
        { stopReason: 'toolUse' },
      )
    return fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses(Array.from({ length: 100 }, () => reply))
  cleanups.push(async () => {
    await server.close()
    await removeTemp(directory)
  })

  const runCount = () =>
    readFile(runsFile, 'utf8').then(
      (text) => text.split('\n').filter(Boolean).length,
      () => 0,
    )
  const createBranch = async () => {
    const { id } = (await server.extensions.invoke(
      'workspaces',
      'create',
      { title: 'branch' },
      new AbortController().signal,
    )) as { id: ConversationId }
    await until(async () => {
      const index = await server.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context)
      return index?.items[String(id)]?.state === 'ready'
    })
    const index = (await server.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
    return { id, path: index.items[String(id)].path }
  }
  const runTest = async (conversation: ConversationId, command: string) => {
    const handle = (await server.harness.conversation(conversation, context))!
    const before = (await handle.context(context)).entries.filter((entry) =>
      TestResultEntry.is(entry),
    ).length
    await (
      await handle.submit({ type: 'input', content: `TEST: ${command}` }, context)
    ).wait(context)
    let found: TestResult | undefined
    await until(async () => {
      const results = (await handle.context(context)).entries.filter((entry) =>
        TestResultEntry.is(entry),
      )
      if (results.length <= before) return false
      const latest = results.at(-1)!
      if (TestResultEntry.is(latest)) found = latest.data
      return true
    })
    await handle.waitForIdle(context)
    return found!
  }
  const submitBranch = async (conversation: ConversationId) => {
    const before = Object.keys(
      (await server.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))?.results ?? {},
    )
    const handle = (await server.harness.conversation(conversation, context))!
    await (await handle.submit({ type: 'input', content: 'SUBMIT: None' }, context)).wait(context)
    let submission = ''
    await until(async () => {
      const results =
        (await server.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))?.results ?? {}
      const added = Object.keys(results).find((key) => !before.includes(key))
      if (!added) return false
      submission = added
      return true
    })
    const index = (await server.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
    const result = index.results[submission]
    const lander = (await server.harness.conversation(result.lander, context))!
    const log: LanderEntry[] = (await lander.context(context)).entries.flatMap((entry) =>
      LanderLog.is(entry) && entry.data.submission === submission ? [entry.data] : [],
    )
    return { submission, result, log }
  }

  return { server, project, git, runCount, createBranch, runTest, submitBranch }
}

const command = 'node --test check.test.mjs'

it.concurrent('reuses a passing test run in the lander without re-executing it and logs cached', async () => {
  const f = await setup({ checks: [command] })
  const branch = await f.createBranch()
  await writeFile(join(branch.path, 'feature.txt'), 'changed\n')
  f.git(branch.path, 'commit', '-qam', 'change feature')

  const testResult = await f.runTest(branch.id, command)
  expect(testResult.status).toBe('passed')
  expect(testResult.reused).toBeUndefined()
  expect(await f.runCount()).toBe(1)

  const landed = await f.submitBranch(branch.id)
  expect(landed.result.outcome).toBe('landed')
  expect(await f.runCount()).toBe(1)
  expect(landed.log.some((row) => row.runs === command)).toBe(false)
  const checked = landed.log.find((row) => row.check?.command === command)
  expect(checked?.check).toMatchObject({
    command,
    result: 'passed',
    summary: expect.stringMatching(/^cached \(.+\) · /),
  })
  const checkEvents = await eventHost(() => f.server.harness, 'test').eventLog.recent({
    events: [CheckRan],
    limit: 10,
  })
  expect(checkEvents.find((event) => event.data.submission === landed.submission)?.data).toEqual({
    submission: landed.submission,
    command,
    result: 'passed',
    ms: 0,
  })
  expect(
    (await notices(f.server)).filter(
      (entry) => entry.extension === 'workspaces' || entry.extension === 'tester',
    ),
  ).toEqual([])
})

it.concurrent('rejects a pre-base cached pass whose tree SHA matches a revert (ULTIMATE_LANDER_BASE revert trap)', async () => {
  const f = await setup({ checks: [command] })
  const basePass = await f.runTest(f.server.root.id, command)
  expect(basePass.status).toBe('passed')
  expect(await f.runCount()).toBe(1)

  await writeFile(join(f.project, 'feature.txt'), 'moved\n')
  f.git(f.project, 'commit', '-qam', 'advance main')

  const branch = await f.createBranch()
  await writeFile(join(branch.path, 'feature.txt'), 'initial\n')
  f.git(branch.path, 'commit', '-qam', 'revert back to initial tree')

  const landed = await f.submitBranch(branch.id)
  expect(landed.result.outcome).toBe('landed')
  expect(await f.runCount()).toBe(2)
  expect(landed.log.some((row) => row.runs === command)).toBe(true)
  const checked = landed.log.find((row) => row.check?.command === command)
  expect(checked?.check?.result).toBe('passed')
  expect(checked?.check?.summary ?? '').not.toMatch(/^cached \(/)
})

it.concurrent('records a clean lander pass into tester.cache so later test runs reuse it', async () => {
  const f = await setup({ checks: [command] })
  const branch = await f.createBranch()
  await writeFile(join(branch.path, 'feature.txt'), 'lander-recorded\n')
  f.git(branch.path, 'commit', '-qam', 'new tree for lander')

  const landed = await f.submitBranch(branch.id)
  expect(landed.result.outcome).toBe('landed')
  expect(await f.runCount()).toBe(1)

  const reused = await f.runTest(f.server.root.id, command)
  expect(reused.status).toBe('passed')
  expect(reused.reused).toEqual({ at: expect.any(Number) })
  expect(reused.log).toBe(`lander conversation #${landed.result.lander}`)
  expect(reused.tail).toContain('CHECK_SUMMARY_LINE')
  expect(await f.runCount()).toBe(1)
})

it.concurrent('runs lander checks normally when tester is disabled', async () => {
  const f = await setup({ checks: [command], disable: ['tester'] })
  expect(f.server.extensions.info().find((entry) => entry.name === 'tester')?.enabled).toBe(false)
  expect(f.server.extensions.catalogue().missing).toEqual([])

  const branch = await f.createBranch()
  await writeFile(join(branch.path, 'feature.txt'), 'no-tester\n')
  f.git(branch.path, 'commit', '-qam', 'land without tester')

  const landed = await f.submitBranch(branch.id)
  expect(landed.result.outcome).toBe('landed')
  expect(await f.runCount()).toBe(1)
  expect(landed.log.some((row) => row.runs === command)).toBe(true)
  const checked = landed.log.find((row) => row.check?.command === command)
  expect(checked?.check?.result).toBe('passed')
  expect(checked?.check?.summary ?? '').not.toMatch(/^cached \(/)
})
