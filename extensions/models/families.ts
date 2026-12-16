import { clampThinkingLevel } from '@earendil-works/pi-ai'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { AgentDoc, configure } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import {
  agentUser,
  BUILTIN_FAMILIES,
  DEFAULT_FAMILY,
  definitionRuns,
  FEATURES,
  mergeFamilies,
  parseFamilies,
  RECOMMENDED_THINKING,
  refName,
  refOf,
} from '../../lib/families.shared.ts'
import type { Families, Feature, FamilySpec, ModelRef } from '../../lib/families.shared.ts'
import { mergeLayers, readFamilyLayers, writeFamilies } from '../../lib/families-settings.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { FamiliesView, FamilyUser, SaveFamilies } from './refs.ts'
import { Family } from './api.ts'

const featurePinsInSettings: Record<
  Feature,
  { key: string; read: (settings: JsonObject) => unknown }
> = {
  summaries: { key: 'summaryModel', read: (settings) => settings.summaryModel },
  preview: {
    key: 'instance.model',
    read: (settings) => {
      const instance = settings.instance
      return instance && typeof instance === 'object' && !Array.isArray(instance)
        ? instance.model
        : undefined
    },
  },
}
const pinned = (value: unknown) =>
  value === undefined
    ? undefined
    : value === null
      ? 'off'
      : typeof value === 'string'
        ? value
        : JSON.stringify(value)

const piDefault = (host: Pick<ExtensionHost, 'settings'>) => {
  const provider = host.settings.getDefaultProvider()
  const modelId = host.settings.getDefaultModel()
  return {
    model: provider && modelId ? { provider, modelId } : undefined,
    thinking: host.settings.getDefaultThinkingLevel(),
  }
}

async function read(host: ExtensionHost) {
  const project = await host.projectSettings()
  const layers = await readFamilyLayers(host.userHome, host.projectRoot, project, host.ultimateRoot)
  const config = mergeLayers(layers)
  const { definitions } = await agentDefinitions(host)
  return { project, layers, config, definitions }
}

export async function familiesView(host: ExtensionHost): Promise<FamiliesView> {
  const { project, layers, config, definitions } = await read(host)
  const user: JsonObject = await readSettings(userSettingsPath(host.userHome))
  const pi = piDefault(host)
  const defaults = mergeFamilies(layers.extensions, layers.user, layers.project).families
  const own = layers.from === 'project' ? layers.base.families : {}
  const teamFieldNotOverridden = (name: string) =>
    Object.entries(layers.project.families[name] ?? {}).some(
      ([field, value]) =>
        value !== undefined && own[name]?.[field as keyof FamilySpec] === undefined,
    )
  const families = Object.entries(config.families).map(([name, spec]) => {
    const follows = name === DEFAULT_FAMILY && !spec.model && pi.model
    const extension = Object.hasOwn(layers.extensionOwners, name)
      ? layers.extensionOwners[name]
      : undefined
    const customized =
      extension !== undefined &&
      Object.hasOwn(layers.base.families, name) &&
      Object.keys(layers.base.families[name]).length > 0
    const defaultThinking = Object.hasOwn(defaults, name) && defaults[name].thinking !== undefined
    return {
      name,
      ...spec,
      ...(follows ? { follows: refName(pi.model!), followsThinking: pi.thinking } : {}),
      builtin: Object.hasOwn(BUILTIN_FAMILIES, name),
      ...(extension ? { extension } : {}),
      ...(customized ? { customized: true as const } : {}),
      ...(defaultThinking ? { defaultThinking: true as const } : {}),
      ...(teamFieldNotOverridden(name) ? { project: true as const } : {}),
    }
  })
  const agents: FamilyUser[] = definitions.map((definition) => {
    const runs = definitionRuns(definition, config)
    const id = agentUser(definition.name)
    return {
      id,
      kind: 'agent',
      label: definition.name,
      description: definition.description,
      ...(runs.family ? { family: runs.family } : {}),
      natural: definition.family ?? DEFAULT_FAMILY,
      ...(definition.model
        ? {
            pinned: refName(definition.model),
            pinnedIn: definition.overlays?.at(-1) ?? definition.path,
          }
        : {}),
      source: definition.source,
    }
  })
  const features: FamilyUser[] = (Object.keys(FEATURES) as Feature[]).map((id) => {
    const { label, description, family } = FEATURES[id]
    const projectPin = pinned(featurePinsInSettings[id].read(project))
    const pin = projectPin ?? pinned(featurePinsInSettings[id].read(user))
    const assigned = config.assign[id] ?? family
    return {
      id,
      kind: 'feature',
      label,
      description,
      ...(pin
        ? {}
        : { family: Object.hasOwn(config.families, assigned) ? assigned : DEFAULT_FAMILY }),
      natural: family,
      ...(pin
        ? {
            pinned: pin,
            pinnedIn: `${projectPin ? 'project' : 'user'} settings: ${featurePinsInSettings[id].key}`,
          }
        : {}),
      ...(projectPin || Object.hasOwn(layers.project.assign, id) ? { project: true as const } : {}),
    }
  })
  return {
    families,
    users: [...agents, ...features],
    assign: layers.base.assign,
    from: layers.from,
    errors: layers.errors,
  }
}

function familyOverridesOnly(
  families: SaveFamilies['families'],
  defaults: Families['families'],
  preserved: Record<string, FamilySpec> = {},
) {
  const saved: Record<string, FamilySpec> = {}
  for (const [name, spec] of Object.entries(families)) {
    const builtin = Object.hasOwn(defaults, name) ? defaults[name] : undefined
    const keep = Object.hasOwn(preserved, name) ? preserved[name] : undefined
    const own: FamilySpec = {
      model: spec.model,
      thinking: spec.thinking,
      color: spec.color,
      fast: spec.fast,
    }
    const changed = Object.fromEntries(
      Object.entries(own).filter(
        ([key, value]) =>
          value !== undefined &&
          (!builtin ||
            builtin[key as keyof FamilySpec] !== value ||
            keep?.[key as keyof FamilySpec] === value),
      ),
    )
    const keepEmpty = keep !== undefined && Object.keys(keep).length === 0
    if (!builtin || keepEmpty || Object.keys(changed).length) saved[name] = changed
  }
  return saved
}

function preservedExtensionOverrides(layers: Awaited<ReturnType<typeof readFamilyLayers>>) {
  return Object.fromEntries(
    Object.entries(layers.base.families).filter(([name]) =>
      Object.hasOwn(layers.extensions.families, name),
    ),
  )
}

function omitEmptySettings(value: { families: object; assign: object }): JsonObject {
  return Object.fromEntries(
    Object.entries(value).filter(([, part]) => Object.keys(part).length),
  ) as JsonObject
}

export async function setDefault(host: ExtensionHost, name: string) {
  const ref = refOf(name)
  const model = ref && host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (
    !ref ||
    !model ||
    !(await host.models()).some(
      (item) => item.available && item.provider === ref.provider && item.id === ref.modelId,
    )
  )
    throw new Error(`Model ${name} is not available`)
  const thinkingLevel = clampThinkingLevel(model, RECOMMENDED_THINKING)
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
    host.ultimateRoot,
  )
  const effective = mergeLayers(layers).families
  const families = familyOverridesOnly(
    {
      ...effective,
      [DEFAULT_FAMILY]: { ...effective[DEFAULT_FAMILY], model: name, thinking: thinkingLevel },
    },
    mergeFamilies(layers.extensions, layers.user, layers.project).families,
    preservedExtensionOverrides(layers),
  )
  const assign =
    layers.from === 'project'
      ? layers.base.assign
      : Object.fromEntries(
          Object.entries(layers.base.assign).filter(
            ([user]) => !Object.hasOwn(layers.project.assign, user),
          ),
        )
  await writeFamilies(host.userHome, host.projectRoot, omitEmptySettings({ families, assign }))
  return { model: ref, thinkingLevel }
}

export async function saveFamilies(host: ExtensionHost, args: SaveFamilies) {
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
    host.ultimateRoot,
  )
  const defaults = mergeFamilies(layers.extensions, layers.user, layers.project).families
  const families = familyOverridesOnly(args.families, defaults, preservedExtensionOverrides(layers))
  const value = { families, assign: args.assign }
  parseFamilies(value)
  for (const user of Object.keys(args.assign))
    if (!Object.hasOwn(FEATURES, user))
      throw new Error(
        `${user}: only features are assigned here; an agent's family is its definition's`,
      )
  for (const name of Object.values(args.assign))
    if (!Object.hasOwn(args.families, name) && !Object.hasOwn(defaults, name))
      throw new Error(`Unknown family ${name}`)
  const before = mergeLayers(layers).families
  await writeFamilies(host.userHome, host.projectRoot, omitEmptySettings(value))
  await followFamilies(
    host,
    before,
    mergeLayers(
      await readFamilyLayers(
        host.userHome,
        host.projectRoot,
        await host.projectSettings(),
        host.ultimateRoot,
      ),
    ).families,
  )
  if (args.unpin.length)
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      for (const feature of args.unpin) {
        if (feature === 'summaries') delete settings.summaryModel
        if (feature === 'preview') {
          const instance = settings.instance
          if (instance && typeof instance === 'object' && !Array.isArray(instance)) {
            delete instance.model
            if (!Object.keys(instance).length) delete settings.instance
          }
        }
      }
    })
  return null
}

function familyRuns(host: ExtensionHost, families: Families['families'], name: string) {
  const spec = Object.hasOwn(families, name) ? families[name] : undefined
  const pi = name === DEFAULT_FAMILY ? piDefault(host) : undefined
  const ref = refOf(spec?.model) ?? pi?.model
  const model = spec && ref && host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (!model) return undefined
  const thinking = spec.thinking ?? pi?.thinking
  return {
    model: ref,
    ...(thinking ? { thinkingLevel: clampThinkingLevel(model, thinking) } : {}),
  }
}
const runsKey = (runs: { model?: ModelRef; thinkingLevel?: string } | undefined) =>
  runs?.model && `${refName(runs.model)} ${runs.thinkingLevel ?? ''}`

async function followFamilies(
  host: ExtensionHost,
  before: Families['families'],
  after: Families['families'],
) {
  const standing = host
    .conversations()
    .filter((each) => !each.parentConversationId && !each.branchOf && !each.forkOf)
  await host.harness().commit(async (tx) => {
    for (const { id } of standing) {
      const running = runsKey(await tx.doc(AgentDoc, id))
      const name =
        (await tx.doc(Family, id)).name ??
        (running === runsKey(familyRuns(host, before, DEFAULT_FAMILY)) ? DEFAULT_FAMILY : null)
      const next = name && familyRuns(host, after, name)
      if (next && runsKey(next) !== runsKey(familyRuns(host, before, name)))
        await configure(tx, id, next)
    }
  }, BACKGROUND_CONTEXT)
}
