import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { git } from '../../../lib/git.ts'
import { emit } from '../../../server/events.ts'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp } from '../../../test/helpers.ts'
import { SubmissionLanded } from '../../workspaces/api.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'

async function repository(path: string) {
  await mkdir(path, { recursive: true })
  await git(path, 'init', '-q', '-b', 'main')
  await git(path, 'config', 'user.email', 'test@example.com')
  await git(path, 'config', 'user.name', 'Test')
  await writeFile(join(path, 'a.txt'), 'one\n')
  await git(path, 'add', '-A')
  await git(path, 'commit', '-q', '-m', 'first')
  return git(path, 'rev-parse', 'HEAD')
}

it("shows a branch's commits and work tree against its target, then its landing once its worktree is gone, behind any number of later landings", async () => {
  const home = await temp('ultimate-diff-branch-')
  const project = join(home, 'project')
  const worktree = join(home, 'worktree')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(join(project, '.ultimate/settings.json'), '{}')
  const base = await repository(project)
  await git(project, 'worktree', 'add', '-q', '-b', 'ultimate/feature', worktree)
  await writeFile(join(worktree, 'committed.txt'), 'c\n')
  await git(worktree, 'add', '-A')
  await git(worktree, 'commit', '-q', '-m', 'add committed')
  await writeFile(join(worktree, 'a.txt'), 'one\ntwo\n')
  await writeFile(join(worktree, 'untracked.txt'), 'u\n')
  // The target moved on after the branch left it: its new file is not the branch's change.
  await writeFile(join(project, 'other.txt'), 'o\n')
  await git(project, 'add', '-A')
  await git(project, 'commit', '-q', '-m', 'target moved')

  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    localSetup: false,
  })
  const branch = async (conversation: number) =>
    (await post(server, '/api/extensions/diff/actions/branch', { args: { conversation } })).data
      .result
  const item = { base, source: project, target: 'main', branch: 'ultimate/feature' }
  try {
    await server.harness.commit(async (tx) => {
      const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
      index.items['7'] = { ...item, path: worktree, state: 'ready' }
      index.items['8'] = { ...item, path: join(home, 'dropped'), state: 'removed' }
    }, context)

    const working = await branch(7)
    expect(working).toMatchObject({ state: 'working', target: 'main', base })
    expect(
      working.files.map((file: { path: string; additions: number }) => [file.path, file.additions]),
    ).toEqual([
      ['a.txt', 1],
      ['committed.txt', 1],
      ['untracked.txt', 1],
    ])
    expect(working.files[0].patch).toContain('+two')
    expect(await branch(8)).toBeNull()
    expect(await branch(9)).toBeNull()

    await git(worktree, 'add', '-A')
    await git(worktree, 'commit', '-q', '-m', 'finish')
    const tip = await git(worktree, 'rev-parse', 'HEAD')
    const before = await git(project, 'rev-parse', 'main')
    await git(project, 'merge', '-q', '--no-edit', tip)
    const landed = await git(project, 'rev-parse', 'main')
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items['7'].state = 'removed'
      await emit(tx, SubmissionLanded, {
        submission: 's1',
        conversationId: 7 as ConversationId,
        at: 1 as EntryId,
        sha: landed,
        base: before,
        target: 'main',
        lander: 3 as ConversationId,
        divergence: 'None',
        title: 'Feature',
        commits: [],
        commitCount: 2,
        paths: [],
      })
    }, context)

    await server.harness.commit(async (tx) => {
      for (let other = 0; other < 201; other++)
        await emit(tx, SubmissionLanded, {
          submission: `later-${other}`,
          conversationId: (100 + other) as ConversationId,
          at: 1 as EntryId,
          sha: landed,
          base: landed,
          target: 'main',
          lander: 3 as ConversationId,
          divergence: 'None',
          title: 'Later',
          commits: [],
          commitCount: 0,
          paths: [],
        })
    }, context)

    const shipped = await branch(7)
    expect(shipped).toMatchObject({ state: 'landed', base: before, head: landed })
    expect(shipped.files.map((file: { path: string }) => file.path)).toEqual([
      'a.txt',
      'committed.txt',
      'untracked.txt',
    ])
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
