import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isConfigPath, isInWriteRoot, writeRootsSetting } from '../config-paths.ts'

const roots = { cwd: '/work/my-app', project: '/work/my-app', userHome: homedir() }
const scratch = { ...roots, userHome: '/tmp/scratch-home' }
const allowed = (path: string) => isConfigPath(path, roots)

it('lets @ultimate write configuration and refuses code', () => {
  expect(allowed('~/.ultimate/settings.json')).toBe(true)
  expect(allowed(`${homedir()}/.ultimate/skills/deploy/SKILL.md`)).toBe(true)
  expect(isConfigPath('~/.ultimate/settings.json', scratch)).toBe(false)
  expect(isConfigPath('/tmp/scratch-home/.ultimate/settings.json', scratch)).toBe(true)
  expect(allowed('.ultimate/agents/reviewer.md')).toBe(true)
  expect(allowed('file:///work/my-app/.ultimate/settings.json')).toBe(true)
  expect(allowed('.gitignore')).toBe(true)
  expect(allowed(`${homedir()}/.gitignore`)).toBe(false)
  expect(allowed('/work/my-app/src/index.ts')).toBe(false)
  expect(allowed('.ultimate/extensions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/./extensions/deploys/server.ts')).toBe(false)
  expect(allowed(`${homedir()}/.ultimate/projects/my-app/worktrees/12/src/index.ts`)).toBe(false)
})

it('lets @ultimate write inside the user-allowed write roots, through symlinks, and nowhere else', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'write-roots-')))
  try {
    const vault = join(base, 'dotfiles/vault')
    mkdirSync(join(vault, 'Daily'), { recursive: true })
    mkdirSync(join(base, 'secret'))
    symlinkSync(vault, join(base, 'vault-link'))
    symlinkSync(join(base, 'secret'), join(vault, 'escape'))
    const writable = (path: string) => isInWriteRoot(path, [join(base, 'vault-link')], base)
    expect(writable('vault-link/Daily/today.md')).toBe(true)
    expect(writable(join(vault, 'new-folder/note.md'))).toBe(true)
    expect(writable('vault-link')).toBe(false)
    expect(writable('vault-link/../secret/key')).toBe(false)
    expect(writable('vault-link/escape/key')).toBe(false)
    expect(isInWriteRoot(join(vault, 'note.md'), [], base)).toBe(false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

it('reads subagents.writeRoots from settings and rejects a malformed value', () => {
  expect(writeRootsSetting({})).toEqual([])
  expect(writeRootsSetting({ subagents: { writeRoots: ['~/notes'] } })).toEqual(['~/notes'])
  expect(() => writeRootsSetting({ subagents: { writeRoots: '~/notes' } })).toThrow(/writeRoots/)
  expect(() => writeRootsSetting({ subagents: { writeRoots: [''] } })).toThrow(/writeRoots/)
})
