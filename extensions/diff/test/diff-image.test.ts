import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { git } from '../../../lib/git.ts'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp } from '../../../test/helpers.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'

it("reads a branch's image at its base and in its worktree, and refuses paths that are not images in it", async () => {
  const home = await temp('ultimate-diff-image-')
  const project = join(home, 'project')
  const worktree = join(home, 'worktree')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(join(project, '.ultimate/settings.json'), '{}')
  await git(project, 'init', '-q', '-b', 'main')
  await git(project, 'config', 'user.email', 'test@example.com')
  await git(project, 'config', 'user.name', 'Test')
  await writeFile(join(project, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]))
  await git(project, 'add', '-A')
  await git(project, 'commit', '-q', '-m', 'first')
  const base = await git(project, 'rev-parse', 'HEAD')
  await git(project, 'worktree', 'add', '-q', '-b', 'ultimate/feature', worktree)
  await writeFile(join(worktree, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]))

  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    localSetup: false,
  })
  const image = (args: object) =>
    post(server, '/api/extensions/diff/actions/image', { args: { conversation: 7, ...args } })
  try {
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items['7'] = {
        base,
        source: project,
        target: 'main',
        branch: 'ultimate/feature',
        path: worktree,
        state: 'ready',
      }
    }, context)

    expect((await image({ path: 'logo.png', rev: base })).data.result).toBe(
      'data:image/png;base64,iVBORwE=',
    )
    expect((await image({ path: 'logo.png' })).data.result).toBe('data:image/png;base64,iVBORwI=')
    expect((await image({ path: 'gone.png', rev: base })).data.result).toBeNull()
    for (const path of ['.ultimate/settings.json', '../worktree/logo.png', '/etc/x.png'])
      expect((await image({ path })).status).not.toBe(200)
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
