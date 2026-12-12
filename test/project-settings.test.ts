import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { expect, it } from 'vitest'
import { projectHome } from '../lib/project-paths.ts'
import { projectSettings } from '../lib/project-setup.ts'
import { temp } from './helpers.ts'

async function setup(committed: object, personal?: object) {
  const userHome = await temp('ultimate-personal-settings-')
  const root = await realpath(await temp('ultimate-personal-project-'))
  await mkdir(join(root, '.ultimate'), { recursive: true })
  await writeFile(join(root, '.ultimate/settings.json'), JSON.stringify(committed))
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  new ProjectTrustStore(join(userHome, '.ultimate')).set(root, true)
  if (personal) {
    const home = projectHome(root, userHome)
    await mkdir(home, { recursive: true })
    await writeFile(join(home, 'settings.json'), JSON.stringify(personal))
  }
  return { userHome, root }
}

it('lays the personal project settings over the committed ones and merges mcpServers by key', async () => {
  const { userHome, root } = await setup(
    {
      name: 'Committed',
      lander: { checks: [] },
      mcpServers: {
        cua: { command: 'cua' },
        docs: { url: 'https://docs.example' },
      },
    },
    {
      name: 'Mine',
      mcpServers: { docs: { disabled: true }, extra: { command: 'extra' } },
    },
  )
  expect(await projectSettings(root, userHome)).toEqual({
    name: 'Mine',
    lander: { checks: [] },
    mcpServers: {
      cua: { command: 'cua' },
      docs: { disabled: true },
      extra: { command: 'extra' },
    },
  })
})

it('reads the personal settings when the committed ones are not trusted', async () => {
  const { userHome, root } = await setup({ name: 'Committed' }, { name: 'Mine' })
  new ProjectTrustStore(join(userHome, '.ultimate')).set(root, false)
  expect(await projectSettings(root, userHome)).toEqual({ name: 'Mine' })
})
