import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { latestReleaseTag } from '../extensions/update/clone.ts'
import { nextCalVer } from '../lib/calver.ts'
import { git } from '../lib/git.ts'
import {
  applyRelease,
  formatReleaseNotes,
  githubOwnerRepo,
  gitIn,
  MAX_RELEASE_NOTES_COMMITS,
  migrationWarnings,
  planRelease,
  resolveVersion,
} from '../scripts/release.ts'
import { temp } from './helpers.ts'

async function writeFiles(root: string, files: Record<string, string>) {
  for (const [name, body] of Object.entries(files)) {
    const path = join(root, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, body)
  }
}

async function setupRepo(
  initialFiles: Record<string, string> = {
    'package.json':
      JSON.stringify({ name: 'ultimate', version: '2026.12.0', private: true }, null, 2) + '\n',
    'migrations/README.md': '# Migrations\n',
    'migrations/2026.12.0-v2.md': '# Upgrade to v2\n',
  },
) {
  const remote = await temp('ultimate-release-remote-')
  await git(remote, 'init', '-q', '--bare', '-b', 'main')

  const clone = join(await temp('ultimate-release-clone-'), 'repo')
  await git(process.cwd(), 'clone', '-q', remote, clone)
  await git(clone, 'config', 'user.email', 'test@example.com')
  await git(clone, 'config', 'user.name', 'Test')

  async function commitAndPush(
    dir: string,
    files: Record<string, string>,
    message: string,
    branch = 'main',
  ) {
    await writeFiles(dir, files)
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-q', '-m', message)
    await git(dir, 'push', '-q', '-u', 'origin', branch)
    return git(dir, 'rev-parse', 'HEAD')
  }

  await commitAndPush(clone, initialFiles, 'feat: initial v2 commit')
  await git(clone, 'remote', 'set-head', 'origin', 'main')

  async function secondClone() {
    const other = join(await temp('ultimate-release-other-'), 'repo')
    await git(process.cwd(), 'clone', '-q', remote, other)
    await git(other, 'config', 'user.email', 'other@example.com')
    await git(other, 'config', 'user.name', 'Other')
    return other
  }

  return { remote, clone, commitAndPush, secondClone }
}

const okChecks = async () => {}

it('computes UTC CalVer versions and validates overrides', () => {
  expect(nextCalVer(undefined, new Date('2026-12-11T00:00:00Z'))).toBe('2026.12.0')
  expect(nextCalVer(undefined, new Date('2027-01-05T00:00:00Z'))).toBe('2027.1.0')
  expect(nextCalVer('v2026.12.0', new Date('2026-12-31T23:59:59Z'))).toBe('2026.12.1')
  expect(nextCalVer('v2026.12.9', new Date('2026-12-31T23:59:59Z'))).toBe('2026.12.10')
  expect(nextCalVer('v2026.12.9', new Date('2027-01-01T00:00:00Z'))).toBe('2027.1.0')
  expect(() => nextCalVer('v2027.2.0', new Date('2027-01-15T00:00:00Z'))).toThrow(
    /UTC date 2027\.1 is earlier than latest release v2027\.2\.0/,
  )

  expect(resolveVersion('v2026.12.0', 'v2026.12.5')).toBe('2026.12.5')
  expect(() => resolveVersion('v2026.12.0', '2027.01.0')).toThrow(/no leading zeros/)
  expect(() => resolveVersion('v2026.12.0', '2026.12.1-rc.1')).toThrow(/YYYY\.M\.PATCH/)
  expect(() => resolveVersion('v2026.12.2', '2026.12.2')).toThrow(
    /must be newer than latest release/,
  )
  expect(() => resolveVersion('v2026.12.2', '2026.12.1')).toThrow(
    /must be newer than latest release/,
  )
})

it('formats release notes with migration callouts, truncation, compare links, and filename warnings', () => {
  expect(githubOwnerRepo('https://github.com/HazAT/ultimate.git')).toBe('HazAT/ultimate')
  expect(githubOwnerRepo('git@github.com:HazAT/ultimate.git')).toBe('HazAT/ultimate')
  expect(githubOwnerRepo('/tmp/bare-repo')).toBeUndefined()

  expect(migrationWarnings(['migrations/2026.12.0-v2.md'], '2026.12.0')).toEqual([])
  expect(migrationWarnings(['migrations/2026.12.1-rename.md'], '2027.1.0')).toEqual([
    expect.stringContaining('migrations/2026.12.1-rename.md does not start with 2027.1.0-'),
  ])

  const notes = formatReleaseNotes({
    tag: 'v2027.1.0',
    latestTag: 'v2026.12.0',
    repo: 'HazAT/ultimate',
    commits: [{ sha: '11111111', short: '1111111', subject: 'feat: shiny thing' }],
    totalCommits: 4,
    migrations: ['migrations/2027.1.0-drop-old.md'],
    extraNotes: 'Happy new year.',
  })
  expect(notes).toContain('Happy new year.')
  expect(notes).toContain('> [!IMPORTANT]')
  expect(notes).toContain(
    '[`migrations/2027.1.0-drop-old.md`](https://github.com/HazAT/ultimate/blob/v2027.1.0/migrations/2027.1.0-drop-old.md)',
  )
  expect(notes).toContain('## Changes\n\n- feat: shiny thing (1111111)\n- … and 3 more commits')
  expect(notes).toContain(
    '**Full Changelog**: https://github.com/HazAT/ultimate/compare/v2026.12.0...v2027.1.0',
  )
})

it('cuts the initial release without a redundant bump commit, then bumps and warns on subsequent releases', async () => {
  const { remote, clone, commitAndPush } = await setupRepo()

  const firstPlan = await planRelease(clone, {
    now: new Date('2026-12-11T12:00:00Z'),
    notes: 'First CalVer release.',
  })
  expect(firstPlan.tag).toBe('v2026.12.0')
  expect(firstPlan.needsVersionCommit).toBe(false)
  expect(firstPlan.migrations).toEqual(['migrations/2026.12.0-v2.md'])
  expect(firstPlan.warnings).toEqual([])
  expect(firstPlan.notes).toContain('First CalVer release.')
  expect(firstPlan.notes).toContain('> [!IMPORTANT]')
  expect(firstPlan.notes).toContain('## Changes')

  const first = await applyRelease(firstPlan, { runChecks: okChecks })
  expect(first).toEqual({ tag: 'v2026.12.0', commit: firstPlan.head, committed: false })
  expect(await git(remote, 'cat-file', '-t', 'refs/tags/v2026.12.0')).toBe('tag')
  const tagBody = await git(remote, 'tag', '-l', '--format=%(contents)', 'v2026.12.0')
  expect(tagBody).toContain('> [!IMPORTANT]')
  expect(tagBody).toContain('## Changes')
  expect(await latestReleaseTag(gitIn(clone), 'origin/main')).toEqual({
    tag: 'v2026.12.0',
    commit: firstPlan.head,
  })

  await commitAndPush(
    clone,
    {
      'migrations/2026.12.0-v2.md': '# Upgrade to v2 (typo fix)\n',
      'README.md': 'updated\n',
    },
    'fix: polish docs and migration typo',
  )
  const secondPlan = await planRelease(clone, { now: new Date('2026-12-12T12:00:00Z') })
  expect(secondPlan.tag).toBe('v2026.12.1')
  expect(secondPlan.needsVersionCommit).toBe(true)
  expect(secondPlan.migrations).toEqual([])
  expect(secondPlan.warnings).toEqual([])

  const second = await applyRelease(secondPlan, { runChecks: okChecks })
  expect(second.committed).toBe(true)
  expect(second.commit).not.toBe(secondPlan.head)
  const pkg = JSON.parse(await readFile(join(clone, 'package.json'), 'utf8')) as {
    version: string
  }
  expect(pkg.version).toBe('2026.12.1')
  expect(await git(remote, 'rev-parse', 'refs/heads/main')).toBe(second.commit)
  expect(await git(remote, 'rev-parse', 'refs/tags/v2026.12.1^{commit}')).toBe(second.commit)

  await commitAndPush(
    clone,
    { 'migrations/2026.12.2-written-in-december.md': '# Move config\n' },
    'feat: add migration guide before rollover',
  )
  const rolloverPlan = await planRelease(clone, { now: new Date('2027-01-02T00:00:00Z') })
  expect(rolloverPlan.tag).toBe('v2027.1.0')
  expect(rolloverPlan.migrations).toEqual(['migrations/2026.12.2-written-in-december.md'])
  expect(rolloverPlan.warnings).toHaveLength(1)
  expect(rolloverPlan.warnings[0]).toContain('does not start with 2027.1.0-')
  const third = await applyRelease(rolloverPlan, { runChecks: okChecks })
  expect(third.tag).toBe('v2027.1.0')
  expect(await readFile(join(clone, 'migrations/2026.12.2-written-in-december.md'), 'utf8')).toBe(
    '# Move config\n',
  )
})

it('caps commit lists in release notes without dropping total commit count', async () => {
  const { clone } = await setupRepo()
  for (let index = 1; index <= MAX_RELEASE_NOTES_COMMITS + 5; index += 1) {
    await writeFile(join(clone, 'counter.txt'), `${index}\n`)
    await git(clone, 'add', 'counter.txt')
    await git(clone, 'commit', '-q', '-m', `chore: step ${index}`)
  }
  await git(clone, 'push', '-q', 'origin', 'main')

  const plan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  expect(plan.commits).toHaveLength(MAX_RELEASE_NOTES_COMMITS)
  expect(plan.totalCommits).toBe(MAX_RELEASE_NOTES_COMMITS + 6)
  expect(plan.notes).toContain('… and 6 earlier commits')
})

it('enforces dirty tree, branch, sync, duplicate tag, empty range, and check gates', async () => {
  const { remote, clone, commitAndPush, secondClone } = await setupRepo()

  await writeFile(join(clone, 'stray.txt'), 'dirty\n')
  await expect(planRelease(clone)).rejects.toThrow(/Working tree is not clean/)
  await git(clone, 'clean', '-fdq')

  await git(clone, 'checkout', '-q', '-b', 'v2')
  await expect(planRelease(clone)).rejects.toThrow(/only from the default branch \(main\), not v2/)
  await git(clone, 'checkout', '-q', '--detach')
  await expect(planRelease(clone)).rejects.toThrow(/not a detached HEAD/)
  await git(clone, 'checkout', '-q', 'main')

  await writeFile(join(clone, 'local.txt'), 'unpushed\n')
  await git(clone, 'add', 'local.txt')
  await git(clone, 'commit', '-q', '-m', 'local commit')
  await expect(planRelease(clone)).rejects.toThrow(/1 unpushed commit ahead of origin\/main/)
  await git(clone, 'reset', '--hard', '-q', 'origin/main')

  const other = await secondClone()
  await commitAndPush(other, { 'upstream.txt': 'new\n' }, 'feat: upstream change')
  await expect(planRelease(clone)).rejects.toThrow(/behind origin\/main/)
  await git(clone, 'fetch', '-q', 'origin')
  await expect(planRelease(clone)).rejects.toThrow(/1 commit behind origin\/main/)
  await git(clone, 'pull', '--ff-only', '-q')

  const firstPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  await expect(
    applyRelease(firstPlan, {
      runChecks: async () => {
        throw new Error('pnpm check failed (exit 1)')
      },
    }),
  ).rejects.toThrow(/pnpm check failed/)
  expect(await git(remote, 'tag', '-l')).toBe('')

  await applyRelease(firstPlan, { runChecks: okChecks })
  await expect(planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })).rejects.toThrow(
    /Nothing new to release: HEAD is already tagged v2026\.12\.0/,
  )

  await commitAndPush(clone, { 'next.txt': 'change\n' }, 'feat: next')
  await git(clone, 'tag', '-a', 'v2026.12.1', '-m', 'local stray')
  await expect(planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })).rejects.toThrow(
    /Tag v2026\.12\.1 already exists locally/,
  )
  await git(clone, 'tag', '-d', 'v2026.12.1')

  await git(other, 'pull', '--ff-only', '-q')
  await git(other, 'checkout', '-q', '-b', 'unmerged')
  await commitAndPush(other, { 'side.txt': 'side\n' }, 'side', 'unmerged')
  await git(other, 'tag', '-a', 'v2026.12.1', '-m', 'collision')
  await git(other, 'push', '-q', 'origin', 'refs/tags/v2026.12.1')
  await expect(planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })).rejects.toThrow(
    /Tag v2026\.12\.1 already exists on origin/,
  )
})

it('rolls back local commit and tag when atomic push loses a race with origin', async () => {
  const { remote, clone, commitAndPush, secondClone } = await setupRepo()

  const firstPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  const other = await secondClone()
  await commitAndPush(other, { 'race1.txt': 'raced\n' }, 'feat: landed first')

  await expect(applyRelease(firstPlan, { runChecks: okChecks })).rejects.toThrow(/git push failed/)
  expect(await git(clone, 'tag', '-l', 'v2026.12.0')).toBe('')
  expect(await git(remote, 'tag', '-l', 'v2026.12.0')).toBe('')
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(firstPlan.head)

  await git(clone, 'pull', '--ff-only', '-q')
  const syncedFirst = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  await applyRelease(syncedFirst, { runChecks: okChecks })

  await commitAndPush(clone, { 'feature.txt': 'v2\n' }, 'feat: ready for patch')
  const secondPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  expect(secondPlan.needsVersionCommit).toBe(true)

  await git(other, 'pull', '--ff-only', '-q')
  await commitAndPush(other, { 'race2.txt': 'raced again\n' }, 'feat: landed during checks')

  await expect(applyRelease(secondPlan, { runChecks: okChecks })).rejects.toThrow(/git push failed/)
  expect(await git(clone, 'tag', '-l', 'v2026.12.1')).toBe('')
  expect(await git(remote, 'tag', '-l', 'v2026.12.1')).toBe('')
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(secondPlan.head)
  expect(await git(clone, 'status', '--porcelain')).toBe('')
  const pkg = JSON.parse(await readFile(join(clone, 'package.json'), 'utf8')) as {
    version: string
  }
  expect(pkg.version).toBe('2026.12.0')

  await git(clone, 'config', 'commit.gpgsign', 'true')
  await git(clone, 'config', 'gpg.program', 'false')
  await expect(applyRelease(secondPlan, { runChecks: okChecks })).rejects.toThrow(
    /git commit failed/,
  )
  expect(await git(clone, 'status', '--porcelain')).toBe('')
  const restoredPkg = JSON.parse(await readFile(join(clone, 'package.json'), 'utf8')) as {
    version: string
  }
  expect(restoredPkg.version).toBe('2026.12.0')
})

it('keeps planRelease read-only, rejects HEAD/branch movement during checks, and excludes merge commits from notes', async () => {
  const { remote, clone, commitAndPush, secondClone } = await setupRepo()

  expect(existsSync(join(clone, '.git/FETCH_HEAD'))).toBe(false)
  const firstPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  expect(firstPlan.tag).toBe('v2026.12.0')
  expect(existsSync(join(clone, '.git/FETCH_HEAD'))).toBe(false)

  const other = await secondClone()
  const otherFirst = await planRelease(other, { now: new Date('2026-12-11T12:00:00Z') })
  await applyRelease(otherFirst, { runChecks: okChecks })

  await commitAndPush(clone, { 'feature.txt': 'one\n' }, 'feat: one')
  expect(await git(clone, 'tag', '-l')).toBe('')
  const nextPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  expect(nextPlan.latestTag).toBe('v2026.12.0')
  expect(nextPlan.tag).toBe('v2026.12.1')
  expect(await git(clone, 'tag', '-l')).toBe('')
  expect(existsSync(join(clone, '.git/FETCH_HEAD'))).toBe(false)

  await expect(
    applyRelease(nextPlan, {
      runChecks: async () => {
        await writeFile(join(clone, 'moved.txt'), 'moved\n')
        await git(clone, 'add', 'moved.txt')
        await git(clone, 'commit', '-q', '-m', 'chore: concurrent commit')
      },
    }),
  ).rejects.toThrow(/Repository moved before release/)
  expect(await git(clone, 'tag', '-l', 'v2026.12.1')).toBe('')
  expect(await git(remote, 'tag', '-l', 'v2026.12.1')).toBe('')
  await git(clone, 'reset', '--hard', '-q', nextPlan.head)

  await expect(
    applyRelease(nextPlan, {
      runChecks: async () => {
        await git(clone, 'checkout', '-q', '-b', 'side')
      },
    }),
  ).rejects.toThrow(/Repository moved before release/)
  expect(await git(clone, 'symbolic-ref', '--short', 'HEAD')).toBe('side')
  await git(clone, 'checkout', '-q', 'main')

  await applyRelease(nextPlan, { runChecks: okChecks })
  const mergeOnly = await git(
    clone,
    'commit-tree',
    '-p',
    'HEAD',
    '-p',
    'HEAD~1',
    '-m',
    'Merge empty-branch',
    'HEAD^{tree}',
  )
  await git(clone, 'reset', '--hard', '-q', mergeOnly)
  await git(clone, 'push', '-q', 'origin', 'main')
  const mergeOnlyPlan = await planRelease(clone, { now: new Date('2026-12-11T12:00:00Z') })
  expect(mergeOnlyPlan.commits).toEqual([])
  expect(mergeOnlyPlan.notes).not.toContain('Merge empty-branch')
})
