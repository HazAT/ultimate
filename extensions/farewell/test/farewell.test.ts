import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { fauxServer, post, removeTemp, temp } from '../../../test/helpers.ts'

afterEach(() => vi.unstubAllEnvs())

it('stays dismissed in every project of the machine, across restarts, and never shows on a preview', async () => {
  const home = await temp('ultimate-farewell-')
  let server: Awaited<ReturnType<typeof fauxServer>> | undefined
  const open = async (state: string) => {
    await server?.close()
    server = await fauxServer({
      ultimateRoot: resolve('.'),
      projectRoot: home,
      userHome: home,
      home: join(home, state),
    })
  }
  const action = async (name: string) => {
    const response = await post(server!, `/api/extensions/farewell/actions/${name}`, { args: null })
    expect(response.status).toBe(200)
    return response.data.result
  }
  try {
    vi.stubEnv('ULTIMATE_INSTANCE_OWNER', '1')
    await open('preview')
    expect(await action('show')).toBe(false)
    vi.stubEnv('ULTIMATE_INSTANCE_OWNER', undefined)
    await open('one')
    expect(await action('show')).toBe(true)
    await action('dismiss')
    expect(await action('show')).toBe(false)
    await open('one')
    expect(await action('show')).toBe(false)
    await open('another-project')
    expect(await action('show')).toBe(false)
  } finally {
    await server?.close()
    await removeTemp(home)
  }
})
