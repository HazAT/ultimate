import { createSignal } from 'solid-js'
import { sameHistory } from './history.web.ts'
import type { Prompt } from './history.web.ts'
import { forget as forgetIn, read, remember as rememberIn } from './storage.web.ts'
import type { Store } from './storage.web.ts'

export const KEY = 'ultimate.ext.prompt-history'
export const DIALOG = 'prompt-history'

function browserStore(): Store | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}
const store = browserStore()

const [history, setHistory] = createSignal<Prompt[]>(read(store, KEY) ?? [])
export { history }

const show = (next: Prompt[]) => {
  if (!sameHistory(next, history())) setHistory(next)
}

export function remember(added: readonly Prompt[]) {
  if (added.length) show(rememberIn(store, KEY, history(), added))
}

export function forget(prompt: Prompt) {
  show(forgetIn(store, KEY, history(), prompt))
}

export function refresh() {
  show(rememberIn(store, KEY, history(), []))
}

let origin: HTMLTextAreaElement | undefined
export const composerBox = (element: Element | null) =>
  element instanceof HTMLTextAreaElement && element.closest('[data-ui="prompt-box"]')
    ? element
    : undefined
export function captureOrigin() {
  origin = composerBox(document.activeElement)
}
export const takeOrigin = () => {
  const box = origin
  origin = undefined
  return box?.isConnected ? box : undefined
}
