import type { JsonObject } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { defaultSetupTimeoutSeconds, setup, setupCommands } from '../setup.ts'

vi.mock('../../../lib/exec.ts', () => ({ exec: vi.fn<typeof exec>() }))

afterEach(() => {
  vi.resetAllMocks()
})

const settings = (value: unknown) => ({ isolates: { worktree: { setup: value } } }) as JsonObject

it('parses plain commands and commands with a timeout in seconds, rejecting invalid entries', () => {
  expect(setupCommands({})).toEqual([])
  expect(
    setupCommands(
      settings([
        'pnpm install',
        { command: 'pnpm build' },
        { command: 'pnpm bootstrap', timeout: 600 },
      ]),
    ),
  ).toEqual([
    { command: 'pnpm install' },
    { command: 'pnpm build' },
    { command: 'pnpm bootstrap', timeout: 600 },
  ])
  for (const invalid of [
    [{ command: 'pnpm bootstrap', timeout: 0 }],
    [{ command: 'pnpm bootstrap', timeout: -10 }],
    [{ command: 'pnpm bootstrap', timeout: Number.NaN }],
    [{ command: 'pnpm bootstrap', timeout: Number.POSITIVE_INFINITY }],
    [{ command: 'pnpm bootstrap', timeout: '10m' }],
    [{ timeout: 600 }],
    [{ command: 42 }],
    'pnpm bootstrap',
  ])
    expect(() => setupCommands(settings(invalid))).toThrow('isolates.worktree.setup must be')
})

it('applies the 120 s default timeout for plain strings and converts custom timeouts from seconds to ms', async () => {
  vi.mocked(exec).mockResolvedValue({ stdout: '', stderr: '' })
  const controller = new AbortController()
  await setup(
    '/repo/source',
    '/repo/worktree',
    settings([
      'pnpm install',
      { command: 'pnpm build' },
      { command: 'pnpm bootstrap', timeout: 600 },
    ]),
    controller.signal,
  )
  expect(
    vi.mocked(exec).mock.calls.map(([program, args, options]) => ({
      program,
      args,
      cwd: options?.cwd,
      source: options?.env?.ULTIMATE_SOURCE,
      signal: options?.signal,
      timeout: options?.timeout,
      killSignal: options?.killSignal,
    })),
  ).toEqual([
    {
      program: 'sh',
      args: ['-c', 'pnpm install'],
      cwd: '/repo/worktree',
      source: '/repo/source',
      signal: controller.signal,
      timeout: defaultSetupTimeoutSeconds * 1000,
      killSignal: 'SIGKILL',
    },
    {
      program: 'sh',
      args: ['-c', 'pnpm build'],
      cwd: '/repo/worktree',
      source: '/repo/source',
      signal: controller.signal,
      timeout: defaultSetupTimeoutSeconds * 1000,
      killSignal: 'SIGKILL',
    },
    {
      program: 'sh',
      args: ['-c', 'pnpm bootstrap'],
      cwd: '/repo/worktree',
      source: '/repo/source',
      signal: controller.signal,
      timeout: 600_000,
      killSignal: 'SIGKILL',
    },
  ])
})

it('reports the command string when an object setup entry fails', async () => {
  vi.mocked(exec).mockRejectedValue(Object.assign(new Error('killed'), { stderr: 'timed out\n' }))
  await expect(
    setup(
      '/repo/source',
      '/repo/worktree',
      settings([{ command: 'pnpm bootstrap', timeout: 600 }]),
      new AbortController().signal,
    ),
  ).rejects.toThrow('Worktree setup failed: pnpm bootstrap\ntimed out\nkilled')
})
