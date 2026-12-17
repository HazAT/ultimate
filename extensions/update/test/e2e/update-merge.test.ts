import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { git } from '../../../../lib/git.ts'
import { readSettings, userSettingsPath } from '../../../../lib/settings.ts'
import { context } from '../../../../server/harness.ts'
import { Standing } from '../../../subagents/api.ts'
import { Workspaces } from '../../../workspaces/workspaces.ts'
import { fauxServer, post, sourceCopy, temp } from '../../../../test/helpers.ts'

const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterAll(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const commit = (root: string, ...args: string[]) =>
  git(root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', ...args)

/** A copy of Ultimate whose `main` has one commit of its own and lacks one new commit on origin. */
async function diverged(home: string) {
  const root = await sourceCopy(home)
  // This repository's own project settings turn update off; the copy tests it with none.
  await rm(join(root, '.ultimate/settings.json'))
  await git(root, 'init', '-q', '-b', 'main')
  await git(root, 'add', '-A')
  await commit(root, '-m', 'base')
  const upstream = join(home, 'upstream.git')
  await git(home, 'clone', '-q', '--bare', root, upstream)
  await git(root, 'remote', 'add', 'origin', upstream)
  await commit(root, '--allow-empty', '-m', 'upstream')
  await git(root, 'push', '-q', 'origin', 'HEAD:main')
  await git(root, 'reset', '-q', '--hard', 'HEAD~1')
  await commit(root, '--allow-empty', '-m', 'local')
  await git(root, 'fetch', '-q', 'origin')
  await git(root, 'remote', 'set-head', 'origin', 'main')
  return root
}

async function serve(home: string, ultimateRoot: string, projectRoot: string) {
  const server = await fauxServer({
    ultimateRoot,
    projectRoot,
    home: join(home, 'state'),
    userHome: home,
  })
  servers.push(server)
  return server
}

it.concurrent('asks @ultimate once to merge origin into a diverged clone that is the project', async () => {
  const home = await temp()
  const root = await diverged(home)
  const server = await serve(home, root, root)
  const state = await post(server, '/api/extensions/update/actions/state', {})
  expect(state.data.result).toMatchObject({
    branch: 'main',
    ahead: 1,
    behind: 1,
    refused: 'main has diverged from origin/main',
    merge: true,
  })
  for (let click = 0; click < 2; click++) {
    const merged = await post(server, '/api/extensions/update/actions/merge', {})
    expect(merged.status).toBe(200)
    await server.harness.waitForIdle(context)
  }
  const standing = await server.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context)
  const conversation = (await server.harness.conversation(standing!.ultimate, context))!
  const messages = JSON.stringify((await conversation.context(context)).messages)
  expect(messages.match(/Update with @ultimate: main in /g)).toHaveLength(1)
  expect(messages).toContain('a normal git merge origin/main, never a rebase')
  expect(messages).toContain('workspace submit')

  // Any other refusal keeps its own text and offers no merge.
  await writeFile(join(root, 'README.md'), 'local edit\n')
  // The merge action reads the clone again rather than the last check.
  const refused = await post(server, '/api/extensions/update/actions/merge', {})
  expect(refused.status).not.toBe(200)
  expect(JSON.stringify(refused.data)).toContain('The checkout has uncommitted changes')
})

it.concurrent('offers no merge while the lander is landing into the clone', async () => {
  const home = await temp()
  const root = await diverged(home)
  const server = await serve(home, root, root)
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.push({
      source: await realpath(root),
      state: 'landing',
    } as never)
  }, context)
  const state = await post(server, '/api/extensions/update/actions/state', {})
  expect(state.data.result).toMatchObject({ refused: 'main has diverged from origin/main' })
  expect(state.data.result.merge).toBeUndefined()
  expect((await post(server, '/api/extensions/update/actions/merge', {})).status).not.toBe(200)
})

it.concurrent('offers no merge where the clone is not the project', async () => {
  const home = await temp()
  const root = await diverged(home)
  const project = join(home, 'project')
  await mkdir(project)
  const server = await serve(home, root, project)
  await post(server, '/api/extensions/update/actions/set-channel', { args: { channel: 'nightly' } })
  const state = await post(server, '/api/extensions/update/actions/state', {})
  expect(state.data.result).toMatchObject({ refused: 'main has diverged from origin/main' })
  expect(state.data.result.merge).toBeUndefined()
  const merge = await post(server, '/api/extensions/update/actions/merge', {})
  expect(merge.status).not.toBe(200)
})

it.concurrent('persists channel switches, guards migrations pre-switch, hands guides to @ultimate, and applies with allowMigration', async () => {
  const home = await temp()
  const root = await sourceCopy(home)
  await rm(join(root, '.ultimate/settings.json'))
  const manifest = join(root, 'package.json')
  await writeFile(
    manifest,
    (await readFile(manifest, 'utf8')).replace(/"version": "[^"]+"/, '"version": "2026.12.0"'),
  )
  await git(root, 'init', '-q', '-b', 'main')
  await git(root, 'add', '-A')
  await commit(root, '-m', 'base')
  const baseHead = await git(root, 'rev-parse', 'HEAD')
  const upstream = join(home, 'upstream.git')
  await git(home, 'clone', '-q', '--bare', root, upstream)
  await git(root, 'remote', 'add', 'origin', upstream)
  await git(root, 'fetch', '-q', 'origin')
  await git(root, 'remote', 'set-head', 'origin', 'main')

  // Prepare an upstream working clone to push tagged releases + migration guide.
  const pusher = join(home, 'pusher')
  await git(home, 'clone', '-q', upstream, pusher)
  await git(pusher, 'tag', 'v2026.12.0')
  await git(pusher, 'push', '-q', 'origin', 'v2026.12.0')
  await mkdir(join(pusher, 'migrations'), { recursive: true })
  await writeFile(
    join(pusher, 'migrations/2026.12.1-breaking.md'),
    '# 2026.12.1 Breaking Change\nBack up settings before switching.\n',
  )
  const pkg = await readFile(join(pusher, 'package.json'), 'utf8')
  await writeFile(
    join(pusher, 'package.json'),
    pkg.replace('"version": "2026.12.0"', '"version": "2026.12.1"'),
  )
  await git(pusher, 'add', '-A')
  await commit(pusher, '-m', 'release 2026.12.1 with migration')
  const vNext = await git(pusher, 'rev-parse', 'HEAD')
  await git(pusher, 'tag', '-a', 'v2026.12.1', '-m', 'Release 2026.12.1')
  await git(pusher, 'push', '-q', 'origin', 'main', 'v2026.12.1')

  const project = join(home, 'project')
  await mkdir(project)
  const server = await serve(home, root, project)

  // Before fetching, update catches the newly pushed migration *after* fetch and refuses without moving HEAD!
  const refusedBeforeCheck = await post(server, '/api/extensions/update/actions/update', {})
  expect(refusedBeforeCheck.status).toBe(200)
  expect(refusedBeforeCheck.data.result).toMatchObject({ ok: false })
  expect(refusedBeforeCheck.data.result.refused).toContain('migrations/2026.12.1-breaking.md')
  expect(refusedBeforeCheck.data.result.refused).toContain('allowMigration: true')
  expect(await git(root, 'rev-parse', 'HEAD')).toBe(baseHead)

  // State now reflects stable channel + v2026.12.1 + migration guide.
  const state = await post(server, '/api/extensions/update/actions/state', {})
  expect(state.data.result).toMatchObject({
    channel: 'stable',
    version: '2026.12.0',
    targetVersion: '2026.12.1',
    targetTag: 'v2026.12.1',
    behind: 1,
    migrations: ['migrations/2026.12.1-breaking.md'],
  })

  // Upgrade hands the guide pre-switch to @ultimate (even when projectRoot !== ultimateRoot) and deduplicates clicks.
  for (let click = 0; click < 2; click++) {
    const upgraded = await post(server, '/api/extensions/update/actions/upgrade', {})
    expect(upgraded.status).toBe(200)
    await server.harness.waitForIdle(context)
  }
  const standing = await server.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context)
  const conversation = (await server.harness.conversation(standing!.ultimate, context))!
  const messages = JSON.stringify((await conversation.context(context)).messages)
  expect(messages.match(/Upgrade with @ultimate:/g)).toHaveLength(1)
  expect(messages).toContain('Back up settings before switching.')
  expect(messages).toContain('allowMigration: true')
  expect(await git(root, 'rev-parse', 'HEAD')).toBe(baseHead)

  // Applying with allowMigration: true fast-forwards cleanly to v2026.12.1 on main.
  const applied = await post(server, '/api/extensions/update/actions/update', {
    args: { allowMigration: true },
  })
  expect(applied.status).toBe(200)
  expect(applied.data.result).toMatchObject({ ok: true, commits: 1 })
  expect(await git(root, 'rev-parse', 'HEAD')).toBe(vNext)
  expect(await git(root, 'symbolic-ref', '--short', 'HEAD')).toBe('main')

  // Switching channel writes ~/.ultimate/settings.json.
  const switched = await post(server, '/api/extensions/update/actions/set-channel', {
    args: { channel: 'nightly' },
  })
  expect(switched.status).toBe(200)
  expect(switched.data.result).toMatchObject({ channel: 'nightly' })
  expect((await readSettings(userSettingsPath(home))).update).toEqual({ channel: 'nightly' })
})
