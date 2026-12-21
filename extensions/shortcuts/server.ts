import { defineExtension } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { BusyEnterAction, ListAction, ResetAction, SetAction, SetBusyEnterAction } from './refs.ts'
import type { BusyEnter, Shortcuts } from './refs.ts'

export const reloadOnSettings = true

export default function shortcuts() {
  return defineExtension({ name: 'shortcuts' })
}

function stored(settings: JsonObject): JsonObject {
  const value = settings.shortcuts === undefined ? {} : settings.shortcuts
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('"shortcuts" in ~/.ultimate/settings.json must be an object')
  return value
}

const modifiers = new Set([
  'mod',
  'ctrl',
  'control',
  'alt',
  'option',
  'opt',
  'shift',
  'meta',
  'cmd',
  'command',
])

const validKeys = (keys: string) => {
  const parts = keys.toLowerCase().split('+')
  const key = parts.pop()!
  return Boolean(key) && !modifiers.has(key) && parts.every((part) => modifiers.has(part))
}

const usable = (value: JsonObject): Shortcuts =>
  Object.fromEntries(
    Object.entries(value).flatMap(([id, keys]): [string, string | null][] =>
      keys === null
        ? [[id, null]]
        : typeof keys === 'string' && validKeys(keys.trim())
          ? [[id, keys.trim()]]
          : [],
    ),
  )

async function change(userHome: string, modify: (map: JsonObject) => void) {
  let next: JsonObject = {}
  await updateSettings(userSettingsPath(userHome), (settings) => {
    next = { ...stored(settings) }
    modify(next)
    settings.shortcuts = next
  })
  return usable(next)
}

function composerOf(settings: JsonObject): JsonObject {
  const value = settings.composer === undefined ? {} : settings.composer
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('"composer" in ~/.ultimate/settings.json must be an object')
  return value
}

const busyEnterOf = (settings: JsonObject): BusyEnter =>
  composerOf(settings).busyEnter === 'followUp' ? 'followUp' : 'steer'

const commandId = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('id must be a command id')
  return value.trim()
}

export const actions: Record<string, ExtensionAction> = {
  list: implementAction(ListAction, async (_args, { host }) =>
    usable(stored(await readSettings(userSettingsPath(host.userHome)))),
  ),
  set: implementAction(SetAction, async (args, { host }) => {
    const input = args as { id?: unknown; keys?: unknown } | null
    const id = commandId(input?.id)
    const keys = input?.keys
    if (keys !== null && (typeof keys !== 'string' || !validKeys(keys.trim())))
      throw new Error(
        'keys must be modifiers (mod, ctrl, alt, shift, meta) and one key, such as mod+shift+j, or null to turn it off',
      )
    return change(host.userHome, (map) => {
      map[id] = keys === null ? null : keys.trim()
    })
  }),
  busyEnter: implementAction(BusyEnterAction, async (_args, { host }) =>
    busyEnterOf(await readSettings(userSettingsPath(host.userHome))),
  ),
  setBusyEnter: implementAction(SetBusyEnterAction, async (args, { host }) => {
    const value = (args as { value?: unknown } | null)?.value
    if (value !== 'steer' && value !== 'followUp')
      throw new Error("value must be 'steer' or 'followUp'")
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      settings.composer = { ...composerOf(settings), busyEnter: value }
    })
    return value
  }),
  reset: implementAction(ResetAction, async (args, { host }) => {
    const input = args as { id?: unknown } | null
    const fields =
      input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : undefined
    if (!fields || fields.some((field) => field !== 'id'))
      throw new Error('reset takes {} for every command or { id } for one')
    if (fields.length === 0)
      return change(host.userHome, (map) => {
        for (const id of Object.keys(usable(map))) delete map[id]
      })
    const id = commandId(input?.id)
    return change(host.userHome, (map) => {
      delete map[id]
    })
  }),
}
