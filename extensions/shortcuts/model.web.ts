import { sameKeys } from '@/sdk/solid'
import type { CommandItem } from '@/sdk/solid'
import type { Shortcuts } from './refs.ts'

export type Problem =
  | { kind: 'conflict'; others: readonly string[] }
  | { kind: 'blocked' | 'taken'; what: string }

export interface Row {
  id: string
  title: string
  extension: string
  keys?: string
  defaultKeys?: string
  state: 'default' | 'changed' | 'off'
  problems: Problem[]
}

const blocked: Record<string, string> = {
  'mod+w': 'close tab',
  'mod+q': 'quit',
  'mod+t': 'new tab',
  'mod+n': 'new window',
  'mod+shift+n': 'new private window',
  'mod+shift+t': 'reopen tab',
  'mod+shift+w': 'close window',
  'mod+tab': 'switch apps',
}

const taken: Record<string, string> = {
  'mod+a': 'select all',
  'mod+c': 'copy',
  'mod+v': 'paste',
  'mod+shift+v': 'paste as plain text',
  'mod+x': 'cut',
  'mod+z': 'undo',
  'mod+shift+z': 'redo',
  'mod+f': 'find',
  'mod+l': 'address bar',
  'mod+r': 'reload',
  'mod+p': 'print',
  'mod+s': 'save page',
}

const lookup = (table: Record<string, string>, keys: string) =>
  Object.entries(table).find(([chord]) => sameKeys(chord, keys))?.[1]

export function rows(commands: readonly CommandItem[], shortcuts: Shortcuts): Row[] {
  const list = commands.map((command): Row => ({
    id: command.id,
    title: command.title,
    extension: command.extension,
    keys: command.keys,
    defaultKeys: command.defaultKeys,
    state: !Object.hasOwn(shortcuts, command.id)
      ? 'default'
      : shortcuts[command.id] === null
        ? 'off'
        : 'changed',
    problems: [],
  }))
  for (const row of list) {
    const keys = row.keys
    if (!keys) continue
    const same = list.filter((other) => other.keys && sameKeys(other.keys, keys))
    const others = same.filter((other) => other !== row)
    if (others.length && same.some((other) => other.state === 'changed'))
      row.problems.push({ kind: 'conflict', others: others.map((other) => other.title) })
    const keeps = lookup(blocked, keys)
    if (keeps) row.problems.push({ kind: 'blocked', what: keeps })
    const gives = lookup(taken, keys)
    if (gives) row.problems.push({ kind: 'taken', what: gives })
  }
  return list
}

export const matches = (row: Row, query: string, shown: (keys: string) => string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [row.title, row.id, row.extension, row.keys ?? '', row.keys ? shown(row.keys) : ''].some(
    (text) => text.toLowerCase().includes(needle),
  )
}
