import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { withAbortSignal } from '@earendil-works/chord/context'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { runGroup } from '../../../lib/process-group.ts'
import { landerSettings, limitsFor, runLanderCheck as run } from '../lander.ts'

vi.mock('../../../lib/process-group.ts', () => ({ runGroup: vi.fn<typeof runGroup>() }))
const runLanderCheck = (
  path: string,
  command: string,
  ctx: typeof context,
  limits?: Parameters<typeof run>[5],
) => run(path, command, ctx, tmpdir(), tmpdir(), limits)

afterEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
})

/** A check that prints `line` every `outputEvery` ms until it is stopped, then exits from SIGKILL. */
function hanging(outputEvery?: number, line = 'progress\n') {
  vi.useFakeTimers()
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    const timer = outputEvery ? setInterval(() => options.onOutput(line), outputEvery) : undefined
    // Like runGroup, a signal that aborted before the start stops the run at once.
    if (!options.signal!.aborted)
      await new Promise<void>((resolve) =>
        options.signal!.addEventListener('abort', () => resolve(), { once: true }),
      )
    clearInterval(timer)
    return { code: 137, outOfMemory: false }
  })
}

it('gives the check its full timeout once a complete stdout line signals admission', async () => {
  hanging(50)
  const ran = runLanderCheck('.', 'check', context, { stall: 0.1, total: 0.2, admission: 1 })
  const { env, onOutput, onStderr = onOutput, signal } = vi.mocked(runGroup).mock.calls[0][2]
  const ready = env?.ULTIMATE_LANDER_READY ?? 'missing admission marker'
  onOutput('prefix ')
  onOutput(`${ready}\n`)
  onStderr(`${ready}\n`)
  await vi.advanceTimersByTimeAsync(900)
  expect(signal!.aborted).toBe(false)

  onOutput(ready.slice(0, 10))
  onStderr('admission progress\n')
  onOutput(`${ready.slice(10)}\n`)
  await vi.advanceTimersByTimeAsync(199)
  expect(signal!.aborted).toBe(false)
  onOutput(`${ready}\n`)
  await vi.advanceTimersByTimeAsync(1)
  expect(await ran).toMatchObject({ cause: 'Timed out after 200ms', timedOut: true })
  expect(vi.getTimerCount()).toBe(0)
})

it('times out admission even when the waiting check keeps printing', async () => {
  hanging(50)
  const ran = runLanderCheck('.', 'check', context, { stall: 0.1, total: 0.2, admission: 1 })
  await vi.advanceTimersByTimeAsync(1000)
  expect(await ran).toMatchObject({
    cause: 'Timed out waiting for check admission after 1.0s',
    timedOut: true,
  })
  expect(vi.getTimerCount()).toBe(0)
})

it('fails a check that exits zero without a complete admission line', async () => {
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    options.onOutput(options.env!.ULTIMATE_LANDER_READY ?? 'missing admission marker')
    return { code: 0, outOfMemory: false }
  })
  const ran = await runLanderCheck('.', 'check', context, { stall: 1, total: 1, admission: 1 })
  expect(ran).toMatchObject({ cause: 'Check exited without signaling admission' })
})

it('stops a silent check at the stall limit', async () => {
  hanging()
  const ran = runLanderCheck('.', 'sleep', context, { stall: 0.1, total: 0.3 })
  await vi.advanceTimersByTimeAsync(100)
  expect((await ran).failure).toContain('Stalled: no output for')
  expect(vi.getTimerCount()).toBe(0)
})

it('resets the stall timer on output but stops continuous output at the total limit', async () => {
  hanging(50)
  const ran = runLanderCheck('.', 'print', context, { stall: 0.1, total: 0.3 })
  await vi.advanceTimersByTimeAsync(300)
  expect((await ran).failure).toMatch(/^Timed out after 300ms\nprogress/)
  expect(vi.getTimerCount()).toBe(0)
})

it('defaults to a 2-minute stall and a 10-minute total cap', async () => {
  hanging()
  const silent = runLanderCheck('.', 'sleep', context)
  await vi.advanceTimersByTimeAsync(2 * 60 * 1000)
  expect((await silent).failure).toBe('Stalled: no output for 2m, stopped')
  hanging(60 * 1000)
  const printing = runLanderCheck('.', 'print', context)
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
  expect((await printing).failure).toMatch(/^Timed out after 10m\nprogress/)
  expect(vi.getTimerCount()).toBe(0)
})

it('stops a printing check at its own timeout, not the default cap', async () => {
  hanging(10 * 1000)
  const limits = limitsFor({ command: 'pnpm test', timeout: 120 }, { stall: 120, total: 600 })
  expect(limits).toEqual({ stall: 120, total: 120 })
  const ran = runLanderCheck('.', 'pnpm test', context, limits)
  await vi.advanceTimersByTimeAsync(119 * 1000)
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  await vi.advanceTimersByTimeAsync(1000)
  expect((await ran).failure).toMatch(/^Timed out after 2m\n/)
  // A short timeout also caps the stall limit, and a check without one keeps the defaults.
  expect(limitsFor({ command: 'x', timeout: 30 }, { stall: 120, total: 600 })).toEqual({
    stall: 30,
    total: 30,
  })
  expect(limitsFor({ command: 'x' }, { stall: 120, total: 600 })).toEqual({
    stall: 120,
    total: 600,
  })
})

it('names the tests that failed before the watchdog fired, even when they left the tail', async () => {
  hanging(
    10,
    ' \u001b[31mFAIL\u001b[39m  test/cloud-lease.test.ts > hangs on a lease\n' +
      'noise\n'.repeat(600),
  )
  const ran = runLanderCheck('.', 'pnpm test', context, { stall: 1, total: 0.05 })
  await vi.advanceTimersByTimeAsync(50)
  const failure = (await ran).failure!
  expect(failure).toMatch(
    /^Timed out after 50ms\nFailed tests so far:\nFAIL {2}test\/cloud-lease.test.ts > hangs on a lease\nnoise/,
  )
  expect(failure.match(/FAIL/g)).toHaveLength(1)
})

it('names the failed tests of a check that exits nonzero', async () => {
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    options.onOutput(
      ' \u001b[41mFAIL\u001b[49m  \u001b[43m solid-dom \u001b[49m test/models.test.ts > falls back on logout\n' +
        'noise\n'.repeat(600) +
        Array.from({ length: 20 }, (_, n) => ` × retry ${n} 12ms\n`).join(''),
    )
    return { code: 1, outOfMemory: false }
  })
  const ran = await runLanderCheck('.', 'pnpm test', context)
  expect(ran.failure).toMatch(/^exit 1\nFailed tests:\n× retry 0 12ms\n/)
  expect('cause' in ran && ran.cause).toBe(
    'exit 1: solid-dom test/models.test.ts > falls back on logout',
  )
})

const settings = (checks: unknown) =>
  landerSettings({
    projectSettings: async () => ({ lander: { checks } }) as never,
  })

it('reads plain commands and per-check timeout and admission limits from settings', async () => {
  expect(
    (
      await settings([
        'pnpm check',
        [{ command: 'pnpm test', timeout: 120 }, 'pnpm test:e2e'],
        { command: 'pnpm build', timeout: 60, admission: true },
        { command: 'pnpm lint', admission: 100 },
      ])
    ).checks,
  ).toEqual([
    { command: 'pnpm check' },
    [{ command: 'pnpm test', timeout: 120 }, { command: 'pnpm test:e2e' }],
    { command: 'pnpm build', timeout: 60, admission: 1800 },
    { command: 'pnpm lint', admission: 100 },
  ])
  for (const invalid of [
    [{ command: 'pnpm test', timeout: 0 }],
    [{ command: 'pnpm test', timeout: '2m' }],
    [{ command: 'pnpm test', admission: 0 }],
    [{ command: 'pnpm test', admission: 2147484 }],
    [{ command: 'pnpm test', admission: '30m' }],
    [{ timeout: 60 }],
    [[]],
    'pnpm test',
  ])
    await expect(settings(invalid)).rejects.toThrow('lander.checks must be')
})

it('preserves task cancellation instead of reporting a watchdog failure', async () => {
  hanging()
  const controller = new AbortController()
  const ran = runLanderCheck('.', 'sleep', withAbortSignal(controller.signal, context))
  controller.abort(new Error('task cancelled'))
  await expect(ran).rejects.toThrow('task cancelled')
  expect(vi.getTimerCount()).toBe(0)
})

it('names a check the kernel killed for memory as out of memory', async () => {
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    options.onOutput(' × test/a.test.ts > runs 12ms\n')
    return { code: 137, outOfMemory: true }
  })
  const failure = (await runLanderCheck('.', 'pnpm test', context)).failure!
  expect(failure).toMatch(/^Out of memory: exit 137\nFailed tests so far:\n× test\/a.test.ts/)
})

it('keeps successful summaries and clears both timers', async () => {
  vi.useFakeTimers()
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    options.onOutput('first\nlast\n')
    return { code: 0, outOfMemory: false }
  })
  expect(await runLanderCheck('.', 'print', context)).toEqual({ summary: 'last' })
  expect(vi.getTimerCount()).toBe(0)
})

it('gives each check its own TMPDIR in the given directory and removes it afterwards', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'lander-tmp-'))
  let seen: string | undefined
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    seen = options.env?.TMPDIR
    await writeFile(join(seen!, 'left'), '')
    return { code: 1, outOfMemory: false }
  })
  await run('.', 'pnpm test', context, tmpdir(), temp)
  expect(seen && dirname(seen)).toBe(temp)
  expect(await readdir(temp)).toEqual([])
})

it('keeps the result of a check whose TMPDIR cannot be removed', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'lander-tmp-'))
  // A process the check left behind can keep writing into its TMPDIR, so removing it fails with ENOTEMPTY. A
  // read-only folder fails the removal the same way, without a real process or a wait.
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    const locked = join(options.env!.TMPDIR!, 'locked')
    await mkdir(join(locked, 'file'), { recursive: true })
    await chmod(locked, 0o500)
    options.onOutput('passed\n')
    return { code: 0, outOfMemory: false }
  })
  try {
    expect(await run('.', 'pnpm test', context, tmpdir(), temp)).toEqual({ summary: 'passed' })
  } finally {
    const [left] = await readdir(temp)
    if (left) await chmod(join(temp, left, 'locked'), 0o700)
    await rm(temp, { recursive: true, force: true })
  }
})
