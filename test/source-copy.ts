import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function linkDependencies(root: string) {
  const target = join(root, 'node_modules')
  await mkdir(target)
  for (const name of await readdir(resolve('node_modules'))) {
    if (name.startsWith('.vite')) continue
    await symlink(resolve('node_modules', name), join(target, name))
  }
}

/**
 * The checkout's project settings carry whoever develops here: which provider each model family runs on, and a family
 * in the project layer outranks the user layer, so a fixture that inherited it would send every agent in the fixture
 * to that provider - which a runner has no login for, so its runs fail with "Model … is not available" instead of
 * answering with what the test scripted. Fixtures run on the model the test gives them.
 */
async function withoutModelFamilies(root: string) {
  const folder = join(root, '.ultimate')
  // `cp` copies a linked `.ultimate` as the link it is, and editing through it would edit the checkout this fixture
  // was copied from: give the fixture a folder of its own first.
  if (existsSync(folder) && lstatSync(folder).isSymbolicLink()) {
    const original = realpathSync(folder)
    await rm(folder)
    await cp(original, folder, { recursive: true, dereference: true })
  }
  const path = join(folder, 'settings.json')
  if (!existsSync(path)) return
  let settings: Record<string, unknown> | undefined
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value))
      settings = value as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `${resolve('.')}/.ultimate/settings.json must be a JSON object, and a fixture copies it to drop its modelFamilies`,
      { cause: error },
    )
  }
  if (!settings || !('modelFamilies' in settings)) return
  delete settings.modelFamilies
  // Unlink first: the copy of a linked settings file is a link too, and writing through it would edit the checkout.
  await rm(path, { force: true })
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`)
}

/** Copy this checkout without Git into the empty folder `root`, linking its installed packages, for a server to run from. */
export async function copySource(root: string) {
  await mkdir(root, { recursive: true })
  for (const name of await readdir(resolve('.')))
    if (!['.git', 'node_modules'].includes(name))
      await cp(resolve(name), join(root, name), { recursive: true })
  await linkDependencies(root)
  await withoutModelFamilies(root)
  const config = join(root, 'vite.config.ts')
  await rename(config, join(root, 'vite.config.source.ts'))
  const fixture = pathToFileURL(resolve('test/fixture-vite.ts')).href
  await writeFile(
    config,
    `import { fileURLToPath } from 'node:url'
import base from './vite.config.source.ts'
const { fixtureConfig } = await import(new URL(${JSON.stringify(fixture)}).href)
export default fixtureConfig(fileURLToPath(new URL('.', import.meta.url)), base)
`,
  )
}
