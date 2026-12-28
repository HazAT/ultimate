import { lstat, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { updateSettings, userSettingsPath } from '../lib/settings.ts'
import { notices } from './helpers.ts'
import { fixture } from './server-fixture.ts'

const probe = `
import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'settings-probe' })
export const actions = {
  read: async (_args, { host }) => host.userSettings(),
  set: async (args, { host }) => {
    const { key, value } = args
    await host.updateUserSettings((settings) => {
      if (value === null) delete settings[key]
      else settings[key] = value
    })
    return host.userSettings()
  },
  burst: async (_args, { host }) => {
    await Promise.all([
      host.updateUserSettings((settings) => {
        settings.a = 1
      }),
      host.updateUserSettings((settings) => {
        settings.b = 2
      }),
      host.updateUserSettings((settings) => {
        settings.c = 3
      }),
    ])
    return host.userSettings()
  },
}
`

it('reads, updates, serializes and preserves symlinks on ~/.ultimate/settings.json through ExtensionHost', async () => {
  const { server, options } = await fixture(false, { 'settings-probe': probe })
  const invoke = (action: string, args: JsonObject = {}) =>
    server.extensions.invoke('settings-probe', action, args, new AbortController().signal)
  const file = userSettingsPath(options.userHome)

  // Missing file reads as empty and creates on first update.
  expect(await invoke('read')).toEqual({})
  expect(await invoke('set', { key: 'probe', value: { enabled: true } })).toEqual({
    probe: { enabled: true },
  })
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ probe: { enabled: true } })

  // Deleting a key removes it while leaving siblings intact.
  expect(await invoke('set', { key: 'other', value: 'keep' })).toEqual({
    probe: { enabled: true },
    other: 'keep',
  })
  expect(await invoke('set', { key: 'probe', value: null })).toEqual({ other: 'keep' })

  // Concurrent updates serialize without losing sibling keys, including against core updateSettings.
  const [burst] = await Promise.all([
    invoke('burst'),
    updateSettings(file, (settings) => {
      settings.core = true
    }),
  ])
  expect(burst).toMatchObject({ other: 'keep', a: 1, b: 2, c: 3 })
  expect(await invoke('read')).toEqual({ other: 'keep', a: 1, b: 2, c: 3, core: true })

  // Symlinked settings.json keeps its symlink and updates the target file.
  const target = join(options.userHome, 'real-settings.json')
  await writeFile(target, JSON.stringify({ linked: true }) + '\n')
  await rm(file)
  await symlink(target, file)
  expect(await invoke('set', { key: 'viaHost', value: 42 })).toEqual({
    linked: true,
    viaHost: 42,
  })
  expect((await lstat(file)).isSymbolicLink()).toBe(true)
  expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ linked: true, viaHost: 42 })
})

it('deduplicates notices on corrupt user settings, resets on recovery, and refuses to overwrite invalid files', async () => {
  const { server, options } = await fixture(false, { 'settings-probe': probe })
  const invoke = (action: string, args: JsonObject = {}) =>
    server.extensions.invoke('settings-probe', action, args, new AbortController().signal)
  const file = userSettingsPath(options.userHome)

  // Stop extension watchers so discovery reloads do not race with direct userSettings() checks.
  server.extensions.stopWatching()

  const countErrors = async () =>
    (await notices(server)).filter((entry) => entry.message.startsWith(`${file}: `)).length

  // Invalid JSON reports once across repeated reads and blocks writes without touching disk.
  await writeFile(file, '{broken')
  const before = await countErrors()
  expect(await invoke('read')).toEqual({})
  expect(await invoke('read')).toEqual({})
  expect(await invoke('read')).toEqual({})
  expect((await countErrors()) - before).toBe(1)
  await expect(invoke('set', { key: 'probe', value: 1 })).rejects.toThrow(SyntaxError)
  expect(await readFile(file, 'utf8')).toBe('{broken')

  // Non-object JSON reports once as a new distinct error and blocks writes.
  await writeFile(file, '[]\n')
  const beforeArray = await countErrors()
  expect(await invoke('read')).toEqual({})
  expect(await invoke('read')).toEqual({})
  expect((await countErrors()) - beforeArray).toBe(1)
  await expect(invoke('set', { key: 'probe', value: 1 })).rejects.toThrow(
    'Settings must be a JSON object',
  )
  expect(await readFile(file, 'utf8')).toBe('[]\n')

  // Clean read clears the deduplication state so a later identical failure notices again.
  await writeFile(file, JSON.stringify({ ok: true }) + '\n')
  expect(await invoke('read')).toEqual({ ok: true })
  await writeFile(file, '[]\n')
  const beforeRepeat = await countErrors()
  expect(await invoke('read')).toEqual({})
  expect((await countErrors()) - beforeRepeat).toBe(1)
})
