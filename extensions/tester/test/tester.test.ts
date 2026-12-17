import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, defineExtension, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import { temp } from '../../../test/helpers.ts'
import { testCommand } from '../matcher.ts'
import tester, { actions } from '../server.ts'

it('matches test runners wherever they run in a command, alone only as one plain command', () => {
  const alone = (command: string) => ({ matched: command, alone: true })
  for (const command of [
    'pnpm test',
    'pnpm test:affected extensions/x',
    'pnpm -C app test',
    'pnpm -w test',
    'npm -w app test',
    'pnpm test "extensions/a b/"',
    'yarn test',
    'bun test',
    'vitest run x',
    'vp test',
    'node --test a.mjs',
    'node scripts/test.ts affected',
    'CI=1 timeout 600 pnpm test',
    'pnpm vitest run',
    'pnpm exec vitest run x.test.ts',
    'npx vitest',
    'yarn vitest run',
    'bunx vitest',
    'env -u WATCH_REPORT_DEPENDENCIES npx vitest run a.test.ts',
  ])
    expect(testCommand(command)).toEqual(alone(command))
  expect(
    testCommand('cd "/my-app/v2/web app" && env -u WATCH_REPORT_DEPENDENCIES npx vitest run x'),
  ).toEqual({
    matched: 'env -u WATCH_REPORT_DEPENDENCIES npx vitest run x',
    alone: true,
    dir: '/my-app/v2/web app',
  })
  for (const command of [
    'cd app; npm test',
    'cd $HOME && npm test',
    'cd a b && npm test',
    'CDPATH=group cd app && npm test',
  ])
    expect(testCommand(command)).toMatchObject({ matched: 'npm test', alone: false })
  expect(testCommand('cd app && timeout 60 npm run test:e2e -- a | tail')).toEqual({
    matched: 'timeout 60 npm run test:e2e -- a',
    alone: false,
  })
  for (const command of [
    'pnpm test > out.log',
    'pnpm test $(cat files)',
    'pnpm test ${x:-$(echo hi)}',
    'pnpm test; ls',
  ])
    expect(testCommand(command)?.alone).toBe(false)
  for (const command of [
    'pnpm check',
    'echo pnpm test',
    'rg "pnpm test" docs',
    'npm run build',
    'pnpm vite build',
    'node server.ts',
  ])
    expect(testCommand(command)).toBeUndefined()
})

it('refuses a test command in bash, and runs it with testReason, logging the reason for the overrides action', async () => {
  const cwd = await temp('ultimate-tester-')
  const registry = createRegistry()
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const env = new NodeExecutionEnv({ cwd })
  const host = {
    home: cwd,
    harness: () => harness,
    implement: () => {},
    need: (() => ({})) as ExtensionHost['need'],
    notice: () => {},
    onOpen: () => {},
    projectRoot: cwd,
    projectSettings: async () => ({}),
    userHome: cwd,
  }
  const shell = createBashTool()
  registry.install(
    defineExtension({
      name: 'shell',
      tools: [
        {
          ...shell,
          execute: async (args) => ({
            output: [{ type: 'text', text: `ran ${JSON.stringify(args)}` }],
          }),
        },
      ],
    }),
  )
  registry.install(tester(host))
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry, env: () => env },
    context,
  )
  try {
    const agent = { model: { provider: 'faux', modelId: 'faux-1' } }
    const root = await harness.root(context, { agent })
    harness.resume()
    const bash = async (args: { command: string; testReason?: string }) => {
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall('bash', args), { stopReason: 'toolUse' }),
        fauxAssistantMessage('Done'),
      ])
      await (await root.submit({ type: 'input', content: 'Go' }, context)).wait(context)
      const result = (await root.entries({}, 8, undefined, context)).items
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult')!
      return {
        isError: result.isError,
        text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
      }
    }
    const refused = await bash({ command: 'pnpm test extensions/x/' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('test { command: "pnpm test extensions/x/" }')
    expect(refused.text).toContain('testReason')
    expect(await bash({ command: 'echo pnpm test' })).toEqual({
      isError: false,
      text: 'ran {"command":"echo pnpm test"}',
    })
    const compound = await bash({ command: 'pnpm test && ls' })
    expect(compound.text).toContain('Run the test command alone with the `test` tool')
    expect(compound.text).toContain('`cwd`')
    expect(compound.text).toContain('pnpm --dir app test')
    expect(compound.text).not.toContain('test { command:')
    expect((await bash({ command: 'cd app && pnpm test' })).text).toContain(
      'test { command: "pnpm test", cwd: "app" }',
    )
    const callTestTool = async (args: { command: string; cwd?: string }) => {
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall('test', args), { stopReason: 'toolUse' }),
        fauxAssistantMessage('Done'),
      ])
      await (await root.submit({ type: 'input', content: 'Go' }, context)).wait(context)
      const result = (await root.entries({}, 8, undefined, context)).items
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult')!
      return {
        isError: result.isError,
        text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
      }
    }
    const refusedCompound = await callTestTool({ command: 'pnpm test && ls' })
    expect(refusedCompound.isError).toBe(true)
    expect(refusedCompound.text).toContain('pass `cwd` instead of chaining `cd`')
    const refusedBoth = await callTestTool({ command: 'cd app && pnpm test', cwd: 'app' })
    expect(refusedBoth.isError).toBe(true)
    expect(refusedBoth.text).toContain('not both')
    const missing = await callTestTool({ command: 'pnpm test', cwd: 'does-not-exist' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('does not exist')
    await writeFile(join(cwd, 'a-file.txt'), 'hi')
    const notDir = await callTestTool({ command: 'pnpm test', cwd: 'a-file.txt' })
    expect(notDir.isError).toBe(true)
    expect(notDir.text).toContain('is not a directory')
    const ran = await bash({ command: 'pnpm test', testReason: 'checking the refusal' })
    expect(ran).toEqual({ isError: false, text: 'ran {"command":"pnpm test"}' })
    const rows = await actions.overrides(null, { host } as unknown as ActionContext)
    expect(rows).toEqual([
      expect.objectContaining({
        conversation: root.id,
        agent: null,
        cwd,
        command: 'pnpm test',
        reason: 'checking the refusal',
      }),
    ])
  } finally {
    await harness.close(context)
  }
})
