import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { meansNone } from '../lib/errors.shared.ts'
import { fileMemoSync } from '../lib/memo.ts'
import { useProjectSetup } from '../lib/project-setup.ts'
import { loadSkills, stripFrontmatter } from '@earendil-works/pi-coding-agent'
import type { Skill } from '@earendil-works/pi-coding-agent'

export type SkillScope = 'clone' | 'user' | 'project'

export type ScopedSkill = Skill & { scope: SkillScope; overrides: string[] }

type Roots = { ultimateRoot: string; projectRoot: string; userHome: string }

function layersInOverrideOrder(host: Roots, cwd: string): [string, SkillScope][] {
  const trusted = useProjectSetup(host.projectRoot, host.userHome)
  return [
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
}

// Pi upstream: @earendil-works/pi-coding-agent@1.7.0 src/core/skills.ts loadSkillsFromDirInternal — mirrors which folders and files it reads. Drop when Pi reports them.
function pathsLoadSkillsReads(folder: string, top = true, filtered = false): string[] {
  let entries
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch (error) {
    meansNone(error)
    return [folder]
  }
  const names = new Set(entries.map((entry) => entry.name))
  const ignores = ['.gitignore', '.ignore', '.fdignore'].filter((name) => names.has(name))
  const files = [folder, ...ignores.map((name) => join(folder, name))]
  const skill = entries.find((entry) => entry.name === 'SKILL.md')
  if (skill) files.push(join(folder, 'SKILL.md'))
  filtered ||= ignores.length > 0
  if (skill?.isFile() && !filtered) return files
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(folder, entry.name)
    if (entry.isDirectory() || entry.isSymbolicLink())
      files.push(...pathsLoadSkillsReads(path, false, filtered))
    else if (top && entry.name.endsWith('.md')) files.push(path)
  }
  return files
}

const memos = new Map<string, () => ReturnType<typeof readSkills>>()

export function projectSkills(host: Roots, cwd = host.projectRoot) {
  const key = [host.ultimateRoot, host.projectRoot, host.userHome, cwd].join('\0')
  let memo = memos.get(key)
  if (!memo) {
    if (memos.size >= 64) memos.delete(memos.keys().next().value!)
    memo = fileMemoSync({
      paths: () =>
        layersInOverrideOrder(host, cwd).flatMap(([folder]) => pathsLoadSkillsReads(folder)),
      read: () => readSkills(host, cwd),
      key: () => String(useProjectSetup(host.projectRoot, host.userHome)),
    })
    memos.set(key, memo)
  }
  return memo()
}

function readSkills(host: Roots, cwd: string) {
  const agentDir = join(host.userHome, '.ultimate')
  const winnersInScopeOrder = new Map<string, ScopedSkill>()
  const diagnostics = []
  const layers = layersInOverrideOrder(host, cwd).filter(([folder]) => existsSync(folder))
  for (const [path, scope] of layers) {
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

export function expandSkillCommand(text: string, skills: readonly Skill[]) {
  // Pi upstream: @earendil-works/pi-coding-agent@1.9.0 src/core/agent-session.ts _expandSkillCommand — copied block format. Drop when Pi exports the expansion.
  const match = /^\/skill:(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const skill = match && skills.find((candidate) => candidate.name === match[1])
  if (!match || !skill) return text
  const body = stripFrontmatter(readFileSync(skill.filePath, 'utf8')).trim()
  const block = `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`
  const args = match[2]?.trim()
  return args ? `${block}\n\n${args}` : block
}
