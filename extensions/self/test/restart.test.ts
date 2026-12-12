import { expect, it, vi } from 'vitest'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, idleNeed } from '../../../test/helpers.ts'
import self from '../server.ts'

it('drains without waiting on the restart tool itself and cancels with the tool context', async () => {
  const restart = vi.fn<ExtensionHost['restart']>(async () => 'Restart refused in test')
  const host = createTestExtensionHost({
    need: idleNeed,
    react: () => {},
    build: () => ({ id: 'build' }),
    restart,
  })
  const tool = self(host).tools!.find(({ name }) => name === 'restart')!
  const abortSignal = new AbortController().signal
  const api = { conversationId: 2, taskId: 42, memo: async () => undefined }
  const result = await tool.execute({}, api as never, { ...context, abortSignal })
  expect(result).toMatchObject({ isError: true, details: { error: 'Restart refused in test' } })
  expect(restart).toHaveBeenCalledOnce()
  const [, options] = restart.mock.calls[0]
  expect(options?.drain).toEqual({ timeoutMs: 90_000, reason: 'Restart tool', excludeTaskId: 42 })
  expect(options?.signal).toBe(abortSignal)
})
