import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { configure, defineExtension, defineTool } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareHarness } from '../server/harness.ts'
import { removeTemp, temp } from './helpers.ts'

const homes: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const home of homes.splice(0)) await removeTemp(home)
})

const okExec = {
  ok: true as const,
  value: { exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false },
}

it('releases completed per-cwd execution environments and cleans up only active ones on close', async () => {
  const home = await temp('ultimate-harness-env-')
  homes.push(home)
  const dirA = join(home, 'work-a')
  const dirB = join(home, 'work-b')
  await mkdir(dirA, { recursive: true })
  await mkdir(dirB, { recursive: true })

  const held = Promise.withResolvers<typeof okExec>()
  const leaked: Promise<unknown>[] = []
  const execSpy = vi
    .spyOn(NodeExecutionEnv.prototype, 'exec')
    .mockImplementation(async (command) => (command === 'hold' ? held.promise : okExec))
  const cleanupSpy = vi.spyOn(NodeExecutionEnv.prototype, 'cleanup').mockResolvedValue()

  const faux = fauxProvider()
  const prepared = await prepareHarness({ ultimateRoot: home, userHome: home, home, faux })
  prepared.registry.install(
    defineExtension({
      name: 'env-probe',
      tools: [
        defineTool({
          name: 'run-done',
          description: 'Runs a short command',
          parameters: obj({}),
          execute: async (_args, api, ctx) => {
            await api.env!.exec('done', {}, ctx)
            return { output: [{ type: 'text', text: 'ok' }] }
          },
        }),
        defineTool({
          name: 'run-hold',
          description: 'Starts a command that stays in flight',
          parameters: obj({}),
          execute: async (_args, api, ctx) => {
            leaked.push(api.env!.exec('hold', {}, ctx))
            return { output: [{ type: 'text', text: 'started' }] }
          },
        }),
      ],
    }),
  )

  const opened = await prepared.open()
  const model = { provider: faux.getModel().provider, modelId: faux.getModel().id }
  const makeConversation = (cwd: string) =>
    opened.harness.commit(async (tx) => {
      const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, created.id, { model, cwd })
      return created.id
    }, context)

  const a = await makeConversation(dirA)
  const b = await makeConversation(dirB)

  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('run-done', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('done a'),
  ])
  await (
    await (await opened.harness.conversation(a, context))!.submit(
      { type: 'input', content: 'run a' },
      context,
    )
  ).wait(context)

  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('run-done', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('done b'),
  ])
  await (
    await (await opened.harness.conversation(b, context))!.submit(
      { type: 'input', content: 'run b' },
      context,
    )
  ).wait(context)

  expect(execSpy).toHaveBeenCalledTimes(2)
  await opened.close()
  expect(cleanupSpy).toHaveBeenCalledTimes(0)

  const reopened = await prepared.open()
  const c = await reopened.harness.commit(async (tx) => {
    const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, created.id, { model, cwd: dirA })
    return created.id
  }, context)
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('run-hold', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('holding'),
  ])
  await (
    await (await reopened.harness.conversation(c, context))!.submit(
      { type: 'input', content: 'hold' },
      context,
    )
  ).wait(context)

  await reopened.close()
  expect(cleanupSpy).toHaveBeenCalledTimes(1)
  held.resolve(okExec)
  await Promise.all(leaked)
})
