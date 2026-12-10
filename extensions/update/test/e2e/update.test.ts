import { execFileSync } from 'node:child_process'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../../../../lib/git.ts'
import { fastForward, Refusal, standing } from '../../../../lib/fast-forward.ts'
import {
  cloneState,
  fetchIfDue,
  migrationsInRange,
  readMigrationGuides,
  resolveChannelTarget,
  SUMMARY_INPUT_CAP,
  summaryFor,
  updateMessages,
  withLock,
} from '../../clone.ts'
import { gitIn } from '../../server.ts'
import { installOwed } from '../../../../lib/packages.ts'
import { temp } from '../../../../test/helpers.ts'

async function fixture() {
  // A beforeEach that timed out kept using the next case's global paths, colliding on index.lock.
  // Each setup and its push closure must keep their own repositories, even when a timed-out setup is still running.
  const upstream = await temp('ultimate-update-up-')
  /** Commit `files` upstream; returns the new sha. */
  async function push(files: Record<string, string>, message = 'change') {
    for (const [name, body] of Object.entries(files)) {
      const path = join(upstream, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, body)
    }
    await git(upstream, 'add', '-A')
    await git(upstream, 'commit', '-q', '-m', message)
    return git(upstream, 'rev-parse', 'HEAD')
  }
  await git(upstream, 'init', '-q', '-b', 'main')
  await git(upstream, 'config', 'user.email', 'test@example.com')
  await git(upstream, 'config', 'user.name', 'Test')
  await push({ 'README.md': 'hello\n', 'pnpm-lock.yaml': 'lockfileVersion: 9\n' }, 'first')
  const clone = join(await temp('ultimate-update-clone-'), 'clone')
  await git(process.cwd(), 'clone', '-q', upstream, clone)
  await git(clone, 'config', 'user.email', 'test@example.com')
  await git(clone, 'config', 'user.name', 'Test')
  return { upstream, clone, push }
}

it('fetches only when the last fetch is an hour old', async () => {
  const { clone, push } = await fixture()
  const run = gitIn(clone)
  // A fresh clone has never fetched: due at once.
  expect(await fetchIfDue(run, clone, Date.now())).toBeUndefined()
  await push({ 'extensions/a/web.tsx': 'x\n' })
  // That fetch just happened: not due, origin/main stays where it was.
  expect(await fetchIfDue(run, clone, Date.now())).toBeUndefined()
  expect((await cloneState(run, clone, { channel: 'nightly' })).behind).toBe(0)
  // Backdate FETCH_HEAD: due now.
  const old = new Date(Date.now() - 2 * 60 * 60_000)
  await utimes(join(clone, '.git/FETCH_HEAD'), old, old)
  expect(await fetchIfDue(run, clone, Date.now())).toBeUndefined()
  const state = await cloneState(run, clone, { channel: 'nightly' })
  expect(state).toMatchObject({
    branch: 'main',
    behind: 1,
    layers: { live: true, core: false },
  })
  expect(state.commits).toHaveLength(1)
  expect(state.refused).toBeUndefined()
})

it('Check now fetches although the last fetch is recent, once among simultaneous checks', async () => {
  const { clone, push } = await fixture()
  const run = gitIn(clone)
  await fetchIfDue(run, clone, Date.now())
  await push({ 'extensions/a/web.tsx': 'x\n' })
  // Not due by the hour, but forced: origin/main moves.
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  expect((await cloneState(run, clone, { channel: 'nightly' })).behind).toBe(1)

  await push({ 'extensions/a/web.tsx': 'y\n' })
  const lock = join(clone, '.git/ultimate-update.lock')
  let fetches = 0
  const counting: typeof run = async (...args) => {
    if (args[0] === 'fetch') fetches++
    return run(...args)
  }
  const check = () => withLock(lock, () => fetchIfDue(counting, clone, Date.now(), true))
  // A second check while the first holds the lock gets nothing and fetches nothing.
  let second: unknown = 'not run'
  await withLock(lock, async () => {
    second = await check()
    return fetchIfDue(counting, clone, Date.now(), true)
  })
  expect(second).toBeUndefined()
  expect(fetches).toBe(1)
  expect((await cloneState(run, clone, { channel: 'nightly' })).behind).toBe(2)
})

it('fast-forwards a clone behind origin and reports the lockfile change', async () => {
  const { clone, push } = await fixture()
  const tip = await push({
    'server/main.ts': 'x\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9\npackages: {}\n',
  })
  let owed = false
  const result = await fastForward(gitIn(clone), async () => {
    owed = true
  })
  expect(result).toMatchObject({ behind: 1, lockfile: true, after: tip })
  expect(owed).toBe(true)
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(tip)
})

it('reports a detached HEAD as an update refusal, not a Git failure', async () => {
  const { clone } = await fixture()
  const run = gitIn(clone)
  await run('checkout', '-q', '--detach')
  expect((await standing(run)).refused).toBe('The checkout is on a detached HEAD, not main')
})

it('refuses a dirty, switched or diverged clone and leaves it alone', async () => {
  const { clone, push } = await fixture()
  await push({ 'extensions/a/web.tsx': 'x\n' })
  const run = gitIn(clone)
  const head = await git(clone, 'rev-parse', 'HEAD')

  await writeFile(join(clone, 'README.md'), 'local edit\n')
  const remote = await git(clone, 'rev-parse', 'origin/main')
  await expect(fastForward(run)).rejects.toThrow(
    new Refusal('The checkout has uncommitted changes'),
  )
  // Refused before fetching: origin's refs stay as they were.
  expect(await git(clone, 'rev-parse', 'origin/main')).toBe(remote)
  await git(clone, 'checkout', '-q', '--', 'README.md')

  // A landing that starts after the fetch is caught right before the merge.
  await expect(fastForward(run, undefined, async () => 'The lander is landing')).rejects.toThrow(
    'The lander is landing',
  )
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head)

  await git(clone, 'checkout', '-q', '-b', 'side')
  await expect(fastForward(run)).rejects.toThrow('The checkout is on side, not main')
  await git(clone, 'checkout', '-q', 'main')

  await writeFile(join(clone, 'local.txt'), 'mine\n')
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-q', '-m', 'local')
  const local = await git(clone, 'rev-parse', 'HEAD')
  await expect(fastForward(run)).rejects.toThrow('main has diverged from origin/main')
  expect(local).not.toBe(head)
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(local)
  expect((await cloneState(run, clone, { channel: 'nightly' })).refused).toBe(
    'main has diverged from origin/main',
  )
})

it('admits one holder of the clone lock among simultaneous ones, and recovers a stale sidecar', async () => {
  const { clone } = await fixture()
  const lock = join(clone, '.git/ultimate-update.lock')
  let inside = 0
  let most = 0
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      withLock(lock, async () => {
        inside++
        most = Math.max(most, inside)
        await new Promise((resolve) => setTimeout(resolve, 20))
        inside--
        return index
      }),
    ),
  )
  expect(most).toBe(1)
  expect(results.filter((result) => result !== undefined)).toHaveLength(1)
  // A sidecar left by a dead holder (no transaction behind it) never blocks the next.
  await writeFile(lock, JSON.stringify({ pid: 999999999 }))
  expect(await withLock(lock, async () => 'taken')).toBe('taken')
})

it('summarizes a clone 1,500 commits and 1.5 MB of messages behind', async () => {
  const { clone } = await fixture()
  const upstream = (await git(clone, 'remote', 'get-url', 'origin')).trim()
  const stream = Array.from({ length: 1500 }, (_, i) => {
    const message = `fix ${i}\n\n${'x'.repeat(1000)}`
    const parent = i ? '' : 'from refs/heads/main^0\n'
    return `commit refs/heads/main\ncommitter Test <test@example.com> ${i} +0000\ndata ${message.length}\n${message}\n${parent}`
  }).join('')
  execFileSync('git', ['fast-import', '--quiet'], { cwd: upstream, input: stream })
  const run = gitIn(clone)
  await git(clone, 'fetch', '-q')
  expect((await cloneState(run, clone, { channel: 'nightly' })).behind).toBe(1500)
  const inputs: string[] = []
  const summary = await summaryFor(
    join(await temp('ultimate-update-summary-'), 'summary.json'),
    'HEAD..origin/main',
    () => updateMessages(run, 'HEAD..origin/main'),
    async (input) => (inputs.push(input), 'Many fixes'),
  )
  expect(summary).toEqual(['Many fixes'])
  expect(inputs[0]).toHaveLength(SUMMARY_INPUT_CAP)
  expect(inputs[0]).toMatch(/^fix 1499\n/)
})

it('owes an install while the lockfile differs from the installed one', async () => {
  const { clone } = await fixture()
  expect(await installOwed(clone)).toBe(true)
  await mkdir(join(clone, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(join(clone, 'node_modules/.pnpm/lock.yaml'), 'lockfileVersion: 9\n')
  expect(await installOwed(clone)).toBe(false)
})

it('tracks merged CalVer release tags on stable, peels annotated tags, guards nightly->stable downgrade, and reports noReleases', async () => {
  const { upstream, clone, push } = await fixture()
  const run = gitIn(clone)

  // Before any release tag exists, stable reports noReleases quietly.
  const noReleases = await cloneState(run, clone, { channel: 'stable' })
  expect(noReleases).toMatchObject({
    channel: 'stable',
    behind: 0,
    noReleases: true,
  })
  expect(noReleases.refused).toBeUndefined()

  // Tag v2026.12.0 at base, then cut annotated v2026.12.1 + a prerelease + an unmerged side-branch v2099.1.0 + a nightly commit.
  await git(upstream, 'tag', 'v2026.12.0')
  const v2026121 = await push(
    { 'package.json': '{"name":"ultimate","version":"2026.12.1"}\n' },
    'release 2026.12.1',
  )
  await git(upstream, 'tag', '-a', 'v2026.12.1', '-m', 'Release 2026.12.1')
  await push({ 'README.md': 'nightly-1\n' }, 'nightly 1')
  await git(upstream, 'tag', 'v2027.1.0-rc.1')
  await git(upstream, 'checkout', '-q', '-b', 'side', 'v2026.12.0')
  await push({ 'side.txt': 'side\n' }, 'side commit')
  await git(upstream, 'tag', 'v2099.1.0')
  await git(upstream, 'checkout', '-q', 'main')

  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  const stableBehind = await cloneState(run, clone, { channel: 'stable' })
  expect(stableBehind).toMatchObject({
    channel: 'stable',
    latestTag: 'v2026.12.1',
    targetTag: 'v2026.12.1',
    targetVersion: '2026.12.1',
    remoteHead: v2026121,
    behind: 1,
  })

  // Fast-forward to v2026.12.1 stays attached on main (never detached HEAD).
  const moved = await fastForward(run, undefined, undefined, async (r, originDefault) => {
    const resolved = await resolveChannelTarget(r, originDefault, 'stable')
    expect(resolved.kind).toBe('ref')
    return resolved.kind === 'ref' ? { ref: resolved.ref, label: resolved.label } : undefined
  })
  expect(moved.after).toBe(v2026121)
  expect(await git(clone, 'symbolic-ref', '--short', 'HEAD')).toBe('main')

  // Move forward on nightly past v2026.12.1, then switch back to stable: downgrade guard holds without rolling back.
  await fastForward(run)
  const waiting = await cloneState(run, clone, { channel: 'stable' })
  expect(waiting).toMatchObject({
    channel: 'stable',
    latestTag: 'v2026.12.1',
    behind: 0,
    waitingForRelease: true,
  })
  expect(waiting.refused).toBeUndefined()

  // A merged hotfix tag on a side branch (ahead > 0 and behind > 0 vs tag, but HEAD is on origin/main) still waits safely.
  await git(upstream, 'checkout', '-q', '-b', 'hotfix', 'v2026.12.1')
  await push({ 'hotfix.txt': 'fix\n' }, 'hotfix 2026.12.2')
  await git(upstream, 'tag', 'v2026.12.2')
  await git(upstream, 'checkout', '-q', 'main')
  await git(upstream, 'merge', '-q', '--no-ff', 'hotfix', '-m', 'merge hotfix')
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  const waitingHotfix = await cloneState(run, clone, { channel: 'stable' })
  expect(waitingHotfix).toMatchObject({
    channel: 'stable',
    latestTag: 'v2026.12.2',
    behind: 0,
    waitingForRelease: true,
  })
  expect(waitingHotfix.refused).toBeUndefined()

  // Once v2027.1.0 is tagged on origin/main ahead of HEAD, stable catches up cleanly.
  const v202710 = await push(
    { 'package.json': '{"name":"ultimate","version":"2027.1.0"}\n' },
    'release 2027.1.0',
  )
  await git(upstream, 'tag', 'v2027.1.0')
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  const caughtUp = await cloneState(run, clone, { channel: 'stable' })
  expect(caughtUp).toMatchObject({
    channel: 'stable',
    latestTag: 'v2027.1.0',
    targetTag: 'v2027.1.0',
    remoteHead: v202710,
    behind: 3,
  })
  expect(caughtUp.waitingForRelease).toBeUndefined()
  expect(caughtUp.migrations).toBeUndefined()
})

it('detects newly added migrations/*.md (excluding README.md) pre-switch, and does not trigger on New Year version bumps', async () => {
  const { clone, push } = await fixture()
  const run = gitIn(clone)

  await push(
    {
      'package.json': '{"name":"ultimate","version":"2026.12.0"}\n',
      'migrations/README.md': '# Migrations\n',
    },
    'add readme only',
  )
  await fastForward(run)

  // Editing README.md alone never triggers a migration.
  await push({ 'migrations/README.md': '# Migrations updated\n' }, 'edit readme')
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  expect((await cloneState(run, clone, { channel: 'nightly' })).migrations).toBeUndefined()

  // Adding a real guide triggers migration and reads it pre-switch via git show.
  const guideTip = await push(
    { 'migrations/2026.12.1-flatten.md': '# Flatten\nBack up state first.\n' },
    'add migration guide',
  )
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  const withGuide = await cloneState(run, clone, { channel: 'nightly' })
  expect(withGuide.migrations).toEqual(['migrations/2026.12.1-flatten.md'])
  const read = await readMigrationGuides(run, guideTip, withGuide.migrations!)
  expect(read).toEqual({
    guides: [{ path: 'migrations/2026.12.1-flatten.md', body: '# Flatten\nBack up state first.' }],
    truncated: false,
  })

  // Once applied, modifying an existing migration guide does NOT re-trigger (--diff-filter=A).
  await fastForward(run)
  await push({ 'migrations/2026.12.1-flatten.md': '# Flatten\nTypo fix.\n' }, 'fix typo')
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  expect(await migrationsInRange(run, 'origin/main')).toEqual([])

  // Crossing a CalVer year boundary (2026 -> 2027) without a migration file does NOT trigger @ultimate.
  await push({ 'package.json': '{"name":"ultimate","version":"2027.1.0"}\n' }, 'new year release')
  expect(await fetchIfDue(run, clone, Date.now(), true)).toBeUndefined()
  expect((await cloneState(run, clone, { channel: 'nightly' })).migrations).toBeUndefined()
})
