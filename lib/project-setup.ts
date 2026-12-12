import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import type { JsonObject } from '@earendil-works/pi-durable'
import { errnoCode, isMissing } from './errors.shared.ts'
import { projectHome } from './project-paths.ts'

export function projectDiagnostics(projectRoot: string, userHome = homedir()) {
  const { error } = readDecision(projectRoot, userHome)
  return error ? [error] : []
}

async function readSettingsFile(path: string, report: (message: string) => void) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Project settings must be a JSON object')
    return value as JsonObject
  } catch (error) {
    if (!isMissing(error)) report(`${path}: ${String(error)}`)
    return {}
  }
}

export async function projectSettings(
  projectRoot: string,
  userHome: string,
  report: (message: string) => void = () => {},
): Promise<JsonObject> {
  const committed = useProjectSetup(projectRoot, userHome)
    ? await readSettingsFile(join(projectRoot, '.ultimate/settings.json'), report)
    : {}
  const personal = await readSettingsFile(
    join(projectHome(decisionRoot(projectRoot), userHome), 'settings.json'),
    report,
  )
  const servers = {
    ...(committed.mcpServers as JsonObject),
    ...(personal.mcpServers as JsonObject),
  }
  return {
    ...committed,
    ...personal,
    ...(Object.keys(servers).length > 0 && { mcpServers: servers }),
  }
}

export function decisionRoot(projectRoot: string) {
  const root = realpathSync(resolve(projectRoot))
  let link: string
  try {
    link = readFileSync(join(root, '.git'), 'utf8')
  } catch (error) {
    const folderOwnsDecision = isMissing(error) || errnoCode(error) === 'EISDIR'
    if (folderOwnsDecision) return root
    throw error
  }
  const gitdir = resolve(root, link.match(/^gitdir: (.+)$/m)![1])
  const submoduleOwnsDecision = !existsSync(join(gitdir, 'commondir'))
  if (submoduleOwnsDecision) return root
  const common = resolve(gitdir, readFileSync(join(gitdir, 'commondir'), 'utf8').trim())
  return basename(common) === '.git' ? realpathSync(dirname(common)) : root
}

export function readDecision(projectRoot: string, userHome = homedir()) {
  try {
    const root = decisionRoot(projectRoot)
    const entry = new ProjectTrustStore(join(userHome, '.ultimate')).getEntry(root)
    return { decision: entry?.path === root ? entry.decision : null }
  } catch (error) {
    return { decision: null, error: String(error) }
  }
}

export function projectDecision(projectRoot: string, userHome = homedir()) {
  return readDecision(projectRoot, userHome).decision
}

export function projectName(projectRoot: string, settings: JsonObject) {
  const name = typeof settings.name === 'string' ? settings.name.trim() : ''
  return name || basename(projectRoot)
}

export function useProjectSetup(projectRoot: string, userHome?: string) {
  return projectDecision(projectRoot, userHome) === true
}

export async function projectSetup(projectRoot: string, userHome?: string) {
  const root = join(projectRoot, '.ultimate')
  const config = ['extensions', 'agents', 'skills', 'settings.json'].some((name) =>
    existsSync(join(root, name)),
  )
  const readme = await readFile(join(root, 'README.md'), 'utf8').then(
    (text) =>
      Array.from(text)
        .slice(0, 16 * 1024)
        .join(''),
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    },
  )
  return { config, decision: projectDecision(projectRoot, userHome), ...(readme ? { readme } : {}) }
}
