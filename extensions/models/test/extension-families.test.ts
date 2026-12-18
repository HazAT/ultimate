import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { familiesPath, projectKey } from '../../../lib/families-settings.ts'
import type { FamiliesView } from '../refs.ts'
import { fauxServer, post, removeTemp, temp } from '../../../test/helpers.ts'

async function readStoredFamilies(userHome: string, projectRoot: string) {
  const raw = JSON.parse(await readFile(familiesPath(userHome), 'utf8')) as {
    projects?: Record<string, { families?: Record<string, unknown> }>
  }
  return raw.projects?.[projectKey(projectRoot)]?.families ?? {}
}

it('keeps untouched extension families out of model-families.json, supports reset, preserves pre-existing user families and refreshes agent definitions on edit', async () => {
  const home = await temp('ultimate-ext-families-server-')
  const projectRoot = join(home, 'project')
  const extDir = join(home, '.ultimate/extensions/local-models')
  await mkdir(join(extDir, 'agents'), { recursive: true })
  await mkdir(projectRoot, { recursive: true })
  const faux = fauxProvider({
    models: [
      { id: 'base', reasoning: true },
      { id: 'local', reasoning: true },
      { id: 'alt', reasoning: true },
    ],
  })
  const provider = faux.getModel().provider
  const extensionSpec = {
    model: `${provider}/local`,
    thinking: 'high' as const,
    color: 'teal',
  }
  await writeFile(join(extDir, 'families.json'), JSON.stringify({ local: extensionSpec }))
  await writeFile(
    join(extDir, 'agents/local-helper.md'),
    '---\nname: local-helper\ndescription: Local helper\nfamily: local\n---\nHelp locally.\n',
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
    faux,
  })
  const action = (extension: string, name: string, args: unknown) =>
    post(server, `/api/extensions/${extension}/actions/${name}`, { args })
  const getFamilies = async () =>
    (await action('models', 'families', null)).data.result as FamiliesView
  const save = async (
    edit: (
      specs: Record<string, { model?: string; thinking?: string; color?: string; fast?: boolean }>,
    ) => void,
  ) => {
    const view = await getFamilies()
    const specs = Object.fromEntries(
      view.families.map(({ name, model, thinking, color, fast }) => [
        name,
        { model, thinking, color, fast },
      ]),
    )
    edit(specs)
    expect(
      (await action('models', 'saveFamilies', { families: specs, assign: {}, unpin: [] })).status,
    ).toBe(200)
  }
  const setDisabled = (disable: string[]) =>
    writeFile(
      join(home, '.ultimate/settings.json'),
      JSON.stringify(disable.length ? { extensions: { disable } } : {}),
    )
  try {
    const initial = await getFamilies()
    expect(initial.families.find((item) => item.name === 'local')).toMatchObject({
      name: 'local',
      ...extensionSpec,
      builtin: false,
      extension: 'local-models',
      defaultThinking: true,
    })
    expect(initial.families.find((item) => item.name === 'local')?.customized).toBeUndefined()
    expect(initial.users.find((item) => item.id === 'agent/local-helper')).toMatchObject({
      family: 'local',
      natural: 'local',
    })

    // Saving an unrelated family must not copy untouched extension families into model-families.json.
    await save((specs) => {
      specs.fast = { ...specs.fast, model: `${provider}/base` }
    })
    expect(await readStoredFamilies(home, projectRoot)).not.toHaveProperty('local')

    // Disabling the extension removes its untouched family cleanly.
    await setDisabled(['local-models'])
    expect((await getFamilies()).families.find((item) => item.name === 'local')).toBeUndefined()

    // Pre-existing user-saved family with the same name and fields survives after the extension is enabled and an unrelated family is saved.
    await save((specs) => {
      specs.local = { ...extensionSpec }
    })
    expect(await readStoredFamilies(home, projectRoot)).toHaveProperty('local')
    await setDisabled([])
    await save((specs) => {
      specs.fast = { ...specs.fast, model: `${provider}/alt` }
    })
    expect(await readStoredFamilies(home, projectRoot)).toHaveProperty('local')
    await setDisabled(['local-models'])
    expect((await getFamilies()).families.find((item) => item.name === 'local')).toMatchObject(
      extensionSpec,
    )

    // Re-enabling shows customized: true until Reset omits the override and restores extension defaults.
    await setDisabled([])
    expect((await getFamilies()).families.find((item) => item.name === 'local')?.customized).toBe(
      true,
    )
    await save((specs) => {
      delete specs.local
    })
    expect(await readStoredFamilies(home, projectRoot)).not.toHaveProperty('local')
    expect(
      (await getFamilies()).families.find((item) => item.name === 'local')?.customized,
    ).toBeUndefined()

    // Customizing the extension family marks it customized and Reset brings back the extension's default.
    await save((specs) => {
      specs.local = { ...specs.local, model: `${provider}/alt`, color: 'rose' }
    })
    expect((await getFamilies()).families.find((item) => item.name === 'local')).toMatchObject({
      model: `${provider}/alt`,
      color: 'rose',
      extension: 'local-models',
      customized: true,
    })
    await save((specs) => {
      delete specs.local
    })
    expect((await getFamilies()).families.find((item) => item.name === 'local')).toMatchObject({
      ...extensionSpec,
      extension: 'local-models',
    })
    expect(
      (await getFamilies()).families.find((item) => item.name === 'local')?.customized,
    ).toBeUndefined()

    // Editing a customized field back to the extension default strips the override instead of pinning it.
    await save((specs) => {
      specs.local = { ...specs.local, thinking: 'low' }
    })
    expect(await readStoredFamilies(home, projectRoot)).toMatchObject({
      local: { thinking: 'low' },
    })
    await save((specs) => {
      specs.local = { ...specs.local, thinking: 'high' }
    })
    expect(await readStoredFamilies(home, projectRoot)).not.toHaveProperty('local')

    // A pre-existing empty saved family ({}) also survives an unrelated save when an extension shares its name.
    await setDisabled(['local-models'])
    await save((specs) => {
      specs.local = {}
    })
    expect(await readStoredFamilies(home, projectRoot)).toMatchObject({ local: {} })
    await setDisabled([])
    await save((specs) => {
      specs.fast = { ...specs.fast, model: `${provider}/base` }
    })
    expect(await readStoredFamilies(home, projectRoot)).toMatchObject({ local: {} })
    await setDisabled(['local-models'])
    expect((await getFamilies()).families.find((item) => item.name === 'local')).toBeDefined()
    await setDisabled([])
    await save((specs) => {
      delete specs.local
    })

    // Editing families.json invalidates agentDefinitions' fileMemo cache.
    await writeFile(
      join(extDir, 'families.json'),
      JSON.stringify({ local: { ...extensionSpec, model: `${provider}/alt` } }),
    )
    const discovery = (await action('subagents', 'definitions', null)).data.result as {
      definitions: { name: string; runs?: { family?: string; model?: { modelId: string } } }[]
    }
    expect(discovery.definitions.find((item) => item.name === 'local-helper')?.runs).toMatchObject({
      family: 'local',
      model: { modelId: 'alt' },
    })
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
