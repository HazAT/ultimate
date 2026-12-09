import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { fauxServer, post, temp, removeTemp } from '../../../test/helpers.ts'
import { updateSettings } from '../../../lib/settings.ts'

it('shows Get ready until it is done or the user turned it off, across restarts', async () => {
  const home = await temp('ultimate-onboarding-')
  const userFile = join(home, '.ultimate/settings.json')
  const options = {
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    firstRun: true,
  }
  let server: Awaited<ReturnType<typeof fauxServer>> | undefined
  const action = async (name: string) => {
    const response = await post(server!, `/api/extensions/onboarding/actions/${name}`, { args: {} })
    expect(response.status).toBe(200)
    return response.data.result
  }
  try {
    server = await fauxServer(options)
    expect(await action('status')).toEqual({ firstRun: true })
    await updateSettings(userFile, (value) => {
      value.onboarding = false
    })
    expect(await action('status')).toEqual({ firstRun: false })
    await updateSettings(userFile, (value) => {
      delete value.onboarding
    })
    expect(await action('status')).toEqual({ firstRun: true })
    await action('firstRunDone')
    expect(await action('status')).toEqual({ firstRun: false })
    const first = server
    server = undefined
    await first.close()
    server = await fauxServer(options)
    expect(await action('status')).toEqual({ firstRun: false })
  } finally {
    await server?.close()
    await removeTemp(home)
  }
})
