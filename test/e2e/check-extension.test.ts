import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { cleanEnv, temp } from '../helpers.ts'

const run = promisify(execFile)
const script = resolve('scripts/check-extension.ts')

it("type-checks a project's extensions against the clone, outside the clone", async () => {
  const project = await temp('ultimate-check-extension-project-')
  const extension = join(project, '.ultimate', 'extensions', 'hello')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(extension, 'web.solid.tsx'),
    [
      "import { createSignal } from 'solid-js'",
      "import { Button } from '@/components/ui/button.solid.tsx'",
      'export function Hello() {',
      '  const [count, setCount] = createSignal(0)',
      '  return <Button onClick={() => setCount(count() + 1)}>{count()}</Button>',
      '}',
    ].join('\n'),
  )
  await writeFile(
    join(extension, 'server.ts'),
    "import { defineExtension } from '@earendil-works/pi-durable'\nexport default defineExtension({ name: 'hello' })\n",
  )
  const ok = await run(process.execPath, [script], { cwd: project, env: cleanEnv() })
  expect(ok.stdout).toContain('1 extension(s) type-check.')

  await writeFile(
    join(extension, 'server.ts'),
    "const count: number = 'one'\nexport default count\n",
  )
  const failed = await run(process.execPath, [script], { cwd: project, env: cleanEnv() }).then(
    () => undefined,
    (error: { code: number; stdout: string }) => error,
  )
  expect(failed?.code).toBe(1)
  expect(failed?.stdout).toContain(`${join(extension, 'server.ts')}(1,7): error TS2322`)
})

it('resolves a relative import of a sibling extension, as discovery loads them side by side', async () => {
  const project = await temp('ultimate-check-extension-siblings-')
  const extensions = join(project, '.ultimate', 'extensions')
  await mkdir(join(extensions, 'lenses'), { recursive: true })
  await mkdir(join(extensions, 'review'), { recursive: true })
  await writeFile(join(extensions, 'lenses', 'api.ts'), "export const lens = 'bugs'\n")
  await writeFile(
    join(extensions, 'lenses', 'server.ts'),
    "import { defineExtension } from '@earendil-works/pi-durable'\nexport default defineExtension({ name: 'lenses' })\n",
  )
  await writeFile(
    join(extensions, 'review', 'server.ts'),
    [
      "import { defineExtension } from '@earendil-works/pi-durable'",
      "import { lens } from '../lenses/api.ts'",
      'export default defineExtension({ name: `review-${lens}` })',
    ].join('\n'),
  )
  const ok = await run(process.execPath, [script], { cwd: project, env: cleanEnv() })
  expect(ok.stdout).toContain('2 extension(s) type-check.')
})

it('refuses a leftover React web.tsx with the rename instruction', async () => {
  const project = await temp('ultimate-check-extension-react-')
  const extension = join(project, '.ultimate', 'extensions', 'legacy')
  await mkdir(extension, { recursive: true })
  await writeFile(join(extension, 'web.tsx'), 'export default {}\n')
  const failed = await run(process.execPath, [script], { cwd: project, env: cleanEnv() }).then(
    () => undefined,
    (error: { code: number; stderr: string }) => error,
  )
  expect(failed?.code).toBe(1)
  expect(failed?.stderr).toContain(`${join(extension, 'web.tsx')}: React facets were removed`)
  expect(failed?.stderr).toContain('rename web.tsx to web.solid.tsx')
})

it("type-checks @ultimate/ imports of Ultimate's public modules and refuses private ones", async () => {
  const project = await temp('ultimate-check-extension-shared-')
  const extension = join(project, '.ultimate', 'extensions', 'shared')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(extension, 'server.ts'),
    [
      "import { defineExtension } from '@earendil-works/pi-durable'",
      "import { userSettingsPath } from '@ultimate/lib/settings.ts'",
      'export const path: string = userSettingsPath("/home")',
      "export default defineExtension({ name: 'shared' })",
    ].join('\n'),
  )
  const ok = await run(process.execPath, [script], { cwd: project, env: cleanEnv() })
  expect(ok.stdout).toContain('1 extension(s) type-check.')

  await writeFile(
    join(extension, 'leak.ts'),
    "export { createServer } from '@ultimate/lib/../server/main.ts'\n",
  )
  const failed = await run(process.execPath, [script], { cwd: project, env: cleanEnv() }).then(
    () => undefined,
    (error: { code: number; stderr: string }) => error,
  )
  expect(failed?.code).toBe(1)
  expect(failed?.stderr).toContain(
    `${join(extension, 'leak.ts')}: @ultimate/lib/../server/main.ts is not one of Ultimate's public modules`,
  )
})
