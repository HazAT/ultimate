import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../../../../lib/git.ts'
import { projectHome } from '../../../../lib/project-paths.ts'
import type { ActionContext } from '../../../../server/actions.ts'
import type { ExtensionHost } from '../../../../server/extensions.ts'
import { temp } from '../../../../test/helpers.ts'
import { SubagentsApi } from '../../../subagents/api.ts'
import { WorkspacesApi } from '../../../workspaces/api.ts'
import type { Channel } from '../../refs.ts'
import { actions } from '../../server.ts'

const commit = (root: string, ...args: string[]) =>
  git(root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', ...args)

/** A clone at the app's v2026.12.3; `switchOver` adds a commit, renames origin's `main` and starts another project there. */
async function installed() {
  const home = await temp('ultimate-durable-')
  const author = join(home, 'author')
  const upstream = join(home, 'upstream.git')
  await git(home, 'init', '-q', '-b', 'main', author)
  await writeFile(join(author, 'package.json'), '{"name":"app","version":"2026.12.3"}\n')
  await git(author, 'add', '-A')
  await commit(author, '-m', 'farewell')
  await git(author, 'tag', 'v2026.12.3')
  await git(home, 'clone', '-q', '--bare', author, upstream)
  await git(author, 'remote', 'add', 'origin', upstream)
  const clone = join(home, 'clone')
  await git(home, 'clone', '-q', upstream, clone)
  const switchOver = async () => {
    await commit(author, '--allow-empty', '-m', 'after the farewell')
    await git(author, 'push', '-q', 'origin', 'main')
    await git(upstream, 'branch', '-m', 'main', 'durable')
    await git(author, 'checkout', '-q', '--orphan', 'other')
    await mkdir(join(author, 'migrations'))
    await writeFile(join(author, 'migrations/2027.1.0-other.md'), '# Another project\n')
    await git(author, 'add', '-A')
    await commit(author, '-m', 'another project')
    await git(author, 'tag', 'v2027.1.0')
    await git(author, 'push', '-q', 'origin', 'other:main', 'v2027.1.0')
    await git(upstream, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  }
  return { home, upstream, clone, switchOver }
}

/** The update actions of an Ultimate running from `clone` for `projectRoot`, on real git. */
async function ultimate(home: string, clone: string, projectRoot: string, channel: Channel) {
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(join(home, '.ultimate/settings.json'), JSON.stringify({ update: { channel } }))
  const resources = new Map<string, unknown>()
  const asked: string[] = []
  const host = {
    home: join(home, 'state'),
    userHome: home,
    ultimateRoot: clone,
    projectRoot,
    need: (api: unknown) => {
      if (api === WorkspacesApi) return { doc: {} }
      if (api === SubagentsApi) return { standing: async () => 1 }
      return { summaryModel: async () => undefined }
    },
    want: () => undefined,
    resource: (name: string, create: () => unknown) => {
      if (!resources.has(name)) resources.set(name, create())
      return resources.get(name)
    },
    coreChanged: () => false,
    system: () => ({ process: { startedAt: new Date().toISOString() } }),
    notice: () => {},
    extensions: () => [],
    emit: () => {},
    harness: () => ({
      snapshot: async () => null,
      commit: async () => {},
      conversation: async () => ({
        submit: async (input: { content: string }) => void asked.push(input.content),
      }),
    }),
  } as unknown as ExtensionHost
  const context = { host } as ActionContext
  return {
    asked,
    check: () => actions.check(null, context),
    update: (allowMigration = false) => actions.update({ allowMigration }, context),
    merge: () => actions.merge(null, context),
    upgrade: () => actions.upgrade(null, context),
  }
}

/** Everything a move must not touch; with the local refs, everything a refusal must not touch. */
const files = (clone: string) =>
  Promise.all([
    git(clone, 'rev-parse', 'HEAD'),
    git(clone, 'status', '--porcelain'),
    git(clone, 'ls-files', '--stage'),
  ])
const everything = async (clone: string) => [
  await git(clone, 'for-each-ref', '--format=%(refname) %(objectname) %(upstream)', 'refs/heads'),
  await git(clone, 'symbolic-ref', 'refs/remotes/origin/HEAD'),
  ...(await files(clone)),
]
const tracked = async (clone: string) => ({
  branch: await git(clone, 'symbolic-ref', '--short', 'HEAD'),
  upstream: await git(clone, 'rev-parse', '--abbrev-ref', '@{upstream}'),
  originHead: await git(clone, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'),
})
const onDurable = { branch: 'durable', upstream: 'origin/durable', originHead: 'origin/durable' }

it.concurrent.each<Channel>(['stable', 'nightly'])(
  'keeps a %s install on the app once origin/main is another project, moving refs only',
  async (channel) => {
    const { home, clone, switchOver } = await installed()
    const app = await ultimate(home, clone, home, channel)
    await switchOver()
    await writeFile(join(clone, 'staged'), 'mine\n')
    await git(clone, 'add', 'staged')
    await writeFile(join(clone, 'package.json'), 'my edit\n')
    const before = await files(clone)
    const state = await app.check()
    expect(await tracked(clone)).toEqual(onDurable)
    expect(await files(clone)).toEqual(before)
    expect(state).toMatchObject({
      branch: 'durable',
      latestTag: 'v2026.12.3',
      behind: channel === 'nightly' ? 1 : 0,
      refused: 'The checkout has uncommitted changes',
    })
    expect(state.migrations).toBeUndefined()

    await git(clone, 'rm', '-q', '--cached', 'staged')
    await git(clone, 'checkout', '-q', '--', 'package.json')
    expect(await app.update()).toMatchObject({ ok: true, commits: channel === 'nightly' ? 1 : 0 })
  },
)

it.concurrent('follows durable on Update now and keeps commits of its own', async () => {
  const { home, clone, switchOver } = await installed()
  await switchOver()
  await commit(clone, '--allow-empty', '-m', 'mine')
  const head = await git(clone, 'rev-parse', 'HEAD')
  const app = await ultimate(home, clone, home, 'nightly')
  expect(await app.update()).toEqual({
    ok: false,
    refused: 'durable has diverged from origin/durable',
  })
  expect(await tracked(clone)).toEqual(onDurable)
  expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head)
})

it.concurrent.each([
  ['the rename', ['branch -m main durable']],
  ['the upstream', ['branch -m main durable', 'branch -u origin/durable']],
  ['only origin/HEAD, set by hand', ['remote set-head origin durable']],
])('finishes a move that stopped after %s', async (_step, done) => {
  const { home, clone, switchOver } = await installed()
  await switchOver()
  await git(clone, 'fetch', '-q')
  for (const step of done) await git(clone, ...step.split(' '))
  await (await ultimate(home, clone, home, 'stable')).check()
  expect(await tracked(clone)).toEqual(onDurable)
})

it.concurrent.each<[string, (clone: string, upstream: string) => Promise<unknown>, string]>([
  ['a detached HEAD', (clone) => git(clone, 'checkout', '-q', '--detach'), 'on a detached HEAD'],
  ['another branch', (clone) => git(clone, 'checkout', '-q', '-b', 'side'), 'on side'],
  ['its own durable', (clone) => git(clone, 'branch', 'durable'), 'has a durable branch already'],
  [
    'another upstream',
    async (clone, upstream) => {
      await git(clone, 'remote', 'add', 'fork', upstream)
      await git(clone, 'fetch', '-q', 'fork')
      await git(clone, 'branch', '-q', '-u', 'fork/durable')
    },
    'main tracks fork/durable',
  ],
  [
    'an origin without the app',
    (_clone, upstream) => git(upstream, 'branch', '-D', 'durable'),
    'origin has no durable branch either',
  ],
  [
    'an unrelated durable',
    (_clone, upstream) => git(upstream, 'branch', '-f', 'durable', 'main'),
    'origin/durable shares none either',
  ],
])('leaves a clone with %s alone and says why', async (_name, prepare, why) => {
  const { home, upstream, clone, switchOver } = await installed()
  await switchOver()
  await prepare(clone, upstream)
  const before = await everything(clone)
  const app = await ultimate(home, clone, home, 'stable')
  const state = await app.check()
  expect(state.refused).toContain('origin/main shares no commit with this checkout')
  expect(state.refused).toContain(why)
  expect(state.refused).not.toContain('git branch -m')
  expect((await app.update(true)).ok).toBe(false)
  expect(await everything(clone)).toEqual(before)
})

it.concurrent('stays on main while origin/main is still the app, or its fetch or history cannot be read', async () => {
  const { home, upstream, clone, switchOver } = await installed()
  const app = await ultimate(home, clone, home, 'nightly')
  await git(upstream, 'branch', 'durable')
  const before = await everything(clone)
  expect((await app.check()).refused).toBeUndefined()
  expect(await everything(clone)).toEqual(before)

  await git(upstream, 'branch', '-D', 'durable')
  await switchOver()
  await git(clone, 'fetch', '-q')
  await git(clone, 'remote', 'set-url', 'origin', join(home, 'gone.git'))
  expect((await app.check()).error).toContain('gone.git')
  await app.update().catch(() => undefined)
  expect(await everything(clone)).toEqual(before)

  await git(clone, 'remote', 'set-url', 'origin', upstream)
  await writeFile(join(clone, '.git/shallow'), `${await git(clone, 'rev-parse', 'HEAD')}\n`)
  await expect(app.check()).rejects.toThrow('git fetch --unshallow')
  expect(await everything(clone)).toEqual(before)
})

it.concurrent('never moves a clone the app is developed in, nor offers it the other project', async () => {
  const { home, clone, switchOver } = await installed()
  await switchOver()
  await commit(clone, '--allow-empty', '-m', 'my feature')
  const before = await everything(clone)
  const developer = await ultimate(home, clone, clone, 'nightly')
  const state = await developer.check()
  expect(state).toMatchObject({ unrelated: true, devCheckout: true, behind: 0, commits: [] })
  expect(state.refused).toContain(
    'git branch -m main durable && git branch -u origin/durable durable && git remote set-head origin durable',
  )
  for (const key of ['merge', 'migrations', 'summary', 'latestTag', 'compare'])
    expect(state).not.toHaveProperty(key)
  await expect(developer.merge()).rejects.toThrow('shares no commit')
  await expect(developer.upgrade()).rejects.toThrow('shares no commit')
  expect(await developer.update(true)).toEqual({ ok: false, refused: state.refused })
  expect(developer.asked).toEqual([])

  const ownHome = projectHome(clone, home)
  await mkdir(ownHome, { recursive: true })
  await writeFile(join(ownHome, 'project.json'), '{}')
  const otherProject = await ultimate(home, clone, home, 'nightly')
  expect(await otherProject.check()).toMatchObject({ unrelated: true, refused: state.refused })
  await otherProject.update()
  expect(await everything(clone)).toEqual(before)
})
