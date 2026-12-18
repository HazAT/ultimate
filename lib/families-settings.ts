import { join, resolve } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { discoverExtensions } from './discovery.ts'
import { mergeFamilies, parseExtensionFamilies, parseFamilies } from './families.shared.ts'
import type { Families, FamilySpec } from './families.shared.ts'
import { readJson, updateJson } from './json-file.ts'
import { decisionRoot, projectSettings } from './project-setup.ts'
import { readSettings, userSettingsPath } from './settings.ts'

export const EXTENSION_FAMILIES_FILE = 'families.json'

export const familiesPath = (userHome: string) => join(userHome, '.ultimate/model-families.json')

type Stored = { recent?: unknown; projects?: Record<string, unknown> }
type Layer = ReturnType<typeof parseFamilies>

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export function projectKey(projectRoot: string) {
  try {
    return decisionRoot(projectRoot)
  } catch {
    return resolve(projectRoot)
  }
}

async function readStored(path: string): Promise<Stored> {
  const value = await readJson<unknown>(path, {})
  if (!isObject(value)) throw new Error(`${path} must be a JSON object`)
  return value
}

export type FamilyLayers = {
  extensions: Layer
  extensionOwners: Record<string, string>
  user: Layer
  base: Layer
  from: 'project' | 'recent' | 'builtin'
  project: Layer
  errors: string[]
}

async function readExtensionFamilies(
  ultimateRoot: string | undefined,
  projectRoot: string,
  userHome: string,
  errors: string[],
): Promise<{ layer: Layer; owners: Record<string, string> }> {
  const families: Record<string, FamilySpec> = {}
  const owners: Record<string, string> = {}
  if (!ultimateRoot) return { layer: { families, assign: {} }, owners }
  const discovered = await discoverExtensions(ultimateRoot, projectRoot, userHome).catch(
    (error: unknown) => {
      errors.push(`extensions: ${String(error)}`)
      return []
    },
  )
  for (const extension of discovered) {
    if (!extension.enabled || !extension.files.includes(EXTENSION_FAMILIES_FILE)) continue
    const path = join(extension.path, EXTENSION_FAMILIES_FILE)
    try {
      const value = await readJson<unknown>(path, undefined)
      if (value === undefined) continue
      for (const [name, spec] of Object.entries(parseExtensionFamilies(value))) {
        families[name] = spec
        owners[name] = extension.name
      }
    } catch (error) {
      errors.push(
        `${extension.name}/${EXTENSION_FAMILIES_FILE}: ${error instanceof Error ? error.message : String(error)}. None of its families apply until it is fixed.`,
      )
    }
  }
  return { layer: { families, assign: {} }, owners }
}

export async function readFamilyLayers(
  userHome: string,
  projectRoot: string,
  settings?: JsonObject,
  ultimateRoot?: string,
): Promise<FamilyLayers> {
  const errors: string[] = []
  const parseLayerOrReportEmpty = (value: unknown, where: string) => {
    try {
      return parseFamilies(value)
    } catch (error) {
      errors.push(
        `${where}: ${error instanceof Error ? error.message : String(error)}. None of its families apply until it is fixed.`,
      )
      return parseFamilies(undefined)
    }
  }
  const { layer: extensions, owners: extensionOwners } = await readExtensionFamilies(
    ultimateRoot,
    projectRoot,
    userHome,
    errors,
  )
  const stored = await readStored(familiesPath(userHome)).catch((error: unknown): Stored => {
    errors.push(String(error))
    return {}
  })
  const user = await readSettings(userSettingsPath(userHome)).catch(
    (error: unknown): JsonObject => {
      errors.push(`${userSettingsPath(userHome)}: ${String(error)}`)
      return {}
    },
  )
  const own = isObject(stored.projects) ? stored.projects[projectKey(projectRoot)] : undefined
  const from = own !== undefined ? 'project' : stored.recent !== undefined ? 'recent' : 'builtin'
  return {
    extensions,
    extensionOwners,
    user: parseLayerOrReportEmpty(user.modelFamilies, 'user settings: modelFamilies'),
    base: parseLayerOrReportEmpty(own ?? stored.recent, `${familiesPath(userHome)} (${from})`),
    from,
    project: parseLayerOrReportEmpty(
      (settings ?? (await projectSettings(projectRoot, userHome))).modelFamilies,
      'project settings: modelFamilies',
    ),
    errors,
  }
}

export const mergeLayers = ({ extensions, user, base, from, project }: FamilyLayers) =>
  from === 'project'
    ? mergeFamilies(extensions, user, project, base)
    : mergeFamilies(extensions, user, base, project)

export async function readFamilies(
  userHome: string,
  projectRoot: string,
  settings?: JsonObject,
  ultimateRoot?: string,
): Promise<Families> {
  return mergeLayers(await readFamilyLayers(userHome, projectRoot, settings, ultimateRoot))
}

export async function writeFamilies(userHome: string, projectRoot: string, value: JsonObject) {
  parseFamilies(value)
  await updateJson(familiesPath(userHome), readStored, (stored) => {
    stored.recent ??= value
    stored.projects = {
      ...(isObject(stored.projects) ? stored.projects : {}),
      [projectKey(projectRoot)]: value,
    }
  })
}
