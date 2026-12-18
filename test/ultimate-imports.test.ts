import { mkdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { webModule } from '../lib/web-alias.ts'
import { fauxServer, removeTemp, temp, trimmedSourceCopy, until } from './helpers.ts'

const homes: string[] = []
let ultimateRoot: string
beforeAll(async () => {
  const parent = await temp()
  homes.push(parent)
  ultimateRoot = await trimmedSourceCopy(parent, [])
})
afterAll(async () => {
  for (const home of homes.splice(0)) await removeTemp(home)
})

async function projectExtension(projectRoot: string, name: string, files: Record<string, string>) {
  const folder = join(projectRoot, '.ultimate/extensions', name)
  await mkdir(folder, { recursive: true })
  for (const [file, text] of Object.entries(files)) await writeFile(join(folder, file), text)
  return folder
}

it("lets a project extension import Ultimate's public modules through @ultimate/ and refuses the rest", async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  const shared = await projectExtension(projectRoot, 'shared', {
    'server.ts': `import { userSettingsPath } from '@ultimate/lib/settings.ts'
export const actions = { path: (_args, { host }) => userSettingsPath(host.userHome) }
export default { name: 'shared' }
`,
  })
  await projectExtension(projectRoot, 'leaky', {
    'server.ts': `import { createServer } from '@ultimate/server/main.ts'
export default { name: 'leaky', createServer }
`,
  })
  const server = await fauxServer({
    ultimateRoot,
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  try {
    await until(() => !!server.extensions.action('shared', 'path'))
    expect(
      await server.extensions.action('shared', 'path')?.({}, { host: { userHome: home } } as never),
    ).toBe(join(home, '.ultimate/settings.json'))
    expect(server.extensions.info().find((e) => e.name === 'leaky')?.server?.error).toContain(
      "@ultimate/server/main.ts is not one of Ultimate's public modules",
    )

    const browser = (id: string) =>
      server.vite.pluginContainer.resolveId(id, join(shared, 'web.solid.tsx'), { ssr: false })
    expect((await browser('@ultimate/extensions/manager/ui.solid.tsx'))?.id).toBe(
      join(ultimateRoot, 'extensions/manager/ui.solid.tsx'),
    )
    await expect(browser('@ultimate/extensions/manager/panel.solid.tsx')).rejects.toThrow(
      'is not one of Ultimate',
    )
    await expect(browser('@ultimate/lib/../server/main.ts')).rejects.toThrow(
      'is not one of Ultimate',
    )
  } finally {
    await server.close()
  }
})

it('keeps the tsconfig paths for @ultimate/ inside the allowlist the runtime enforces', () => {
  const paths = Object.entries(
    JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths as Record<
      string,
      string[]
    >,
  ).filter(([alias]) => alias.startsWith('@ultimate/'))
  expect(paths.length).toBeGreaterThan(0)
  for (const [alias, [target]] of paths) {
    const id = alias.replace('*', 'x').replace('*', 'y.ts')
    const file = resolve(target.replace('*', 'x').replace('*', 'y.ts'))
    expect([alias, webModule(resolve('.'), id)]).toEqual([alias, file])
  }
})
