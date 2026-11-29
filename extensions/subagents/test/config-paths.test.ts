import { expect, it } from 'vitest'
import { isConfigPath } from '../config-paths.ts'

const roots = { project: '/work/my-app', userHome: '/home/someone' }
const allowed = (path: string) => isConfigPath(path, roots)

it('lets @ultimate write configuration and refuses code', () => {
  expect(allowed('~/.ultimate/settings.json')).toBe(true)
  expect(allowed('/home/someone/.ultimate/skills/deploy/SKILL.md')).toBe(true)
  expect(allowed('.ultimate/agents/reviewer.md')).toBe(true)
  expect(allowed('/work/my-app/.gitignore')).toBe(true)
  expect(allowed('/work/my-app/src/index.ts')).toBe(false)
  expect(allowed('.ultimate/extensions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/./extensions/deploys/server.ts')).toBe(false)
  expect(allowed('/home/someone/.ultimate/projects/my-app/worktrees/12/src/index.ts')).toBe(false)
})
