import { mkdir, rm, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { join, resolve } from 'node:path'
import { ModelRuntime, ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { deleteDefinition, discoverAgents, saveDefinition, saveOverlay } from '../lib/agents.ts'
import { discoverExtensions } from '../lib/discovery.ts'
import { Standing } from '../extensions/subagents/api.ts'
import promptExtension from '../extensions/prompt/server.ts'
import { context, prepareHarness } from '../server/harness.ts'
import { Metadata } from '../server/metadata.ts'
import { createTestExtensionHost, removeTemp, temp } from './helpers.ts'

const homes: string[] = []
afterEach(async () => {
  for (const dir of homes.splice(0)) await removeTemp(dir)
})

it('memoizes extension and agent discovery across warm reads while reflecting direct temp edits, overlays and saves', async () => {
  const home = await temp('ultimate-discovery-cache-')
  homes.push(home)
  const ultimateRoot = resolve('.')
  const projectRoot = join(home, 'project')
  const userHome = join(home, 'user')
  await mkdir(join(projectRoot, '.ultimate/extensions/custom-ext'), { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/extensions/custom-ext/server.ts'),
    'export default { name: "custom-ext" }\n',
  )
  new ProjectTrustStore(join(userHome, '.ultimate')).set(projectRoot, true)
  const runtime = await ModelRuntime.create()

  const firstExtensions = await discoverExtensions(ultimateRoot, projectRoot, userHome)
  expect(firstExtensions.some((entry) => entry.name === 'custom-ext' && entry.enabled)).toBe(true)

  await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)
  const startWarm = performance.now()
  const warmAgents = await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)
  const warmMs = performance.now() - startWarm
  expect(warmMs).toBeLessThan(50)
  expect(warmAgents.definitions.some((definition) => definition.name === 'scout')).toBe(true)

  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['custom-ext'] } }),
  )
  const disabledExtensions = await discoverExtensions(ultimateRoot, projectRoot, userHome)
  expect(disabledExtensions.find((entry) => entry.name === 'custom-ext')?.enabled).toBe(false)

  await saveDefinition(
    { projectRoot, userHome },
    runtime,
    'project',
    'custom-helper',
    { description: 'First version', family: 'fast' },
    'Run the first pass.',
  )
  expect(
    (await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)).definitions.find(
      (definition) => definition.name === 'custom-helper',
    )?.description,
  ).toBe('First version')

  const baseScout = warmAgents.definitions.find((definition) => definition.name === 'scout')!
  const savedOverlay = await saveOverlay(
    { ultimateRoot, projectRoot, userHome },
    runtime,
    'user',
    'scout',
    {
      description: baseScout.description,
      family: baseScout.family,
      thinking: baseScout.thinking,
      tools: baseScout.tools,
      skills: baseScout.skills,
      summaries: baseScout.summaries,
    },
    `${baseScout.instructions}\n\nAlways cite line numbers.`,
  )
  const withOverlay = (
    await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)
  ).definitions.find((definition) => definition.name === 'scout')!
  expect(withOverlay.instructions).toContain('Always cite line numbers.')
  expect(withOverlay.overlays).toContain(savedOverlay.path)

  const skippedOverlay = (
    await discoverAgents(ultimateRoot, projectRoot, userHome, runtime, savedOverlay.path)
  ).definitions.find((definition) => definition.name === 'scout')!
  expect(skippedOverlay.instructions).not.toContain('Always cite line numbers.')
  expect(
    (await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)).definitions.find(
      (definition) => definition.name === 'scout',
    )?.instructions,
  ).toContain('Always cite line numbers.')

  await deleteDefinition({ projectRoot, userHome }, 'project', 'custom-helper')
  expect(
    (await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)).definitions.some(
      (definition) => definition.name === 'custom-helper',
    ),
  ).toBe(false)

  await rm(savedOverlay.path)
  expect(
    (await discoverAgents(ultimateRoot, projectRoot, userHome, runtime)).definitions.find(
      (definition) => definition.name === 'scout',
    )?.instructions,
  ).not.toContain('Always cite line numbers.')
})

it('reuses prepared instruction reads inside prompt beforeInput without repeating filesystem scans in tx', async () => {
  const home = await temp('ultimate-prompt-tx-')
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(projectRoot, { recursive: true })
  await writeFile(join(projectRoot, 'AGENTS.md'), 'Initial project rules.\n')
  const prepared = await prepareHarness({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  prepared.builds.refresh()
  const opened = await prepared.open(false)
  try {
    const resources = new Map<string, unknown>()
    const host = createTestExtensionHost({
      ...prepared,
      harness: () => opened.harness,
      metadata: Metadata,
      conversations: () => [],
      resource: (key: string, create: () => unknown) =>
        resources.get(key) ?? resources.set(key, create()).get(key),
    })
    const installed = promptExtension(host)
    await opened.harness.commit(async (tx) => {
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = opened.root.id
    }, context)
    const generationHook = installed.hooks![0] as {
      handlers: {
        prepareInput: (
          arg: { conversationId: typeof opened.root.id },
          ctx: typeof context,
        ) => Promise<void>
        beforeInput: (
          input: unknown,
          api: {
            tx: Parameters<Parameters<typeof opened.harness.commit>[0]>[0]
            conversationId: typeof opened.root.id
          },
        ) => Promise<{ entries?: { data?: unknown }[] } | undefined>
      }
    }
    await generationHook.handlers.prepareInput({ conversationId: opened.root.id }, context)
    await opened.harness.commit(
      (tx) => generationHook.handlers.beforeInput({}, { tx, conversationId: opened.root.id }),
      context,
    )

    await generationHook.handlers.prepareInput({ conversationId: opened.root.id }, context)
    let insideTxMs = 0
    const unchangedResult = await opened.harness.commit(async (tx) => {
      const start = performance.now()
      const note = await generationHook.handlers.beforeInput(
        {},
        { tx, conversationId: opened.root.id },
      )
      insideTxMs = performance.now() - start
      return note
    }, context)
    expect(unchangedResult).toBeUndefined()
    expect(insideTxMs).toBeLessThan(15)

    await writeFile(join(projectRoot, 'AGENTS.md'), 'Updated project rules.\n')
    await generationHook.handlers.prepareInput({ conversationId: opened.root.id }, context)
    const changedResult = await opened.harness.commit(
      (tx) => generationHook.handlers.beforeInput({}, { tx, conversationId: opened.root.id }),
      context,
    )
    expect(changedResult?.entries?.[0]?.data).toMatchObject({ docs: ['AGENTS.md'] })
  } finally {
    await opened.close()
  }
})
