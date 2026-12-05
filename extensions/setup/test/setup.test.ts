import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConversationId, JsonObject, Tx } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { fallbackModel, summaryModelStatus } from '../../conversations/summary-model.ts'
import { check, noteFor, setupNote } from '../server.ts'
import type { SetupIssue } from '../refs.ts'
import { git } from '../../../lib/git.ts'
import { writeSecret } from '../../secrets/store.ts'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { HealthApi } from '../../health/api.ts'
import { sanitize } from '../../health/store.ts'

afterEach(removeTemps)

const model = (provider: string, id: string, cost = 1) => ({
  provider,
  id,
  reasoning: true,
  cost: { input: cost, output: cost, cacheRead: 0, cacheWrite: 0 },
})

async function summaryHost(available: ReturnType<typeof model>[], project = {}) {
  const notices: string[] = []
  return {
    notices,
    host: {
      userHome: await temp('ultimate-setup-'),
      projectSettings: async () => project,
      notice: (message: string) => void notices.push(message),
      modelRuntime: { getAvailableSnapshot: () => available as never },
    },
  }
}

it('falls back from a default summary model without a login, and says so once', async () => {
  const { host, notices } = await summaryHost([
    model('openrouter', 'some/expensive', 5),
    model('openrouter', 'anthropic/claude-haiku-5.5', 2),
  ])
  const status = await summaryModelStatus(host)
  expect(status).toMatchObject({
    model: { provider: 'openrouter', id: 'anthropic/claude-haiku-5.5' },
    configured: 'openai-codex/gpt-6-luna:low',
    fellBack: true,
  })
  await summaryModelStatus(host)
  expect(notices).toHaveLength(1)
  expect(notices[0]).toContain('using openrouter/anthropic/claude-haiku-5.5 instead')
})

it('never falls back from a summary model the settings name', async () => {
  const { host } = await summaryHost([model('openrouter', 'x')], {
    summaryModel: 'openai-codex/gpt-6-luna',
  })
  expect(await summaryModelStatus(host)).toEqual({
    configured: 'openai-codex/gpt-6-luna',
    source: 'project',
    problem: 'unavailable',
  })
})

it('falls back to the cheapest model when no known-good one is available', () => {
  expect(fallbackModel([model('a', 'big', 9), model('b', 'small', 1)] as never)).toMatchObject({
    provider: 'b',
    id: 'small',
  })
  expect(fallbackModel([])).toBeUndefined()
})

async function checkHost(options: { logins: string[]; oauth?: string[]; openaiBaseUrl?: string }) {
  const userHome = await temp('ultimate-setup-check-')
  const projectRoot = join(userHome, 'project')
  await mkdir(join(userHome, '.ultimate/agents'), { recursive: true })
  await mkdir(projectRoot)
  await writeFile(
    join(userHome, '.ultimate/agents/scout.md'),
    '---\nname: scout\ndescription: Scouts\nmodel: openai-codex/gpt-6.1-sol\n---\nScout.\n',
  )
  const codex = model('openai-codex', 'gpt-6.1-sol')
  return {
    ultimateRoot: join(userHome, 'clone'),
    projectRoot,
    userHome,
    faux: undefined,
    modelRuntime: {
      getModels: () => [codex],
      getAvailableSnapshot: () => options.logins.map((provider) => model(provider, 'm')),
      hasConfiguredAuth: (provider: string) => options.logins.includes(provider),
      getProviderAuthStatus: (provider: string) => ({
        configured: options.logins.includes(provider),
      }),
      isUsingOAuth: (provider: string) => options.oauth?.includes(provider) ?? false,
      getProvider: () => ({ baseUrl: options.openaiBaseUrl ?? 'https://api.openai.com/v1' }),
      getAllModels: () => [],
    },
    projectSettings: async () => ({ lander: { checks: ['pnpm check'] } }),
    projectSetup: async () => ({ config: false, decision: null as boolean | null }),
    extensions: () => [
      {
        name: 'parallel',
        enabled: true,
        server: {
          tools: [],
          sections: [],
          hooks: 0,
          docs: [],
          secrets: [{ name: 'PARALLEL_API_KEY', description: '' }],
        },
      },
    ],
    need: () => ({
      summaryModelStatus: async () => ({
        model: { provider: 'openrouter', id: 'haiku', thinking: 'medium' },
        configured: 'openai-codex/gpt-6-luna:low',
        source: 'default',
        fellBack: true,
      }),
    }),
    want: () => undefined,
    harness: () => ({ snapshot: async () => undefined }),
    resource: <T>(_key: string, create: () => T) => create(),
  } as unknown as Parameters<typeof check>[0]
}

it('warns about a fallback, agent models without a login and a missing secret, warnings first', async () => {
  const issues = await check(await checkHost({ logins: ['openrouter'] }))
  const warnings = issues.filter((issue) => issue.status === 'warn')
  expect(warnings.map((issue) => issue.area)).toEqual(['Summary model', 'Agent models', 'Secrets'])
  expect(warnings[0].impact).toContain('Using openrouter/haiku instead')
  // The pinned definition still loads; it fails at its first call.
  expect(warnings[1]).toMatchObject({
    summary: 'scout → openai-codex: no login here',
    impact: 'They fail at their first model call.',
  })
  expect(warnings[2]).toMatchObject({
    summary: 'PARALLEL_API_KEY missing',
    fix: { secret: 'PARALLEL_API_KEY' },
  })
  expect(issues.findIndex((issue) => issue.status !== 'warn')).toBe(3)
})

it('keeps the other areas when one throws synchronously', async () => {
  const host = await checkHost({ logins: ['openrouter'] })
  const issues = await check({
    ...host,
    extensions: () => {
      throw new Error('boom')
    },
  })
  expect(issues.find((issue) => issue.area === 'Summary model')?.status).toBe('warn')
  expect(issues.some((issue) => issue.summary === 'one check failed: boom')).toBe(true)
})

it("lets a provider's configured auth stand in for the secret that names it", async () => {
  const host = await checkHost({ logins: ['openrouter', 'typesafe'] })
  const secrets = [
    { name: 'TYPESAFE_API_KEY', description: '', provider: 'typesafe' },
    { name: 'OTHER_API_KEY', description: '', provider: 'other' },
  ]
  const issues = await check({
    ...host,
    extensions: () =>
      [
        {
          name: 'classify',
          enabled: true,
          server: { tools: [], sections: [], hooks: 0, docs: [], secrets },
        },
      ] as never,
  })
  expect(issues.find((issue) => issue.area === 'Secrets')).toMatchObject({
    status: 'warn',
    summary: 'OTHER_API_KEY missing',
  })
})

it("lets an openai API key stand in for dictation's OPENAI_API_KEY, but not an OAuth login", async () => {
  const dictation = {
    name: 'dictation',
    enabled: true,
    layer: 'user',
    server: {
      tools: [],
      sections: [],
      hooks: 0,
      docs: [],
      secrets: [{ name: 'OPENAI_API_KEY', description: '', provider: 'openai' }],
    },
  }
  const secrets = async (options: Parameters<typeof checkHost>[0], stored?: string) => {
    const host = await checkHost(options)
    if (stored) await writeSecret(host.userHome, 'OPENAI_API_KEY', stored)
    const issues = await check({ ...host, extensions: () => [dictation] as never })
    return issues.find((issue) => issue.area === 'Secrets')?.status
  }
  expect(await secrets({ logins: [] }, 'sk-stored')).toBe('ok')
  expect(await secrets({ logins: ['openai'] })).toBe('ok')
  expect(await secrets({ logins: ['openai'], oauth: ['openai'] })).toBe('warn')
  expect(await secrets({ logins: [] })).toBe('warn')
  expect(await secrets({ logins: ['openai'], openaiBaseUrl: 'https://llm.example.com/v1' })).toBe(
    'warn',
  )
})

it('warns only about the login on a fresh install, and offers default-on secrets as optional', async () => {
  const host = await checkHost({ logins: [] })
  const dictation = {
    name: 'dictation',
    enabled: true,
    layer: 'default',
    server: {
      tools: [],
      sections: [],
      hooks: 0,
      docs: [],
      secrets: [{ name: 'OPENAI_API_KEY', description: '' }],
    },
  }
  const issues = await check({ ...host, extensions: () => [dictation] as never })
  expect(issues.filter((issue) => issue.status === 'warn').map((issue) => issue.area)).toEqual([
    'Login',
  ])
  expect(issues.find((issue) => issue.area === 'Secrets')).toMatchObject({
    status: 'info',
    summary: 'optional: OPENAI_API_KEY for dictation',
  })
  // The user turned it on: its missing key is a real problem again.
  const chosen = await check({
    ...host,
    extensions: () => [{ ...dictation, layer: 'user' }] as never,
  })
  expect(chosen.find((issue) => issue.area === 'Secrets')?.status).toBe('warn')
})

it('names each file that replaces a built-in definition whole, but not an overlay', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  const builtin = '---\nname: NAME\ndescription: Built in\ntools: [read]\n---\nBuilt-in body.\n'
  await mkdir(join(host.ultimateRoot, 'agents'), { recursive: true })
  for (const name of ['scout', 'ultimate'])
    await writeFile(join(host.ultimateRoot, `agents/${name}.md`), builtin.replace('NAME', name))
  await writeFile(
    join(host.userHome, '.ultimate/agents/ultimate.md'),
    '---\nname: ultimate\naddTools: [laravel]\n---\nAdded.\n',
  )
  // A settings-only overlay (an empty addTools) is no replacement either.
  await writeFile(
    join(host.userHome, '.ultimate/agents/reviewer.md'),
    '---\nname: reviewer\nthinking: high\naddTools: []\n---\n',
  )
  await writeFile(
    join(host.ultimateRoot, 'agents/reviewer.md'),
    builtin.replace('NAME', 'reviewer'),
  )
  const issues = (await check(host)).filter((issue) => issue.area === 'Agent definitions')
  expect(issues).toEqual([
    expect.objectContaining({
      status: 'warn',
      summary: '~/.ultimate/agents/scout.md replaces the built-in scout',
    }),
  ])
})

it('warns when a modelFamilies setting is invalid, since its families then fall back to the defaults', async () => {
  const host = await checkHost({ logins: ['openai-codex'] })
  const issues = await check({
    ...host,
    projectSettings: async () => ({
      modelFamilies: { families: { lead: { model: 'acme/lead', color: 'green' } } },
    }),
  })
  expect(issues.filter((issue) => issue.area === 'Model families')).toEqual([
    expect.objectContaining({
      status: 'warn',
      impact: expect.stringMatching(
        /^project settings: modelFamilies: .*color.*None of its families apply until it is fixed\.$/,
      ),
    }),
  ])
})

it('names a stalled model without blaming the login', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  const providers = async () => [
    {
      provider: 'anthropic',
      state: 'failing',
      cause: 'transient',
      error: sanitize(
        'Model stream stalled: anthropic/claude-opus-5-5 sent nothing for 300 s',
        'anthropic/claude-opus-5-5',
      ),
    },
  ]
  const issues = await check({
    ...host,
    want: ((api: unknown) => (api === HealthApi ? { providers } : undefined)) as never,
  })
  const issue = issues.find((candidate) => candidate.area === 'Providers')!
  expect(issue).toMatchObject({
    status: 'warn',
    summary: 'anthropic ✗ stalled anthropic/claude-opus-5-5',
    impact: expect.stringContaining('with no login error'),
  })
  expect(issue.fix).toBeUndefined()
})

it('gives network errors their own guidance even when another provider refused a login', async () => {
  const host = await checkHost({ logins: ['dns', 'reset', 'login'] })
  const providers = async () => [
    {
      provider: 'dns',
      state: 'failing',
      cause: 'transient',
      error: sanitize('getaddrinfo ENOTFOUND example.com'),
    },
    { provider: 'reset', state: 'failing', cause: 'transient', error: sanitize('read ECONNRESET') },
    { provider: 'login', state: 'failing', cause: 'auth', error: '401' },
  ]
  const issues = (
    await check({
      ...host,
      want: ((api: unknown) => (api === HealthApi ? { providers } : undefined)) as never,
    })
  ).filter(({ area }) => area === 'Providers')
  expect(issues.map(({ summary, fix }) => [summary, fix?.label])).toEqual([
    ['dns ✗ ENOTFOUND', undefined],
    ['reset ✗ ECONNRESET', undefined],
    ['login ✗ 401', 'Log in to login again'],
  ])
  const note = setupNote(issues)
  expect(note).toContain('dns ✗ ENOTFOUND. Its last call hit a network error.')
  expect(note).toContain('reset ✗ ECONNRESET. Its last call hit a network error.')
  expect(note).toContain('login ✗ 401. Its login was refused.')
})

it('says where to renew an expired credential instead of asking for a login', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  const providers = async () => [
    {
      provider: 'anthropic',
      state: 'failing',
      cause: 'auth',
      error: '401 authentication_error expired token_expired',
      renew: 'https://gateway.example.com',
    },
  ]
  const issues = await check({
    ...host,
    want: ((api: unknown) => (api === HealthApi ? { providers } : undefined)) as never,
  })
  const issue = issues.find((candidate) => candidate.area === 'Providers')!
  expect(issue).toMatchObject({
    status: 'warn',
    impact:
      'Its credential expired. Generate a new one at https://gateway.example.com, then resume the failed conversations with a message.',
  })
  expect(issue.fix).toBeUndefined()
})

it('has no agent warning once the pinned provider has a login', async () => {
  const issues = await check(await checkHost({ logins: ['openrouter', 'openai-codex'] }))
  expect(issues.find((issue) => issue.area === 'Agent models')?.status).toBe('ok')
})

it('warns about a missing worktree setup until one is configured', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  await writeFile(join(host.projectRoot, 'composer.json'), '{}')
  await git(host.projectRoot, 'init', '-q', '-b', 'main')
  await git(
    host.projectRoot,
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'first',
  )
  const workspaces = [...host.extensions(), { name: 'workspaces', enabled: true }] as ReturnType<
    typeof host.extensions
  >
  const row = async (settings: JsonObject, decision: boolean | null = true) =>
    (
      await check({
        ...host,
        extensions: () => workspaces,
        projectSetup: async () => ({ config: true, decision }),
        projectSettings: async () => settings,
      })
    ).find((issue) => issue.area === 'Worktree setup')
  // Undecided, the project's settings read as empty: nothing to judge yet.
  expect(await row({}, null)).toBeUndefined()
  expect(await row({})).toMatchObject({
    status: 'warn',
    summary: 'none, though the project has composer.json',
  })
  expect(await row({ isolates: { worktree: { setup: ['composer install'] } } })).toMatchObject({
    status: 'ok',
  })
})

it('warns while the project setup is undecided, without judging the settings it ignores', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  const workspaces = [...host.extensions(), { name: 'workspaces', enabled: true }] as ReturnType<
    typeof host.extensions
  >
  const areas = async (decision: boolean | null) =>
    (
      await check({
        ...host,
        extensions: () => workspaces,
        projectSetup: async () => ({ config: true, decision }),
        // An undecided project's settings read as empty.
        projectSettings: async (): Promise<JsonObject> =>
          decision ? { lander: { checks: ['pnpm check'] } } : {},
      })
    ).filter((issue) => ['Project setup', 'Lander checks'].includes(issue.area))
  expect(await areas(null)).toEqual([
    expect.objectContaining({
      area: 'Project setup',
      status: 'warn',
      fix: { label: 'Decide', command: 'manager.open' },
    }),
  ])
  expect(await areas(true)).toEqual([
    expect.objectContaining({ area: 'Lander checks', status: 'ok' }),
  ])
  expect((await areas(false)).map((issue) => issue.area)).toEqual(['Lander checks'])
})

it('warns about a listed root without memories until it has one', async () => {
  const host = await checkHost({ logins: ['openrouter', 'openai-codex'] })
  const docs: Record<string, Record<number, JsonObject>> = {
    'lineage.roots': { 1: { roots: [1] } },
    'lineage.memory': { 1: { memories: {} } },
    'lineage.tally': { 1: { tokens: 0 } },
  }
  const row = async () =>
    (await check(host, async (doc, id) => docs[doc.definition.kind][id] as never)).find(
      (issue) => issue.area === 'Project memory',
    )
  // A root that never branched (a fresh project) has nothing to warn about yet.
  expect(await row()).toBeUndefined()
  docs['lineage.tally'][1] = { tokens: 0, since: 3 }
  expect(await row()).toMatchObject({
    status: 'warn',
    summary: 'none in root #1',
    impact: expect.stringContaining('full project context'),
  })
  docs['lineage.memory'][1] = {
    memories: { stack: { kind: 'fact', line: 'TypeScript', body: 'TypeScript.', updated: 0 } },
  }
  expect(await row()).toBeUndefined()
})

it('notes the primary agent only when its warnings change, and once when they clear', async () => {
  const seen = {}
  const tx = { doc: async () => seen } as unknown as Tx
  const id = 7 as ConversationId
  const warn: SetupIssue = { area: 'Secrets', status: 'warn', summary: 'X missing' }
  const info: SetupIssue = { area: 'Tailscale', status: 'info', summary: 'off' }
  const content = async (issues: SetupIssue[]) =>
    (await noteFor(tx, id, issues, 0))?.entries[0].model[0].content
  expect(await content([warn, info])).toContain('- Secrets: X missing')
  expect(await content([warn])).toBeUndefined()
  expect(await content([{ ...warn, summary: 'Y missing' }])).toContain('Y missing')
  expect(await content([info])).toContain('resolved')
  expect(await content([info])).toBeUndefined()
  expect(await noteFor(tx, id, undefined, 0)).toBeUndefined()
})
