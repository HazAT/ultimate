import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { withAbortSignal } from '@earendil-works/chord/context'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { runGroup } from '../../../lib/process-group.ts'
import { landerSettings, limitsFor, runLanderCheck as run, waitForQuietMachine } from '../lander.ts'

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

it('stops the total clock while the check waits in a queue', async () => {
  vi.useFakeTimers()
  vi.mocked(runGroup).mockImplementation(async (_program, _args, options) => {
    options.onOutput('Waiting for the whole test run of pid 1 to finish.\n')
    setTimeout(() => options.onOutput('Took the whole test run lock.\n'), 100)
    await new Promise<void>((resolve) =>
      options.signal!.addEventListener('abort', () => resolve(), { once: true }),
    )
    return { code: 137, outOfMemory: false }
  })
  const ran = runLanderCheck('.', 'pnpm test', context, { stall: 1, total: 0.03 })
  await vi.advanceTimersByTimeAsync(130)
  expect((await ran).failure).toMatch(/^Timed out after 30ms\n.*\nTook the whole test run lock\.$/)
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

it('waits for a quieter machine before a check, announcing it once, and gives up at its limit', async () => {
  vi.useFakeTimers()
  const announced: string[] = []
  const announce = async (text: string) => void announced.push(text)
  const loads = [210, 40, 12]
  const quieted = waitForQuietMachine(600, new AbortController().signal, announce, () => ({
    load: loads.shift()!,
    cores: 18,
  }))
  await vi.advanceTimersByTimeAsync(30_000)
  await quieted
  expect(announced).toEqual(['waiting for a quieter machine (load 210 / 18 cores)'])
  expect(loads).toEqual([])

  let samples = 0
  const busy = waitForQuietMachine(60, new AbortController().signal, announce, () => {
    samples++
    return { load: 210, cores: 18 }
  })
  await vi.advanceTimersByTimeAsync(60_000)
  await busy
  expect(samples).toBe(5)
  expect(vi.getTimerCount()).toBe(0)
})

const settings = (checks: unknown) =>
  landerSettings({
    projectSettings: async () => ({ lander: { checks } }) as never,
  })

it('reads plain commands and commands with their own timeout from settings', async () => {
  expect(
    (
      await settings([
        'pnpm check',
        [{ command: 'pnpm test', timeout: 120 }, 'pnpm test:e2e'],
        { command: 'pnpm build', timeout: 60 },
      ])
    ).checks,
  ).toEqual([
    { command: 'pnpm check' },
    [{ command: 'pnpm test', timeout: 120 }, { command: 'pnpm test:e2e' }],
    { command: 'pnpm build', timeout: 60 },
  ])
  for (const invalid of [
    [{ command: 'pnpm test', timeout: 0 }],
    [{ command: 'pnpm test', timeout: '2m' }],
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
    expect(await run('.', 'pnpm test', context, tmpdir(), temp)).toEqual({
      summary: 'passed',
      tail: 'passed',
    })
  } finally {
    const [left] = await readdir(temp)
    if (left) await chmod(join(temp, left, 'locked'), 0o700)
    await rm(temp, { recursive: true, force: true })
  }
})
