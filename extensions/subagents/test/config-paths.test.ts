import { expect, it } from 'vitest'
import { isConfigPath } from '../config-paths.ts'

it('lets @ultimate write configuration and refuses code', () => {
  expect(isConfigPath('/home/someone/.ultimate/settings.json')).toBe(true)
  expect(isConfigPath('/work/my-app/.ultimate/agents/reviewer.md')).toBe(true)
  expect(isConfigPath('/work/my-app/.gitignore')).toBe(true)
  expect(isConfigPath('/work/my-app/src/index.ts')).toBe(false)
  expect(isConfigPath('/work/my-app/.ultimate/extensions/deploys/server.ts')).toBe(false)
  expect(isConfigPath('/work/my-app/docs/ultimate.md')).toBe(false)
})
