import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { fauxServer, post, temp, removeTemp } from '../../../test/helpers.ts'
import { updateSettings } from '../../../lib/settings.ts'
import type { Snapshot } from '../types.ts'

it('shows the current project and saves its position across reads', async () => {
  const home = await temp('ultimate-sidebar-')
  await updateSettings(join(home, '.ultimate/settings.json'), (value) => {
    value.extensions = { enable: ['project-sidebar'] }
  })
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
  })
  try {
    const run = async (action: string, args: unknown = null) => {
      const response = await post(server, '/api/extensions/project-sidebar/actions/' + action, {
        args,
      })
      expect(response.status).toBe(200)
      return response.data.result as Snapshot
    }
    const initial = await run('list')
    const current = initial.projects.find((p) => p.current)!
    expect(current.id).toBe(home)
    const added = await run('change', { type: 'section-add', title: 'Work' })
    await run('change', { type: 'move', project: current.id, section: added.layout.sections[1].id })
    expect((await run('list')).layout.sections[1].projects).toEqual([current.id])
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
