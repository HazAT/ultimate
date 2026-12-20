import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { context } from '../../server/harness.ts'
import { extensionGraph } from '../../scripts/deps.ts'
import { defaultOff } from '../../shared/extension-api.ts'
import { fauxServer, removeTemp, sourceCopy, temp } from '../helpers.ts'

// Each case boots its own server on its own home; a few at a time keep the machine responsive.
vi.setConfig({ maxConcurrency: 6 })

const graph = extensionGraph(resolve('extensions'))
const optional = [...graph].filter(([, entry]) => !entry.core).map(([name]) => name)
const core = [...graph].filter(([, entry]) => entry.core).map(([name]) => name)

let source: string
let sources: string
beforeAll(async () => {
  sources = await temp('ultimate-disable-each-source-')
  source = await sourceCopy(sources)
})
afterAll(() => removeTemp(sources))

/** A faux server on the built-ins with `disable` in the user's settings, and what it reports. */
async function boot(disable: string[]) {
  const home = await temp('ultimate-disable-each-')
  await mkdir(join(home, 'project'))
  await mkdir(join(home, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable } }),
  )
  const server = await fauxServer({
    ultimateRoot: source,
    projectRoot: join(home, 'project'),
    userHome: home,
    home: join(home, 'state'),
  })
  try {
    const info = server.extensions.info()
    const agent = await server.root.agent(context)
    return {
      enabled: info.filter((entry) => entry.enabled).map((entry) => entry.name),
      disabledByUser: info
        .filter((entry) => !entry.enabled && entry.layer === 'user')
        .map((entry) => entry.name),
      errors: info.flatMap((entry) => (entry.server?.error ? [entry.name] : [])),
      diagnostics: server.system.current().extensionDiagnostics,
      missing: server.extensions.catalogue().missing,
      tools: agent.tools.map((tool) => tool.name),
    }
  } finally {
    await server.close()
    await removeTemp(home)
  }
}

const offWith: Record<string, string[]> = {
  system: ['ui'],
  speech: ['gemini-voice', 'openai-voice', 'read-aloud'],
}
const cases = optional
  .filter((name) => !defaultOff.includes(name))
  .map((name) => ({
    disable: [name],
    diagnostics: (offWith[name] ?? []).map(
      (dependent) => `${dependent} stays off: it requires ${name}, which is off`,
    ),
  }))
if (defaultOff.length) cases.push({ disable: [...defaultOff], diagnostics: [] })

for (const { disable, diagnostics } of cases) {
  it.concurrent(`boots cleanly with ${disable.join(', ')} disabled`, async () => {
    const state = await boot(disable)
    expect(state.disabledByUser.toSorted()).toEqual(disable.toSorted())
    expect(state.errors).toEqual([])
    expect(state.diagnostics).toEqual(diagnostics)
    expect(state.missing).toEqual([])
    expect(state.tools).toContain('bash')
  })
}

it.concurrent('keeps every core-tier extension enabled when settings disable them all', async () => {
  const state = await boot(core)
  expect(state.enabled).toEqual(expect.arrayContaining(core))
  expect(state.errors).toEqual([])
  expect(state.diagnostics.toSorted()).toEqual(
    core
      .map((name) => `${name} is core and stays enabled; extensions.disable ignores it`)
      .toSorted(),
  )
  expect(state.missing).toEqual([])
  expect(state.tools).toEqual(expect.arrayContaining(['bash', 'subagent']))
})
