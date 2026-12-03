import {
  readdir,
  readFile,
  realpath as resolveLinkTargetOnEveryDiscovery,
  stat,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { discoveryRoots } from './project-paths.ts'
import type { Source } from './project-paths.ts'
import { useProjectSetup } from './project-setup.ts'
import { extensionSettings, extensionSettingsFiles } from './extension-settings.ts'
import { coreTier, defaultOff } from '../shared/extension-api.ts'
import { declaredExtensions } from './declared.ts'
import { boundedMemoState, fileMemo } from './memo.ts'
import type { FileMemoState } from './memo.ts'

const sourceOrder = { builtin: 0, user: 1, project: 2 }

export const webFacet = (files: readonly string[]) =>
  files.includes('web.solid.tsx')
    ? 'web.solid.tsx'
    : files.includes('web.tsx')
      ? 'web.tsx'
      : undefined

export const reactFacetRemoved =
  'React facets were removed in 0.1: rename web.tsx to web.solid.tsx and port it to Solid; see "Moving a React facet to Solid" in extensions/README.md.'

export function compareExtensions(
  a: { name: string; source: Source; order?: number },
  b: { name: string; source: Source; order?: number },
) {
  return (
    (a.order ?? 0) - (b.order ?? 0) ||
    sourceOrder[a.source] - sourceOrder[b.source] ||
    a.name.localeCompare(b.name)
  )
}

type DiscoveredWinner = {
  name: string
  path: string
  target: string
  source: Source
  files: string[]
  core?: true
  requires?: string[]
  error?: string
}
type ExtensionSettings = Awaited<ReturnType<typeof extensionSettings>>

const winnersMemoByRoots = new Map<string, FileMemoState<DiscoveredWinner[]>>()
const settingsMemoByRoots = new Map<string, FileMemoState<ExtensionSettings>>()

async function extensionDiscoveryPaths(
  ultimateRoot: string,
  projectRoot: string,
  userHome?: string,
) {
  const home = userHome ?? homedir()
  const folders = await Promise.all(
    discoveryRoots(ultimateRoot, projectRoot, userHome).map(async (root) => {
      const directory = join(root.path, 'extensions')
      const entries = await readdir(directory, { withFileTypes: true }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
          return []
        },
      )
      return [
        directory,
        ...entries.flatMap((entry) => {
          if (!entry.isDirectory() && !entry.isSymbolicLink()) return []
          const path = join(directory, entry.name)
          return [path, join(path, 'api.ts')]
        }),
      ]
    }),
  )
  return [join(home, '.ultimate/trust.json'), join(projectRoot, '.git'), ...folders.flat()]
}

async function readExtensionWinners(
  ultimateRoot: string,
  projectRoot: string,
  userHome: string | undefined,
  includeProject: boolean,
): Promise<DiscoveredWinner[]> {
  const winners = new Map<string, DiscoveredWinner>()
  const builtinCore = new Set<string>()
  for (const root of discoveryRoots(ultimateRoot, projectRoot, userHome)) {
    if (root.source === 'project' && !includeProject && !useProjectSetup(projectRoot, userHome))
      continue
    const directory = join(root.path, 'extensions')
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return []
      },
    )
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const path = join(directory, entry.name)
      try {
        if (!(await stat(path)).isDirectory()) continue
        const files = await readdir(path)
        const coreBelongsToBuiltinName = root.source === 'builtin' || builtinCore.has(entry.name)
        const api = files.includes('api.ts') ? await readFile(join(path, 'api.ts'), 'utf8') : ''
        const core = coreBelongsToBuiltinName && coreTier.test(api)
        const { requires } = declaredExtensions(api, join(path, 'api.ts'))
        if (core && root.source === 'builtin') builtinCore.add(entry.name)
        winners.set(entry.name, {
          name: entry.name,
          path,
          target: await resolveLinkTargetOnEveryDiscovery(path),
          source: root.source,
          files,
          ...(core ? { core } : {}),
          ...(requires.length ? { requires } : {}),
        })
      } catch (error) {
        winners.set(entry.name, {
          name: entry.name,
          path,
          target: path,
          source: root.source,
          files: [],
          error: String(error),
        })
      }
    }
  }
  return [...winners.values()]
}

function cachedExtensionSettings(projectRoot: string, userHome?: string) {
  const home = userHome ?? homedir()
  const cacheKey = `${projectRoot}\0${home}`
  return fileMemo(
    {
      paths: async () => [
        ...extensionSettingsFiles(projectRoot, userHome),
        join(home, '.ultimate/trust.json'),
        join(projectRoot, '.git'),
      ],
      read: () => extensionSettings(projectRoot, userHome),
      key: () => String(useProjectSetup(projectRoot, userHome)),
    },
    boundedMemoState(settingsMemoByRoots, cacheKey),
  )()
}

export async function discoverExtensions(
  ultimateRoot: string,
  projectRoot: string,
  userHome?: string,
  includeProject = false,
  settings?: ExtensionSettings,
) {
  const home = userHome ?? homedir()
  const includeTrustedProject = includeProject || useProjectSetup(projectRoot, userHome)
  const winnersKey = `${ultimateRoot}\0${projectRoot}\0${home}\0${includeTrustedProject}`
  const winners = await fileMemo(
    {
      paths: () => extensionDiscoveryPaths(ultimateRoot, projectRoot, userHome),
      read: () => readExtensionWinners(ultimateRoot, projectRoot, userHome, includeProject),
      key: () => String(includeTrustedProject),
    },
    boundedMemoState(winnersMemoByRoots, winnersKey),
  )()
  settings ??= await cachedExtensionSettings(projectRoot, userHome)
  const { overrides } = settings
  const entries = winners
    .map((entry) => ({
      ...entry,
      files: [...entry.files],
      ...(entry.requires ? { requires: [...entry.requires] } : {}),
      enabled:
        entry.core ||
        (overrides.get(entry.name) ??
          !(entry.source === 'builtin' && defaultOff.includes(entry.name))),
      missing: [] as string[],
    }))
    .toSorted(compareExtensions)
  const on = (name: string) => entries.some((entry) => entry.name === name && entry.enabled)
  for (let changed = true; changed;) {
    changed = false
    for (const entry of entries) {
      const missing = (entry.requires ?? []).filter((name) => !on(name))
      if (!entry.enabled || entry.core || !missing.length) continue
      Object.assign(entry, { enabled: false, missing })
      changed = true
    }
  }
  return Object.assign(entries, { settings })
}
