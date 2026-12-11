/**
 * The user's keyboard shortcuts in the browser: the map kept under `"shortcuts"` in `~/.ultimate/settings.json`, and
 * the actions that change it. Browser-safe.
 */
import { actionRef } from '../../shared/extension-api.ts'

/** Command id → the keys that replace its own (`mod+shift+j`), or `null` to turn its shortcut off. */
export type Shortcuts = Record<string, string | null>

/** No arguments → the user's shortcuts; entries that are neither keys nor `null` are left out. */
export const ListAction = actionRef<null, Shortcuts>('shortcuts', 'list')
/** `{ id, keys }` → the shortcuts after giving command `id` these keys, or turning it off with `null`. */
export const SetAction = actionRef<{ id: string; keys: string | null }, Shortcuts>(
  'shortcuts',
  'set',
)
/**
 * `{ id }` → the shortcuts after command `id` is back to its own keys; no `id` resets every command, keeping entries
 * `list` leaves out.
 */
export const ResetAction = actionRef<{ id?: string }, Shortcuts>('shortcuts', 'reset')

/** What Enter sends while a run works: `steer` (the default) or `followUp`; ⌥Enter sends the other. */
export type BusyEnter = 'steer' | 'followUp'
/** No arguments → `composer.busyEnter` in `~/.ultimate/settings.json`; a missing or unknown value reads as `steer`. */
export const BusyEnterAction = actionRef<null, BusyEnter>('shortcuts', 'busyEnter')
/** `{ value }` → the value, after saving it as `composer.busyEnter`. */
export const SetBusyEnterAction = actionRef<{ value: BusyEnter }, BusyEnter>(
  'shortcuts',
  'setBusyEnter',
)
