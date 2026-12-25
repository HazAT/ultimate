import type { ConversationId } from '@earendil-works/pi-durable'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { loadProjectContextFiles, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve as resolvePath } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import instance, {
  linkHome,
  previewEnv,
  previewWorkspace,
  remember,
  seedUserHome,
  stopped,
} from '../server.ts'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { prepareHarness } from '../../../server/harness.ts'
import { saveDefinition } from '../../../lib/agents.ts'
import { writeFamilies } from '../../../lib/families-settings.ts'
import { writeJson } from '../../../lib/json-file.ts'
import { until } from '../../../test/helpers.ts'
import { at, label } from '../links.web.ts'
import type { PreviewsService } from '../../conversations/api.ts'

const homes: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})
/** A host with its own resources over `home`, as a fresh process over the same home would be. */
function hostOver(home: string) {
  const resources = new Map<string, unknown>()
  return {
    home,
    resource: <T>(key: string, create: () => T) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
  }
}
const preview = (port: number, conversationId = 1) => ({
  id: `p${port}-${conversationId}`,
  url: `http://127.0.0.1:${port}`,
  conversationId: conversationId as ConversationId,
})

it('previews the nearest owner worktree of a subagent, else the host checkout', async () => {
  // Branch 10 has a worktree; 11 is its subagent and 12 a subagent of that. 20 owns 21, neither isolated.
  const owners: Record<number, number> = { 11: 10, 12: 11, 21: 20 }
  const branch = { path: '/worktrees/10', state: 'ready' }
  const host = {
    harness: () => ({
      commit: async <T>(run: (tx: unknown) => Promise<T>) =>
        run({
          conversation: async (id: ConversationId) =>
            owners[id] === undefined ? { id } : { id, owner: { conversationId: owners[id] } },
        }),
    }),
  }
  const workspaces = { get: async (id: ConversationId) => (id === 10 ? branch : undefined) }
  const resolve = (id: number) =>
    previewWorkspace(host as never, workspaces as never, id as ConversationId, BACKGROUND_CONTEXT)
  expect(await resolve(11)).toBe(branch)
  expect(await resolve(12)).toBe(branch)
  expect(await resolve(21)).toBeUndefined()
})

it('isolates preview cloud environment and host identity', () => {
  const parent = {
    PATH: '/bin',
    ULTIMATE_SUPERVISED: '1',
    ULTIMATE_PUBLIC_URL: 'https://parent.example',
    ULTIMATE_GENERATION: '7',
    ULTIMATE_PREVIOUS_BUILD: 'parent-build',
    ULTIMATE_HOME: '/parent/state',
    ULTIMATE_PROJECT: '/parent/project',
    HOME: '/parent/user',
    ULTIMATE_USER_HOME: '/parent/config',
    ULTIMATE_PORT: '4747',
    ULTIMATE_NO_OPEN: '0',
    ULTIMATE_INSTANCE_OWNER: '111',
    ULTIMATE_PREVIEW_PARENT_ORIGINS: '["http://127.0.0.1:1111"]',
    ULTIMATE_CLOUD_URL: 'wss://parent.example/sync',
    ULTIMATE_CLOUD_TOKEN: 'parent-token',
    ULTIMATE_CLOUD_MACHINE: 'parent-machine',
  }
  const before = { ...parent }
  const child = previewEnv(parent, {
    home: '/preview/state',
    project: '/preview/project',
    userHome: '/preview/user',
    ownerPid: 222,
    parentOrigins: ['http://127.0.0.1:4747', 'https://parent.example:4747'],
  })
  expect(child).not.toHaveProperty('ULTIMATE_CLOUD_URL')
  expect(child).not.toHaveProperty('ULTIMATE_CLOUD_TOKEN')
  expect(child).not.toHaveProperty('ULTIMATE_CLOUD_MACHINE')
  expect(child).toEqual({
    PATH: '/bin',
    ULTIMATE_HOME: '/preview/state',
    ULTIMATE_PROJECT: '/preview/project',
    HOME: '/preview/user',
    ULTIMATE_USER_HOME: '/preview/user',
    PI_CODING_AGENT_DIR: '/preview/user/.pi/agent',
    ULTIMATE_PORT: '0',
    ULTIMATE_NO_OPEN: '1',
    ULTIMATE_INSTANCE_OWNER: '222',
    ULTIMATE_PREVIEW_PARENT_ORIGINS: '["http://127.0.0.1:4747","https://parent.example:4747"]',
  })
  expect(parent).toEqual(before)
})

// Regression: preview clicks moved an agent in a linked ~/.ultimate/agents/*.md and saved a linked
// model-families.json, both kept in the user's dotfiles repository.
it("keeps a preview's agent and family writes out of the user's linked config", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-user-'))
  homes.push(root)
  const [dotfiles, user, copy] = ['dotfiles', 'user', 'preview'].map((name) => join(root, name))
  const agent = '---\nname: helper\ndescription: Helps\n---\nHelp.\n'
  await mkdir(join(dotfiles, 'agents'), { recursive: true })
  await mkdir(join(user, '.ultimate/agents'), { recursive: true })
  await writeFile(join(dotfiles, 'agents/helper.md'), agent)
  await writeFile(join(dotfiles, 'model-families.json'), '{}\n')
  await symlink(join(dotfiles, 'agents/helper.md'), join(user, '.ultimate/agents/helper.md'))
  await symlink(join(dotfiles, 'model-families.json'), join(user, '.ultimate/model-families.json'))

  await seedUserHome(user, copy)
  const runtime = await ModelRuntime.create()
  await saveDefinition(
    { projectRoot: root, userHome: copy },
    runtime,
    'user',
    'helper',
    { description: 'Moved' },
    'Help.',
  )
  await writeFamilies(copy, root, {})

  expect(await readFile(join(dotfiles, 'agents/helper.md'), 'utf8')).toBe(agent)
  expect(await readFile(join(dotfiles, 'model-families.json'), 'utf8')).toBe('{}\n')
  expect(await readFile(join(copy, '.ultimate/agents/helper.md'), 'utf8')).toContain('Moved')
  expect(await readFile(join(copy, '.ultimate/model-families.json'), 'utf8')).toContain('recent')
  // Every preview and the host pick Tailscale ports in one registry, even one the preview creates.
  await writeJson(join(copy, '.ultimate/tailscale.json'), { ports: {} })
  expect(await readFile(join(user, '.ultimate/tailscale.json'), 'utf8')).toContain('ports')
})

// Regression: a test server refreshed a provider catalog into the user's live models-store.json, kept in the Pi agent
// folder that a preview shares for its logins.
it("refreshes a preview's model catalogs into its own copy of the user's cache", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-catalog-'))
  homes.push(root)
  const [user, copy, pi] = ['user', 'preview', 'pi'].map((name) => join(root, name))
  await mkdir(join(user, '.ultimate'), { recursive: true })
  await mkdir(pi)
  const live = `${JSON.stringify({ kept: { models: [], checkedAt: 1 } })}\n`
  await writeFile(join(pi, 'models-store.json'), live)
  vi.stubEnv('PI_CODING_AGENT_DIR', pi)

  await seedUserHome(user, copy)
  vi.stubEnv('ULTIMATE_USER_HOME', copy)
  const { modelRuntime } = await prepareHarness({ ultimateRoot: root, home: join(root, 'home') })
  modelRuntime.registerNativeProvider({
    ...fauxProvider().provider,
    id: 'catalog',
    refreshModels: async (refresh) => {
      await refresh.publish({ persist: { models: [], checkedAt: 2 } })
    },
  })
  await modelRuntime.refresh({ providers: ['catalog'], allowNetwork: false })
  const store = join(copy, '.ultimate/models-store.json')
  await until(async () => (await readFile(store, 'utf8')).includes('catalog'))

  expect(await readFile(join(pi, 'models-store.json'), 'utf8')).toBe(live)
  expect(JSON.parse(await readFile(store, 'utf8'))).toEqual({
    kept: { models: [], checkedAt: 1 },
    catalog: { models: [], checkedAt: 2 },
  })
})

// Regression: a preview agent's bash `~` and write tool `~/…` reached the user's real ~/.ultimate/skills.
it("keeps a preview's ~/.ultimate private while sharing the rest of the home", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-home-'))
  homes.push(root)
  const [user, copy] = ['user', 'preview'].map((name) => join(root, name))
  await mkdir(join(user, '.ultimate/skills'), { recursive: true })

  await seedUserHome(user, copy)
  await linkHome(user, copy)
  await linkHome(user, copy)
  const { HOME } = previewEnv({}, { home: root, project: root, userHome: copy, ownerPid: 1 })
  await mkdir(join(HOME!, '.ultimate/skills/leak'))
  await writeFile(join(HOME!, '.ultimate/skills/leak/SKILL.md'), 'x')

  expect(await readFile(join(copy, '.ultimate/skills/leak/SKILL.md'), 'utf8')).toBe('x')
  await expect(readFile(join(user, '.ultimate/skills/leak/SKILL.md'))).rejects.toThrow('ENOENT')
})

// Regression: a gateway test added a provider to a preview's ~/.pi/agent/models.json and edited the user's tracked file.
it('gives a preview its own Pi models.json and settings.json while sharing logins', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-pi-'))
  homes.push(root)
  const [user, copy] = ['user', 'preview'].map((name) => join(root, name))
  const pi = join(user, '.pi/agent')
  await mkdir(join(user, '.ultimate'), { recursive: true })
  await mkdir(pi, { recursive: true })
  await writeFile(join(pi, 'models.json'), '{"providers":{}}')
  await writeFile(join(pi, 'settings.json'), '{}')
  await writeFile(join(pi, 'auth.json'), '{"login":true}')
  vi.stubEnv('PI_CODING_AGENT_DIR', pi)

  await seedUserHome(user, copy)
  await linkHome(user, copy)
  const env = previewEnv({}, { home: root, project: root, userHome: copy, ownerPid: 1 })
  await writeFile(join(env.HOME!, '.pi/agent/models.json'), '{"providers":{"gateway":{}}}')
  await writeFile(join(env.HOME!, '.pi/agent/settings.json'), '{"x":1}')
  await writeFile(join(env.HOME!, '.pi/agent/auth.json'), '{"login":"refreshed"}')

  expect(await readFile(join(pi, 'models.json'), 'utf8')).toBe('{"providers":{}}')
  expect(await readFile(join(pi, 'settings.json'), 'utf8')).toBe('{}')
  expect(await readFile(join(pi, 'auth.json'), 'utf8')).toBe('{"login":"refreshed"}')
  expect(env.PI_CODING_AGENT_DIR).toBe(join(env.HOME!, '.pi/agent'))
})

// Regression: skills linked into a read-only store were copied read-only, and the preview's cleanup failed on them.
it('copies linked read-only skills into the preview as owner-writable files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-readonly-'))
  homes.push(root)
  const [store, user, copy] = ['store', 'user', 'preview'].map((name) => join(root, name))
  await mkdir(join(store, 'locked'), { recursive: true })
  await writeFile(join(store, 'locked/SKILL.md'), 'x')
  await chmod(join(store, 'locked/SKILL.md'), 0o444)
  await chmod(join(store, 'locked'), 0o555)
  await mkdir(join(user, '.ultimate/skills'), { recursive: true })
  await symlink(join(store, 'locked'), join(user, '.ultimate/skills/locked'))

  await seedUserHome(user, copy)
  await rm(join(copy, '.ultimate/skills/locked'), { recursive: true })

  expect(await readFile(join(store, 'locked/SKILL.md'), 'utf8')).toBe('x')
  await chmod(join(store, 'locked'), 0o755)
})

// Regression: previews dropped ~/.ultimate/AGENTS.md (and CLAUDE.md), so agents in previews ran
// without the user's machine-wide instructions.
it("copies the user's personal instructions into a preview without leaking writes back", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-instructions-'))
  homes.push(root)
  const [dotfiles, user, copy, project] = ['dotfiles', 'user', 'preview', 'project'].map((name) =>
    join(root, name),
  )
  await mkdir(dotfiles, { recursive: true })
  await mkdir(join(user, '.ultimate'), { recursive: true })
  await mkdir(project, { recursive: true })
  await writeFile(join(dotfiles, 'AGENTS.md'), 'Never print secrets.\n')
  await symlink(join(dotfiles, 'AGENTS.md'), join(user, '.ultimate/AGENTS.md'))
  await writeFile(join(user, '.ultimate/CLAUDE.md'), 'Claude instructions.\n')

  await seedUserHome(user, copy)

  const loaded = loadProjectContextFiles({ cwd: project, agentDir: join(copy, '.ultimate') })
  expect(loaded[0]).toEqual({
    path: join(copy, '.ultimate/AGENTS.md'),
    content: 'Never print secrets.\n',
  })
  expect(await readFile(join(copy, '.ultimate/CLAUDE.md'), 'utf8')).toBe('Claude instructions.\n')
  await writeFile(join(copy, '.ultimate/AGENTS.md'), 'Edited in preview.\n')
  expect(await readFile(join(dotfiles, 'AGENTS.md'), 'utf8')).toBe('Never print secrets.\n')
})

// Regression: previews wrote through linked ~/.ultimate/extensions/* into the user's dotfiles repository.
it("gives a preview a private copy of the user's linked extensions", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-extensions-'))
  homes.push(root)
  const [dotfiles, user, copy] = ['dotfiles', 'user', 'preview'].map((name) => join(root, name))
  await mkdir(join(dotfiles, 'shell'), { recursive: true })
  await writeFile(join(dotfiles, 'shell/server.ts'), 'live')
  await mkdir(join(user, '.ultimate/extensions'), { recursive: true })
  await symlink(join(dotfiles, 'shell'), join(user, '.ultimate/extensions/shell'))

  await seedUserHome(user, copy)
  await writeFile(join(copy, '.ultimate/extensions/shell/server.ts'), 'edited')

  expect(await readFile(join(dotfiles, 'shell/server.ts'), 'utf8')).toBe('live')
  expect(await readFile(join(copy, '.ultimate/extensions/shell/server.ts'), 'utf8')).toBe('edited')
})

// Regression: a linked machine extension's node_modules and .git were dereferenced into the preview
// staging directory in the tmpdir: 4.6 GB there on one machine, and ENOSPC.
it("leaves a linked extension's node_modules and git history out of the preview copy", async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-vendored-'))
  homes.push(root)
  const [checkout, user, copy] = ['checkout', 'user', 'preview'].map((name) => join(root, name))
  await mkdir(join(checkout, 'shell/node_modules/pkg'), { recursive: true })
  await mkdir(join(checkout, 'shell/.git'), { recursive: true })
  await writeFile(join(checkout, 'shell/server.ts'), 'live')
  await writeFile(join(checkout, 'shell/node_modules/pkg/index.js'), 'pkg')
  await writeFile(join(checkout, 'shell/.git/HEAD'), 'ref: refs/heads/main')
  await mkdir(join(user, '.ultimate/extensions'), { recursive: true })
  await symlink(join(checkout, 'shell'), join(user, '.ultimate/extensions/shell'))

  await seedUserHome(user, copy)

  const copied = join(copy, '.ultimate/extensions/shell')
  expect(await readFile(join(copied, 'server.ts'), 'utf8')).toBe('live')
  expect(existsSync(join(copied, 'node_modules'))).toBe(false)
  expect(existsSync(join(copied, '.git'))).toBe(false)
  expect(await readFile(join(checkout, 'shell/node_modules/pkg/index.js'), 'utf8')).toBe('pkg')
  expect(await readFile(join(checkout, 'shell/.git/HEAD'), 'utf8')).toBe('ref: refs/heads/main')
})

// Regression: `home: "~/…"` was resolved against the server's cwd and created a literal `~` in the clone.
it('refuses a home that is not absolute before creating anything', async () => {
  const name = `ultimate-refused-${randomUUID()}`
  const extension = instance({
    want: () => undefined,
    need: () => ({}),
    implement: () => {},
    resource: <T>(_key: string, create: () => T) => create(),
    onClose: () => {},
    onOpen: () => {},
  } as never)
  const result = await extension.tools![0].execute(
    { action: 'start', home: `~/${name}` },
    { conversationId: 1, output: () => {} } as never,
    BACKGROUND_CONTEXT,
  )

  expect(result.isError).toBe(true)
  expect(JSON.stringify(result.output)).toContain('absolute path')
  expect(existsSync(resolvePath('~', name))).toBe(false)
})

it('keeps a preview tracked and allows retry when stop cannot clean its home', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ultimate-preview-stop-'))
  homes.push(home)
  const host = hostOver(home)
  const item = {
    ...preview(40000),
    home: join(home, 'preview'),
    temporary: true,
    child: { exitCode: 0, signalCode: null },
    output: 'preview output',
  }
  await mkdir(item.home)
  host.resource('instance', () => new Map([[item.id, item]]))
  let previews!: PreviewsService
  const extension = instance({
    ...host,
    want: () => undefined,
    need: () => ({}),
    implement: (_token: unknown, service: PreviewsService) => {
      previews = service
    },
    onClose: () => {},
    onOpen: () => {},
  } as never)
  const logs = () =>
    extension.tools![0].execute({ action: 'logs', id: item.id }, {} as never, BACKGROUND_CONTEXT)
  const stop = () => previews.stop([item.conversationId], BACKGROUND_CONTEXT)

  const storage = new DatabaseSync(join(item.home, 'storage.lock.db'))
  try {
    storage.exec('BEGIN EXCLUSIVE')
    await expect(stop()).rejects.toThrow('not cleaned')
    expect(existsSync(item.home)).toBe(true)
    expect(stopped(host).size).toBe(0)
    expect((await logs()).output).toEqual([{ type: 'text', text: '"preview output"' }])
  } finally {
    storage.close()
  }

  expect(await stop()).toEqual([item.id])
  expect(existsSync(item.home)).toBe(false)
  expect((await logs()).isError).toBe(true)
  expect([...stopped(hostOver(home)).values()]).toEqual([preview(40000)])
})

it('remembers stopped previews across restarts, one per port, the last 50', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ultimate-previews-'))
  homes.push(home)
  const before = hostOver(home)
  for (let port = 40000; port < 40052; port++) remember(before, preview(port))
  remember(before, preview(40051, 7))

  const after = hostOver(home)
  const kept = [...stopped(after).values()]
  expect(kept).toHaveLength(50)
  expect(kept[0].url).toBe('http://127.0.0.1:40002')
  expect(kept.filter((item) => item.url.endsWith(':40051'))).toEqual([preview(40051, 7)])
  expect(JSON.parse(await readFile(join(home, 'previews.json'), 'utf8'))).toHaveLength(50)
})

it('keeps a link on the preview origin even when its path starts with //', () => {
  const link = new URL('http://127.0.0.1:45939//evil.example/x?conversation=1#top')
  expect(at('http://127.0.0.1:45939', link)).toBe(
    'http://127.0.0.1:45939//evil.example/x?conversation=1#top',
  )
  expect(new URL(at('https://host.ts.net:4747', link)).host).toBe('host.ts.net:4747')
})

it('labels a preview chip with the URL it opens when its text is that link', () => {
  const tailnet = 'https://rog.tail3a3a66.ts.net:46335/'
  expect(label('http://127.0.0.1:46335', 'http://127.0.0.1:46335/', tailnet)).toBe(
    'https://rog.tail3a3a66.ts.net:46335',
  )
  expect(
    label(
      'http://127.0.0.1:46335/?conversation=3',
      'http://127.0.0.1:46335/?conversation=3',
      'https://rog.tail3a3a66.ts.net:46335/?conversation=3',
    ),
  ).toBe('https://rog.tail3a3a66.ts.net:46335/?conversation=3')
  expect(label('the preview', 'http://127.0.0.1:46335/', tailnet)).toBe('the preview')
})

it('includes a running preview tailnet URL in the instance list tool result', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ultimate-preview-tailnet-'))
  homes.push(root)
  const [home, userHome] = ['home', 'user'].map((name) => join(root, name))
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await writeJson(join(userHome, '.ultimate/tailscale.json'), {
    ports: {
      '46335': { port: 46335, owner: '12345:1' },
    },
  })

  const host = hostOver(home)
  const runningWithTailnet = {
    ...preview(40001, 1),
    home: join(home, 'preview-1'),
    pid: 12345,
    temporary: true,
    child: { exitCode: null as number | null, signalCode: null },
    output: '',
  }
  const runningWithoutTailnet = {
    ...preview(40002, 2),
    home: join(home, 'preview-2'),
    pid: 67890,
    temporary: true,
    child: { exitCode: null as number | null, signalCode: null },
    output: '',
  }
  const exited = {
    ...preview(40003, 3),
    home: join(home, 'preview-3'),
    pid: 11111,
    temporary: true,
    child: { exitCode: 0 as number | null, signalCode: null },
    output: '',
  }
  host.resource(
    'instance',
    () =>
      new Map([
        [runningWithTailnet.id, runningWithTailnet],
        [runningWithoutTailnet.id, runningWithoutTailnet],
        [exited.id, exited],
      ]),
  )

  const extension = instance({
    ...host,
    userHome,
    want: () => ({ status: () => ({ url: 'https://rog.tail3a3a66.ts.net:4747' }) }),
    need: () => ({}),
    implement: () => {},
    onClose: () => {},
    onOpen: () => {},
  } as never)

  const result = await extension.tools![0].execute(
    { action: 'list' },
    {} as never,
    BACKGROUND_CONTEXT,
  )
  expect(result.isError).toBeUndefined()
  const listed = JSON.parse((result.output![0] as { text: string }).text)
  expect(listed).toEqual([
    {
      id: runningWithTailnet.id,
      url: runningWithTailnet.url,
      home: runningWithTailnet.home,
      pid: 12345,
      conversationId: 1,
      tailnet: 'https://rog.tail3a3a66.ts.net:46335',
    },
    {
      id: runningWithoutTailnet.id,
      url: runningWithoutTailnet.url,
      home: runningWithoutTailnet.home,
      pid: 67890,
      conversationId: 2,
    },
  ])
})
