import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ignoredWatchRoots } from '../server/main.ts'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  fauxServer as createServer,
  linkDependencies,
  copyApis,
  temp,
  removeTemp,
  until,
} from './helpers.ts'
import { fixture } from './server-fixture.ts'

describe('watcher exclusions', () => {
  it('ignores /nix/store and storage roots unless a source root lives inside them', async () => {
    const dir = await temp()
    try {
      const userHome = join(dir, 'user')
      const aliasHome = join(dir, 'user-link')
      const projectRoot = join(dir, 'project')
      const ultimateRoot = join(dir, 'ultimate')
      const home = join(userHome, '.ultimate', 'projects', 'project-12345678')
      await mkdir(userHome, { recursive: true })
      await mkdir(projectRoot, { recursive: true })
      await mkdir(ultimateRoot, { recursive: true })
      await mkdir(home, { recursive: true })
      await symlink(userHome, aliasHome)

      const normal = await ignoredWatchRoots({
        ultimateRoot,
        projectRoot,
        userHome: aliasHome,
        home,
      })
      expect(normal).toContain('/nix/store')
      expect(normal).toContain(join(aliasHome, '.ultimate', 'projects'))
      expect(normal).toContain(join(await realpath(userHome), '.ultimate', 'projects'))
      expect(normal).toContain(home)

      const worktree = join(
        userHome,
        '.ultimate',
        'projects',
        'project-12345678',
        'worktrees',
        '42',
      )
      await mkdir(worktree, { recursive: true })
      const preview = await ignoredWatchRoots({
        ultimateRoot,
        projectRoot: worktree,
        userHome: aliasHome,
        home: join(dir, 'preview-home'),
      })
      expect(preview).toContain('/nix/store')
      expect(preview).not.toContain(join(aliasHome, '.ultimate', 'projects'))
      expect(preview).not.toContain(join(await realpath(userHome), '.ultimate', 'projects'))
      expect(preview).toContain(join(dir, 'preview-home'))
    } finally {
      await removeTemp(dir)
    }
  })

  it('does not watch ~/.ultimate storage folders when projectRoot is userHome', async () => {
    const dir = await temp()
    try {
      const ultimateRoot = join(dir, 'repo')
      const userHome = join(dir, 'home-project')
      const projectsStorage = join(userHome, '.ultimate', 'projects', 'other', 'web')
      const tempStorage = join(userHome, '.ultimate', 'tmp')
      await mkdir(join(ultimateRoot, 'extensions', 'prompt'), { recursive: true })
      await mkdir(join(ultimateRoot, 'web'), { recursive: true })
      await mkdir(projectsStorage, { recursive: true })
      await mkdir(tempStorage, { recursive: true })
      await linkDependencies(ultimateRoot)
      await writeFile(
        join(ultimateRoot, 'vite.config.ts'),
        "import { defineConfig } from 'vite-plus'; export default defineConfig({ root: 'web', cacheDir: '.vite-cache', optimizeDeps: { noDiscovery: true } })",
      )
      await writeFile(join(ultimateRoot, 'web', 'index.html'), '<html><body>ok</body></html>')
      await writeFile(
        join(ultimateRoot, 'extensions', 'prompt', 'server.ts'),
        "import { defineExtension } from '@earendil-works/pi-durable'; export default defineExtension({ name: 'prompt' })",
      )
      await copyApis(ultimateRoot)
      await writeFile(join(projectsStorage, 'chunk.js'), 'export const x = 1\n')
      await writeFile(join(tempStorage, 'scratch.js'), 'export const y = 2\n')
      await writeFile(join(userHome, '.ultimate', 'settings.json'), JSON.stringify({}))

      const server = await createServer({
        ultimateRoot,
        projectRoot: userHome,
        userHome,
        home: join(userHome, '.ultimate', 'projects', 'self'),
        faux: fauxProvider(),
        port: 0,
      })
      try {
        await writeFile(
          join(userHome, '.ultimate', 'settings.json'),
          JSON.stringify({ name: 'Home Updated' }),
        )
        await until(() => server.system.current().project.name === 'Home Updated')
        await writeFile(join(userHome, '.ultimate', 'README.md'), 'Home setup notes\n')
        await until(() => server.system.current().project.readme === 'Home setup notes\n')

        const watched = Object.keys(server.vite.watcher.getWatched())
        const realProjects = await realpath(join(userHome, '.ultimate', 'projects'))
        const realTmp = await realpath(tempStorage)
        expect(
          watched.some((entry) => entry === realProjects || entry.startsWith(realProjects + sep)),
        ).toBe(false)
        expect(watched.some((entry) => entry === realTmp || entry.startsWith(realTmp + sep))).toBe(
          false,
        )
      } finally {
        await server.close()
      }
    } finally {
      await removeTemp(dir)
    }
  })

  it('skips extension reloads when an unrelated code file outside extension folders changes', async () => {
    const { server, options } = await fixture(true)
    const refresh = vi.spyOn(server.host.builds, 'refresh')
    const unrelated = join(options.ultimateRoot, 'unrelated.ts')
    const owned = join(options.ultimateRoot, 'extensions', 'counter', 'value.ts')
    const loadedAt = () =>
      server.extensions.info().find((extension) => extension.name === 'counter')!.server!.loadedAt
    const before = loadedAt()
    refresh.mockClear()
    server.vite.watcher.emit('change', unrelated)
    server.vite.watcher.emit('change', owned)
    await until(() => loadedAt() !== before)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
