import { removeTemp } from './helpers.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { attach, eventHost, fauxServer, notices, sourceCopy, temp, until } from './helpers.ts'
import { Inbox } from '../extensions/inbox/server.ts'
import { EventLog } from '../server/events.ts'
import { NoticeEvent } from '../shared/events.ts'
import { context } from '../server/harness.ts'
import { compareExtensions, discoverExtensions } from '../lib/discovery.ts'
import { defaultOff } from '../shared/extension-api.ts'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { createRegistry, toolRenderers } from '../web/src/sdk/registry.ts'

const homes: string[] = []
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const home of homes.splice(0)) await removeTemp(home)
})
async function fixture(settings?: string) {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot)
  if (settings !== undefined) {
    await mkdir(join(home, '.ultimate'))
    await writeFile(join(home, '.ultimate/settings.json'), settings)
  }
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)
  return { home, projectRoot, server }
}
it('orders facets by source so a project bash tool and renderer win regardless of folder name', async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  for (const [name, root] of [
    ['zzz-bash', home],
    ['aaa-bash', projectRoot],
  ]) {
    const folder = join(root, '.ultimate/extensions', name)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'web.solid.tsx'), 'export default { tools: { bash: () => null } }')
    await writeFile(
      join(folder, 'server.ts'),
      `
      import { obj } from '@earendil-works/pi-schema'
      import { defineExtension, defineTool } from '@earendil-works/pi-durable'
      export default defineExtension({ name: '${name}', tools: [defineTool({
        name: 'bash', description: '${name}', parameters: obj({}),
        execute: async () => ({})
      })] })
    `,
    )
  }
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)
  expect(
    server.extensions
      .info()
      .filter((e) => ['coding-tools', 'zzz-bash', 'aaa-bash'].includes(e.name))
      .map((e) => e.name),
  ).toEqual(['coding-tools', 'zzz-bash', 'aaa-bash'])
  expect(
    (await server.root.agent(context)).tools.find((tool) => tool.name === 'bash')?.description,
  ).toBe('aaa-bash')
  const paths = (await web(server)).filter((path) =>
    ['coding-tools', 'zzz-bash', 'aaa-bash'].some((name) => path.includes(`/${name}/`)),
  )
  const registry = createRegistry()
  await registry.setLoaders(
    Object.fromEntries(
      paths.map((path) => [
        path,
        () =>
          // The built-in UI needs browser globals; only its registry position matters here.
          path.includes('/coding-tools/')
            ? Promise.resolve({ default: { tools: { bash: () => null } } })
            : server.vite.ssrLoadModule(path),
      ]),
    ),
  )
  expect(registry.getSnapshot().every((record) => !record.error)).toBe(true)
  expect(toolRenderers(registry.getSnapshot(), 'bash').at(-1)?.extension).toBe('aaa-bash')
  // An explicit server order still takes precedence over source layering.
  expect(
    [
      { name: 'coding-tools', source: 'builtin' as const },
      { name: 'aaa-bash', source: 'project' as const, order: -100 },
    ]
      .toSorted(compareExtensions)
      .map((e) => e.name),
  ).toEqual(['aaa-bash', 'coding-tools'])
})

const serviceFacet = (detail: string) => `
import { defineExtension } from '@earendil-works/pi-durable'
const Api = { name: 'service-test' }
export const actions = { lookup: async (_args, { host }) => ({ detail: host.want(Api)?.detail }) }
export default (host) => {
  host.implement(Api, { detail: '${detail}' })
  host.onOpen(async () => {})
  return defineExtension({ name: 'service-test' })
}`

it('keeps the replacement provider available while the old cleanup is pending', async () => {
  const { projectRoot, server } = await fixture()
  const folder = join(projectRoot, '.ultimate/extensions/service-test')
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'server.ts')
  await writeFile(
    file,
    serviceFacet('first')
      .replace(
        'lookup: async',
        "gate: async (_args, { host }) => host.resource('service-test:cleanup', () => null), lookup: async",
      )
      .replace(
        'host.onOpen(async',
        "const gate = host.resource('service-test:cleanup', () => ({ started: Promise.withResolvers(), cleanup: Promise.withResolvers() })); host.onClose(async () => { gate.started.resolve(); await gate.cleanup.promise }); host.onOpen(async",
      ),
  )
  await until(() => !!server.extensions.action('service-test', 'lookup'))
  const lookup = () =>
    server.extensions.invoke('service-test', 'lookup', {}, new AbortController().signal)
  expect(await lookup()).toEqual({ detail: 'first' })
  const { started, cleanup } = (await server.extensions.invoke(
    'service-test',
    'gate',
    {},
    new AbortController().signal,
  )) as unknown as { started: PromiseWithResolvers<void>; cleanup: PromiseWithResolvers<void> }
  try {
    await writeFile(file, serviceFacet('replacement'))
    server.vite.watcher.emit('change', file)
    await started.promise
    expect(await lookup()).toEqual({ detail: 'replacement' })
  } finally {
    cleanup.resolve()
  }
  expect(await lookup()).toEqual({ detail: 'replacement' })
})

it('reports a React-only web facet before a browser opens and keeps the server running', async () => {
  const { home, server } = await fixture('{}')
  const folder = join(home, '.ultimate/extensions/legacy')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'web.tsx'), 'export default {}')
  await writeFile(join(folder, 'server.ts'), "export default { name: 'legacy' }")
  const info = () => server.extensions.info().find((entry) => entry.name === 'legacy')
  await until(() => !!info()?.server?.loadedAt)
  expect(info()?.web?.error).toContain('React facets were removed')
  expect(info()?.server?.error).toBeUndefined()
  const warnings = async () =>
    (await notices(server)).filter(({ message }) =>
      message.includes('legacy: React facets were removed'),
    )
  await until(async () => (await warnings()).length > 0)
  await writeFile(join(folder, 'web.solid.tsx'), 'export default {}')
  await until(() => !!info()?.server?.loadedAt && !info()?.web?.error)
  expect(await warnings()).toHaveLength(1)
})

it('refuses a tool name another extension of the same layer already provides', async () => {
  const { home, projectRoot, server } = await fixture('{}')
  const facet = (name: string, version = '') => `
    import { obj } from '@earendil-works/pi-schema'
    import { defineExtension, defineTool } from '@earendil-works/pi-durable'
    export default defineExtension({ name: '${name}', tools: [defineTool({
      name: 'clash_tool', description: '${name}${version}', parameters: obj({}),
      execute: async () => ({})
    })] })`
  const files: Record<string, string> = {}
  for (const name of ['aaa-clash', 'bbb-clash']) {
    const folder = join(projectRoot, '.ultimate/extensions', name)
    await mkdir(folder, { recursive: true })
    files[name] = join(folder, 'server.ts')
    await writeFile(files[name], facet(name))
  }
  const info = (name: string) => server.extensions.info().find((e) => e.name === name)
  const clash = async () =>
    (await server.root.agent(context)).tools.find((tool) => tool.name === 'clash_tool')?.description
  await until(() => !!info('bbb-clash')?.server)
  expect(info('bbb-clash')?.server?.error).toBe(
    'Error: clash_tool is already provided by aaa-clash',
  )
  expect(await clash()).toBe('aaa-clash')
  // A reload of the holder does not clash with its own name.
  await writeFile(files['aaa-clash'], facet('aaa-clash', ' v2'))
  server.vite.watcher.emit('change', files['aaa-clash'])
  await until(async () => (await clash()) === 'aaa-clash v2')
  expect(info('aaa-clash')?.server?.error).toBeUndefined()
  // Once the holder is disabled, the other extension's next reload takes the name.
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['aaa-clash'] } }),
  )
  await until(() => info('aaa-clash')?.enabled === false)
  server.vite.watcher.emit('change', files['bbb-clash'])
  await until(async () => (await clash()) === 'bbb-clash')
  expect(info('bbb-clash')?.server?.error).toBeUndefined()
})

const tools = async (server: Awaited<ReturnType<typeof fauxServer>>) =>
  (await server.root.agent(context)).tools.map((tool) => tool.name).toSorted()
const web = async (server: Awaited<ReturnType<typeof fauxServer>>) => server.web.facets()

it('layers settings live, installs and uninstalls tools and web facets, and notices unknown names once', async () => {
  const { home, projectRoot, server } = await fixture()
  const config = join(projectRoot, '.ultimate')
  const settings = join(config, 'settings.json')
  const initialBuild = server.host.build().id
  const promptLoaded = server.extensions.info().find((entry) => entry.name === 'prompt')
    ?.server?.loadedAt
  expect(server.host.build().extensions.browser).toBeDefined()
  await mkdir(config)
  await writeFile(settings, JSON.stringify({ extensions: { disable: ['browser'] } }))
  await until(async () => !(await tools(server)).includes('browser'))
  await until(async () => !(await web(server)).some((path) => path.includes('/browser/')))
  await until(() => server.host.build().id !== initialBuild)
  expect(server.host.build().extensions.browser).toBeUndefined()
  expect(server.extensions.info().find((entry) => entry.name === 'prompt')?.server?.loadedAt).toBe(
    promptLoaded,
  )
  await rm(settings)
  await until(async () => (await tools(server)).includes('browser'))
  await until(async () => (await web(server)).some((path) => path.includes('/browser/')))
  await until(() => server.host.build().id === initialBuild)
  const folder = join(config, 'extensions/local')
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, 'server.ts'),
    "import { defineExtension } from '@earendil-works/pi-durable'; export default defineExtension({ name: 'local' })",
  )
  await until(() => !!server.extensions.info().find((entry) => entry.name === 'local')?.server)
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['diagrams', 'browser'] } }),
  )
  await until(
    () => server.extensions.info().find((entry) => entry.name === 'diagrams')?.enabled === false,
  )
  const connection = await attach(server)
  try {
    await writeFile(
      settings,
      JSON.stringify({ extensions: { enable: ['browser', 'unknown'], disable: ['local'] } }),
    )
    await until(
      async () =>
        (await tools(server)).includes('browser') &&
        !server.extensions.info().find((entry) => entry.name === 'local')?.enabled,
    )
    expect(server.extensions.info().find((entry) => entry.name === 'local')?.server).toBeUndefined()
    expect(
      server.host.registry
        .snapshot()
        .installed()
        .some((entry) => entry.name === 'diagrams' || entry.name === 'local'),
    ).toBe(false)
    const unknown = async () =>
      (await notices(server)).filter((notice) => notice.message === 'Unknown extension: unknown')
    await until(async () => (await unknown()).length > 0)
    await writeFile(join(folder, 'README.md'), 'Local extension.')
    await until(
      () =>
        server.extensions.info().find((entry) => entry.name === 'local')?.readme ===
        'Local extension.',
    )
    expect(await unknown()).toHaveLength(1)
    expect(connection.events.some((entry) => entry.name === 'notice')).toBe(false)
  } finally {
    await connection.close()
  }
})

it('retains valid enablement through invalid edits and delivers startup diagnostics to later clients', async () => {
  const valid = { extensions: { enable: ['unknown-startup'], disable: ['browser'] } }
  const { home, server } = await fixture(JSON.stringify(valid))
  const settings = join(home, '.ultimate/settings.json')
  const connection = await attach(server)
  try {
    expect(connection.system().extensionDiagnostics).toEqual(['Unknown extension: unknown-startup'])
    expect(await tools(server)).not.toContain('browser')
    const build = server.host.build().id
    const loadedAt = server.extensions.info().find((entry) => entry.name === 'goal')
      ?.server?.loadedAt
    for (const invalid of [
      '{"extensions":',
      '{"extensions":{"enable":"x"}}',
      '{"extensions":{"enable":["goal"],"disable":"x"}}',
    ]) {
      await writeFile(settings, invalid)
      server.vite.watcher.emit('change', settings)
      await until(() =>
        server.system
          .current()
          .extensionDiagnostics.some((message) => message.startsWith(settings + ':')),
      )
      expect(await tools(server)).not.toContain('browser')
      expect((await web(server)).some((path) => path.includes('/browser/'))).toBe(false)
      expect(server.host.build().id).toBe(build)
      expect(
        server.extensions.info().find((entry) => entry.name === 'goal')?.server?.loadedAt,
      ).toBe(loadedAt)
      await writeFile(settings, JSON.stringify(valid))
      server.vite.watcher.emit('change', settings)
      await until(() => server.system.current().extensionDiagnostics.length === 1)
    }
    const unknown = async () =>
      (await notices(server)).filter(
        (notice) => notice.message === 'Unknown extension: unknown-startup',
      ).length
    const before = await unknown()
    await writeFile(settings, JSON.stringify({ ...valid, unrelated: 'ignored' }, null, 2))
    server.vite.watcher.emit('change', settings)
    await until(async () => (await unknown()) > before)
    expect(server.host.build().id).toBe(build)
    await writeFile(settings, JSON.stringify({ extensions: { disable: ['goal'] } }))
    server.vite.watcher.emit('change', settings)
    await until(
      async () =>
        (await tools(server)).includes('browser') && !(await tools(server)).includes('goal'),
    )
    // Registry changes happen before the refreshed system snapshot is published.
    await until(() => server.system.current().extensionDiagnostics.length === 0)
    expect(server.system.current().extensionDiagnostics).toEqual([])
  } finally {
    await connection.close()
  }
})

/** Discovery with every claim disabled in the user's settings; each [source, name] folder declares the core tier. */
async function discoverCoreClaims(claims: ['user' | 'project', string][]) {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: claims.map(([, name]) => name) } }),
  )
  new ProjectTrustStore(join(home, '.ultimate')).set(projectRoot, true)
  for (const [source, name] of claims) {
    const folder = join(source === 'user' ? home : projectRoot, '.ultimate/extensions', name)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'api.ts'), "export const tier = 'core'\n")
  }
  const discovered = await discoverExtensions(resolve('.'), projectRoot, home)
  return (name: string) => discovered.find((entry) => entry.name === name)
}

it('lets extensions.disable turn off a user or project extension that declares the core tier', async () => {
  const find = await discoverCoreClaims([
    ['user', 'user-core-claim'],
    ['project', 'project-core-claim'],
  ])
  expect(find('user-core-claim')).toMatchObject({ source: 'user', enabled: false })
  expect(find('project-core-claim')).toMatchObject({ source: 'project', enabled: false })
})

it('keeps a user or project replacement of a core built-in core, over extensions.disable', async () => {
  const find = await discoverCoreClaims([
    ['user', 'subagents'],
    ['project', 'lineage'],
  ])
  expect(find('subagents')).toMatchObject({ source: 'user', core: true, enabled: true })
  expect(find('lineage')).toMatchObject({ source: 'project', core: true, enabled: true })
})

it('keeps a chain of user extensions off behind a disabled requirement, and refuses a declaration it cannot read', async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot)
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['chain-base'] } }),
  )
  const apis = {
    'chain-base': '',
    'chain-middle': 'export const requires: string[] = ["chain-base"]\n',
    'chain-top': "export const requires = ['chain-middle'] as const\n",
    'chain-unread': 'export const requires = names\n',
    'chain-aliased': "const names = ['chain-base']\nexport { names as requires }\n",
  }
  for (const [name, api] of Object.entries(apis)) {
    await mkdir(join(home, '.ultimate/extensions', name), { recursive: true })
    await writeFile(join(home, '.ultimate/extensions', name, 'api.ts'), api)
  }
  const discovered = await discoverExtensions(resolve('.'), projectRoot, home)
  const find = (name: string) => discovered.find((entry) => entry.name === name)
  expect(find('chain-middle')).toMatchObject({ enabled: false, missing: ['chain-base'] })
  expect(find('chain-top')).toMatchObject({ enabled: false, missing: ['chain-middle'] })
  expect(find('chain-unread')?.error).toContain(
    'export const requires must be an array of extension names as string literals',
  )
  expect(find('chain-aliased')?.error).toContain(
    'declare requires as `export const requires = [...]`',
  )
})

it('enables every built-in by default except the default-off ones', async () => {
  const home = await temp()
  homes.push(home)
  const root = await sourceCopy(home)
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot)
  const discovered = await discoverExtensions(root, projectRoot, home)
  const server = await fauxServer({
    ultimateRoot: root,
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)
  const info = server.extensions.info()
  const off = info.filter((entry) => !entry.enabled).map((entry) => entry.name)
  expect(off.toSorted()).toEqual([...defaultOff].toSorted())
  expect(info.find((entry) => entry.name === 'sounds')).toMatchObject({ layer: 'default' })
  expect(info.every((entry) => !entry.server?.error)).toBe(true)
  expect(
    discovered
      .filter((entry) => !entry.enabled)
      .map((entry) => entry.name)
      .toSorted(),
  ).toEqual([...defaultOff].toSorted())
})

it('turns a default-off built-in on from user or project settings', async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await mkdir(join(home, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['sounds'] } }),
  )
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['tailscale'] } }),
  )
  new ProjectTrustStore(join(home, '.ultimate')).set(projectRoot, true)
  const discovered = await discoverExtensions(resolve('.'), projectRoot, home)
  const enabled = (name: string) => discovered.find((entry) => entry.name === name)?.enabled
  expect(enabled('sounds')).toBe(true)
  expect(enabled('tailscale')).toBe(true)
  expect(enabled('cloud')).toBe(false)
  expect(discovered.settings.layers.get('sounds')).toBe('user')
  expect(discovered.settings.layers.get('tailscale')).toBe('project')
})

it('turns the updater on by default, and keeps it off for a user who disabled it', async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot)
  const enabled = async () =>
    (await discoverExtensions(resolve('.'), projectRoot, home)).find(
      (entry) => entry.name === 'update',
    )?.enabled
  expect(defaultOff).not.toContain('update')
  expect(await enabled()).toBe(true)
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['update'] } }),
  )
  expect(await enabled()).toBe(false)
})

it('puts a startup notice for an unknown extension in the Inbox on the first boot of a fresh home', async () => {
  const { server } = await fixture(JSON.stringify({ extensions: { enable: ['health'] } }))
  const noticeEvent = async () =>
    (await eventHost(() => server.harness, 'test').eventLog.recent({ events: [NoticeEvent] })).find(
      (event) => event.data.message === 'Unknown extension: health',
    )
  await until(async () => (await noticeEvent()) !== undefined)
  const { id } = (await noticeEvent())!
  await until(async () => {
    const cursor = (await server.harness.snapshot(EventLog, ROOT_CONVERSATION_ID, context))
      ?.cursors['inbox/notices']
    return cursor !== undefined && cursor >= id
  })
  const inbox = await server.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
  expect(inbox?.items.map((item) => item.text)).toContain('Unknown extension: health')
})

it('opens a re-enabled dependent after the provider it needs, whatever their names', async () => {
  const home = await temp()
  homes.push(home)
  const folder = (name: string) => join(home, '.ultimate/extensions', name)
  await mkdir(folder('zz-provider'), { recursive: true })
  await writeFile(
    join(folder('zz-provider'), 'server.ts'),
    `import { defineExtension } from '@earendil-works/pi-durable'
    const registered = (host) => host.resource('zz-provider:registered', () => [])
    export const actions = { registered: async (_args, { host }) => ({ names: registered(host) }) }
    export default (host) => {
      host.implement({ name: 'zz-provider' }, { add: (name) => registered(host).push(name) })
      return defineExtension({ name: 'zz-provider' })
    }`,
  )
  await mkdir(folder('aa-dependent'), { recursive: true })
  await writeFile(
    join(folder('aa-dependent'), 'api.ts'),
    "export const requires = ['zz-provider']\n",
  )
  await writeFile(
    join(folder('aa-dependent'), 'server.ts'),
    `import { defineExtension } from '@earendil-works/pi-durable'
    export default (host) => {
      const provider = host.need({ name: 'zz-provider' })
      host.onOpen(async () => provider.add('aa-dependent'))
      return defineExtension({ name: 'aa-dependent' })
    }`,
  )
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot)
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)
  const info = (name: string) => server.extensions.info().find((entry) => entry.name === name)
  const registered = async () =>
    (
      (await server.extensions.invoke(
        'zz-provider',
        'registered',
        {},
        new AbortController().signal,
      )) as { names: string[] }
    ).names
  await until(async () => !!info('zz-provider')?.server && (await registered()).length === 1)
  const settings = join(home, '.ultimate/settings.json')
  await writeFile(settings, JSON.stringify({ extensions: { disable: ['zz-provider'] } }))
  await until(() => info('aa-dependent')?.enabled === false)
  await writeFile(settings, JSON.stringify({ extensions: { disable: [] } }))
  await until(() => info('aa-dependent')?.enabled === true && !!info('zz-provider')?.server)
  await until(async () => !!info('aa-dependent')?.server?.error || (await registered()).length > 1)
  expect(info('aa-dependent')?.server?.error).toBeUndefined()
  expect(await registered()).toEqual(['aa-dependent', 'aa-dependent'])
})
