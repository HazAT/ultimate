import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { boundedMemoState, syncFileMemo } from '../lib/memo.ts'
import type { FileMemoState } from '../lib/memo.ts'
import { meansNone } from '../lib/errors.shared.ts'
import { useProjectSetup } from '../lib/project-setup.ts'
import { loadSkills, stripFrontmatter } from '@earendil-works/pi-coding-agent'
import type { ResourceDiagnostic, Skill } from '@earendil-works/pi-coding-agent'

export type SkillScope = 'clone' | 'user' | 'project'

export type ScopedSkill = Skill & { scope: SkillScope; overrides: string[] }

type SkillHost = {
  ultimateRoot: string
  projectRoot: string
  userHome: string
  build?: () => { id: string }
}
type LoadedSkills = { skills: ScopedSkill[]; diagnostics: ResourceDiagnostic[] }

const ignoreFileNames = ['.gitignore', '.ignore', '.fdignore']
const skillsMemoByTarget = new Map<string, FileMemoState<LoadedSkills>>()

function collectSkillPaths(
  directory: string,
  includeRootFiles: boolean,
  seenDirectories: Set<string>,
  paths: string[],
) {
  paths.push(directory)
  let entries
  try {
    const canonical = realpathSync(directory)
    if (seenDirectories.has(canonical)) return
    seenDirectories.add(canonical)
    entries = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    meansNone(error)
    return
  }
  for (const ignoreName of ignoreFileNames)
    if (entries.some((entry) => entry.name === ignoreName)) paths.push(join(directory, ignoreName))
  const declaredSkill = entries.find((entry) => entry.name === 'SKILL.md')
  if (declaredSkill) {
    const skillPath = join(directory, 'SKILL.md')
    paths.push(skillPath)
    let isSkillFile = declaredSkill.isFile()
    if (declaredSkill.isSymbolicLink()) {
      try {
        isSkillFile = statSync(skillPath).isFile()
      } catch {
        isSkillFile = false
      }
    }
    if (isSkillFile) return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'SKILL.md')
      continue
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      collectSkillPaths(fullPath, false, seenDirectories, paths)
      continue
    }
    if (entry.isSymbolicLink()) {
      paths.push(fullPath)
      try {
        if (statSync(fullPath).isDirectory())
          collectSkillPaths(fullPath, false, seenDirectories, paths)
      } catch {
        continue
      }
      continue
    }
    if (includeRootFiles && entry.isFile() && entry.name.endsWith('.md')) paths.push(fullPath)
  }
}

function skillPaths(host: SkillHost, cwd: string) {
  const paths = [join(host.userHome, '.ultimate/trust.json'), join(host.projectRoot, '.git')]
  const candidateRoots = [
    join(host.ultimateRoot, 'skills'),
    join(cwd, '.pi/skills'),
    join(host.userHome, '.ultimate/skills'),
    join(host.projectRoot, '.agents/skills'),
    join(host.projectRoot, '.ultimate/skills'),
  ]
  for (const root of candidateRoots) collectSkillPaths(root, true, new Set(), paths)
  return paths
}

function readSkills(host: SkillHost, cwd: string): LoadedSkills {
  const trusted = useProjectSetup(host.projectRoot, host.userHome)
  const layersInOverrideOrder: [string, SkillScope][] = [
    [join(host.ultimateRoot, 'skills'), 'clone'],
    [join(cwd, '.pi/skills'), 'project'],
    [join(host.userHome, '.ultimate/skills'), 'user'],
    ...(trusted
      ? ([
          [join(host.projectRoot, '.agents/skills'), 'project'],
          [join(host.projectRoot, '.ultimate/skills'), 'project'],
        ] as [string, SkillScope][])
      : []),
  ]
  const agentDir = join(host.userHome, '.ultimate')
  const winnersInScopeOrder = new Map<string, ScopedSkill>()
  const diagnostics: ResourceDiagnostic[] = []
  for (const [path, scope] of layersInOverrideOrder.filter(([folder]) => existsSync(folder))) {
    const loaded = loadSkills({ cwd, agentDir, skillPaths: [path], includeDefaults: false })
    diagnostics.push(...loaded.diagnostics)
    for (const skill of loaded.skills) {
      const earlier = winnersInScopeOrder.get(skill.name)
      winnersInScopeOrder.delete(skill.name)
      winnersInScopeOrder.set(skill.name, {
        ...skill,
        scope,
        overrides: earlier ? [...earlier.overrides, earlier.filePath] : [],
      })
    }
  }
  return { skills: [...winnersInScopeOrder.values()], diagnostics }
}

export function projectSkills(host: SkillHost, cwd = host.projectRoot): LoadedSkills {
  const cacheKey = `${host.ultimateRoot}\0${host.projectRoot}\0${host.userHome}\0${cwd}`
  const cached = syncFileMemo(
    {
      paths: () => skillPaths(host, cwd),
      read: () => readSkills(host, cwd),
      key: () =>
        `${host.build?.().id ?? ''}|${String(useProjectSetup(host.projectRoot, host.userHome))}`,
    },
    boundedMemoState(skillsMemoByTarget, cacheKey),
  )()
  return {
    skills: cached.skills.map((skill) => ({ ...skill, overrides: [...skill.overrides] })),
    diagnostics: [...cached.diagnostics],
  }
}

export function expandSkillCommand(text: string, skills: readonly Skill[]) {
  // Pi upstream: @earendil-works/pi-coding-agent@1.7.0 src/core/agent-session.ts _expandSkillCommand — copied block format. Drop when Pi exports the expansion.
  const match = /^\/skill:(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const skill = match && skills.find((candidate) => candidate.name === match[1])
  if (!match || !skill) return text
  const body = stripFrontmatter(readFileSync(skill.filePath, 'utf8')).trim()
  const block = `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`
  const args = match[2]?.trim()
  return args ? `${block}\n\n${args}` : block
}
