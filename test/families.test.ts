import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { expect, it } from 'vitest'
import {
  BUILTIN_FAMILIES,
  definitionRuns,
  mergeFamilies,
  parseExtensionFamilies,
  parseFamilies,
} from '../lib/families.shared.ts'
import { readFamilies, readFamilyLayers, writeFamilies } from '../lib/families-settings.ts'
import { temp } from './helpers.ts'

const families = (value: unknown, project?: unknown) =>
  mergeFamilies(parseFamilies(value), parseFamilies(project))

it('runs a definition on its pin, else its family, else the default family', () => {
  const config = families({
    families: { fast: { model: 'acme/quick' }, local: { model: 'vllm/current', thinking: 'low' } },
    // An agent's family lives in its definition: an old settings assignment no longer moves it.
    assign: { 'agent/worker': 'local' },
  })
  const pin = { provider: 'acme', modelId: 'big' }
  expect(definitionRuns({ family: 'fast' }, config)).toEqual({
    family: 'fast',
    model: { provider: 'acme', modelId: 'quick' },
    via: 'family',
  })
  expect(definitionRuns({ model: pin, family: 'fast' }, config)).toEqual({
    model: pin,
    via: 'pin',
  })
  // The family's thinking applies unless the definition sets its own.
  expect(definitionRuns({ family: 'local' }, config).thinking).toBe('low')
  expect(definitionRuns({ family: 'local', thinking: 'max' }, config).thinking).toBe('max')
  // The default family runs the parent's model; an unknown family falls back to it.
  expect(definitionRuns({}, config)).toEqual({ family: 'default', via: 'family' })
  expect(definitionRuns({ family: 'gone' }, config)).toEqual({
    family: 'default',
    via: 'family',
  })
})

it('merges the project over the user over the built-ins, field by field', () => {
  const config = families(
    { families: { tiny: { model: 'acme/mini' }, local: { model: 'vllm/current' } } },
    { families: { tiny: { thinking: 'high' } } },
  )
  expect(config.families.tiny).toEqual({ model: 'acme/mini', thinking: 'high', color: 'emerald' })
  expect(config.families.local.model).toBe('vllm/current')
  expect(config.families.local.color).toBeTruthy()
  expect(() => parseFamilies({ families: { Bad: {} } })).toThrow('lowercase')
})

it("keeps each project's families and starts a project without its own from the first save", async () => {
  const userHome = await temp('ultimate-families-')
  const [a, b, c] = ['a', 'b', 'c'].map((name) => join(userHome, name))
  for (const root of [a, b, c]) await mkdir(root)
  const tiny = async (root: string) =>
    (await readFamilyLayers(userHome, root, {})).from +
    ' ' +
    (await readFamilies(userHome, root, {})).families.tiny.model
  expect(await tiny(a)).toBe('builtin openai-codex/gpt-6-luna')
  await writeFamilies(userHome, a, { families: { tiny: { model: 'vllm/a' } } })
  await writeFamilies(userHome, b, { families: { tiny: { model: 'vllm/b' } } })
  // Each keeps its own; a project that never saved starts from the first save, a's.
  expect(await tiny(a)).toBe('project vllm/a')
  expect(await tiny(b)).toBe('project vllm/b')
  expect(await tiny(c)).toBe('recent vllm/a')
  // The project's team settings apply over the most recent families, and its own families apply over them.
  const team = { modelFamilies: { families: { tiny: { model: 'acme/team' } } } }
  expect((await readFamilies(userHome, c, team)).families.tiny.model).toBe('acme/team')
  expect((await readFamilies(userHome, a, team)).families.tiny.model).toBe('vllm/a')
})

it('changes only its own project when another project saves', async () => {
  const userHome = await temp('ultimate-families-')
  const [ultimate, archaeology, fresh] = ['ultimate', 'archaeology', 'fresh'].map((name) =>
    join(userHome, name),
  )
  for (const root of [ultimate, archaeology, fresh]) await mkdir(root)
  const model = async (root: string) =>
    (await readFamilies(userHome, root, {})).families.default.model
  await writeFamilies(userHome, ultimate, { families: { default: { model: 'acme/opus' } } })
  await writeFamilies(userHome, archaeology, { families: { default: { model: 'acme/gemini' } } })
  expect(await model(archaeology)).toBe('acme/gemini')
  expect(await model(ultimate)).toBe('acme/opus')
  expect(await model(fresh)).toBe('acme/opus')
})

it("starts every project from the user's modelFamilies, under the saved and team families", async () => {
  const userHome = await temp('ultimate-families-')
  const [saved, fresh] = ['saved', 'fresh'].map((name) => join(userHome, name))
  for (const root of [saved, fresh, join(userHome, '.ultimate')]) await mkdir(root)
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({
      modelFamilies: { families: { review: { model: 'acme/review' } } },
    }),
  )
  await writeFamilies(userHome, saved, { families: { review: { color: 'indigo' } } })
  const review = async (root: string, settings = {}) =>
    (await readFamilies(userHome, root, settings)).families.review
  expect((await review(saved)).model).toBe('acme/review')
  expect((await review(saved)).color).toBe('indigo')
  expect((await review(fresh)).model).toBe('acme/review')
  const team = { modelFamilies: { families: { review: { model: 'acme/team' } } } }
  expect((await review(fresh, team)).model).toBe('acme/team')
})

it('validates extension families.json strictly and rejects built-in names and assign', () => {
  expect(
    parseExtensionFamilies({
      local: { model: 'ollama/qwen3', thinking: 'high', color: 'teal', fast: false },
    }),
  ).toEqual({
    local: { model: 'ollama/qwen3', thinking: 'high', color: 'teal', fast: false },
  })
  for (const builtin of Object.keys(BUILTIN_FAMILIES))
    expect(() => parseExtensionFamilies({ [builtin]: { model: 'ollama/qwen3' } })).toThrow(
      'cannot override built-in families',
    )
  expect(() => parseExtensionFamilies({ families: { local: { model: 'ollama/qwen3' } } })).toThrow(
    'put each family at the top level',
  )
  expect(() => parseExtensionFamilies({ assign: { summaries: 'local' } })).toThrow(
    'cannot set feature assignments',
  )
  expect(() => parseExtensionFamilies({ assign: {} })).toThrow('cannot set feature assignments')
  expect(() => parseExtensionFamilies({ assign: { color: 'rose' } })).toThrow(
    'cannot set feature assignments',
  )
  expect(() => parseExtensionFamilies({ local: { model: 'ollama/qwen3', extra: true } })).toThrow(
    'unknown field',
  )
  expect(() => parseExtensionFamilies(['local'])).toThrow('must be a JSON object')
})

it('discovers enabled extension families, respects trust and disable, and isolates errors', async () => {
  const userHome = await temp('ultimate-ext-families-')
  const clone = join(userHome, 'clone')
  const project = join(userHome, 'project')
  const userExt = join(userHome, '.ultimate/extensions/local-models')
  const badExt = join(userHome, '.ultimate/extensions/broken-models')
  const dirExt = join(userHome, '.ultimate/extensions/dir-models')
  const projectExt = join(project, '.ultimate/extensions/project-models')
  for (const dir of [clone, project, userExt, badExt, join(dirExt, 'families.json'), projectExt])
    await mkdir(dir, { recursive: true })
  await writeFile(
    join(userExt, 'families.json'),
    JSON.stringify({ local: { model: 'ollama/qwen3', thinking: 'high', color: 'teal' } }),
  )
  await writeFile(join(badExt, 'families.json'), '{not json')
  await writeFile(
    join(projectExt, 'families.json'),
    JSON.stringify({ team: { model: 'vllm/team-model', color: 'indigo' } }),
  )

  const untrusted = await readFamilyLayers(userHome, project, {}, clone)
  expect(untrusted.extensions.families).toEqual({
    local: { model: 'ollama/qwen3', thinking: 'high', color: 'teal' },
  })
  expect(untrusted.extensionOwners).toEqual({ local: 'local-models' })
  expect(untrusted.errors).toEqual([
    expect.stringContaining('broken-models/families.json:'),
    expect.stringContaining('dir-models/families.json:'),
  ])

  new ProjectTrustStore(join(userHome, '.ultimate')).set(project, true)
  const trusted = await readFamilyLayers(userHome, project, {}, clone)
  expect(trusted.extensions.families.team).toEqual({
    model: 'vllm/team-model',
    color: 'indigo',
  })
  expect(trusted.extensionOwners).toEqual({
    local: 'local-models',
    team: 'project-models',
  })

  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable: ['local-models', 'broken-models', 'dir-models'] } }),
  )
  const disabled = await readFamilyLayers(userHome, project, {}, clone)
  expect(disabled.extensions.families).toEqual({
    team: { model: 'vllm/team-model', color: 'indigo' },
  })
  expect(disabled.extensionOwners).toEqual({ team: 'project-models' })
  expect(disabled.errors).toEqual([])
})

it('replaces the whole spec on extension collision and layers user, project and saved overrides above it', async () => {
  const userHome = await temp('ultimate-ext-collision-')
  const clone = join(userHome, 'clone')
  const project = join(userHome, 'project')
  const alpha = join(userHome, '.ultimate/extensions/alpha-ext')
  const beta = join(userHome, '.ultimate/extensions/beta-ext')
  for (const dir of [clone, project, alpha, beta]) await mkdir(dir, { recursive: true })
  await writeFile(
    join(alpha, 'families.json'),
    JSON.stringify({
      local: { model: 'ollama/alpha', thinking: 'high', color: 'teal', fast: true },
    }),
  )
  await writeFile(join(beta, 'families.json'), JSON.stringify({ local: { model: 'ollama/beta' } }))

  const layers = await readFamilyLayers(userHome, project, {}, clone)
  expect(layers.extensions.families.local).toEqual({ model: 'ollama/beta' })
  expect(layers.extensionOwners.local).toBe('beta-ext')
  const merged = await readFamilies(userHome, project, {}, clone)
  expect(merged.families.local.model).toBe('ollama/beta')
  expect(merged.families.local.thinking).toBeUndefined()
  expect(merged.families.local.fast).toBeUndefined()
  expect(merged.families.local.color).not.toBe('teal')

  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families: { local: { thinking: 'medium' } } } }),
  )
  const projectSettings = {
    modelFamilies: { families: { local: { color: 'rose' } } },
  }
  expect((await readFamilies(userHome, project, projectSettings, clone)).families.local).toEqual({
    model: 'ollama/beta',
    thinking: 'medium',
    color: 'rose',
  })
  await writeFamilies(userHome, project, {
    families: { local: { model: 'ollama/saved' } },
  })
  expect((await readFamilies(userHome, project, projectSettings, clone)).families.local).toEqual({
    model: 'ollama/saved',
    thinking: 'medium',
    color: 'rose',
  })
})
