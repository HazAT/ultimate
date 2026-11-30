import type { JsonValue } from '@earendil-works/chord/json'
import type { PresentPage } from '../../shared/protocol.ts'
import { viewerUiKey } from '../../shared/protocol.ts'

export type Person = {
  key: string
  name: string
  login?: string
  initials: string
  hue: number
  visible: boolean
  surface?: string
  conversation?: number
}

const hash = (text: string) => {
  let value = 0
  for (const char of text) value = (value * 31 + char.codePointAt(0)!) >>> 0
  return value
}

export function initialsOf(name: string) {
  const words = name
    .split('@')[0]
    .split(/[\s._+-]+/)
    .filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

const named = (name: string) => ({ name, initials: initialsOf(name) })

export function othersOf(
  pages: readonly PresentPage[],
  shared: Readonly<Record<string, JsonValue>> | undefined,
  own: string | undefined,
  machineUser: string,
): Person[] {
  const byView = new Map<string, Person>()
  for (const page of pages) {
    if (page.viewer === own) continue
    const key = page.viewer ?? ''
    const known = byView.get(key)
    if (known) {
      known.visible ||= page.visible
      if (!known.login && page.login) Object.assign(known, named(page.login), { login: page.login })
      continue
    }
    const read = (name: string) =>
      shared?.[page.viewer ? viewerUiKey(page.viewer, `shell.${name}`) : `shell.${name}`]
    const shown = read('shownSurface')
    const surface = shown && typeof shown === 'object' && 'id' in shown ? shown.id : read('surface')
    const conversation = read('conversation')
    byView.set(key, {
      key,
      ...named(page.login ?? (page.viewer || machineUser)),
      ...(page.login ? { login: page.login } : {}),
      hue: hash(key) % 360,
      visible: page.visible,
      ...(typeof surface === 'string' ? { surface } : {}),
      ...(typeof conversation === 'number' ? { conversation } : {}),
    })
  }
  return [...byView.values()].toSorted((a, b) => a.name.localeCompare(b.name))
}
