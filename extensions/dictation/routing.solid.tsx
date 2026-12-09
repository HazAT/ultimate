import { createEffect, createRoot, createSignal, onSettled } from 'solid-js'
import { api, formatKeys, holdEscape, registerShortcut, ROOT, useAction } from '@/sdk/solid'
import { inProcess } from '../../lib/errors.shared.ts'
import { capture } from './capture.web.ts'
import type { Sink, Take } from './capture.web.ts'
import { SetSettingsAction, SettingsAction } from './refs.ts'
import type { DictationSettings } from './refs.ts'
import { createTalk } from './talk.web.ts'

const settings = createRoot(() => {
  const stored = useAction(SettingsAction, null, { conversation: ROOT, focus: true })
  const [pending, setPending] = createSignal<Partial<DictationSettings>>({})
  const read = <K extends keyof DictationSettings>(key: K, initial: DictationSettings[K]) =>
    pending()[key] ?? stored.data()?.[key] ?? initial
  const write = async (change: Partial<Omit<DictationSettings, 'pauseMs'>>) => {
    setPending((current) => ({ ...current, ...change }))
    try {
      await api.action(SetSettingsAction, change, { conversationId: ROOT })
      await stored.refetch()
    } finally {
      setPending(({ ...current }) => {
        for (const key of Object.keys(change) as (keyof typeof change)[])
          if (current[key] === change[key]) delete current[key]
        return current
      })
    }
  }
  return { read, write }
})

export const talkMode = () => settings.read('talk', 'tap')
export const setTalkMode = (talk: DictationSettings['talk']) => void settings.write({ talk })
export const shortcut = () => settings.read('shortcut', 'mod+shift+space')
export const setShortcut = (keys: string) => void settings.write({ shortcut: keys })
export const soundCues = () => settings.read('cues', true)
export const setSoundCues = (cues: boolean) => void settings.write({ cues })
export const streamingOn = () => settings.read('streaming', false)
export const setStreaming = (streaming: boolean) => void settings.write({ streaming })
export const pauseMs = () => settings.read('pauseMs', 700)
capture.setWantSamples(streamingOn)
export const shortcutHint = () => ({
  gesture: talkMode(),
  keys: formatKeys(shortcut()).join('+'),
})

type Target = { sink: Sink; wake?: () => void; ready?: () => boolean }
type Box = Target & { root: Element }

const boxes = new Map<Element, Box>()
let fallback: Target | undefined

export function registerBox(box: Box) {
  boxes.set(box.root, box)
  return () => void boxes.delete(box.root)
}

export function boxFor(sink: Sink) {
  const mine = [...boxes.values()].filter((box) => box.sink === sink && box.root.isConnected)
  const focused = document.activeElement
  return (
    mine.find((box) => focused && box.root.contains(focused)) ??
    mine.find((box) => (box.root as HTMLElement).offsetParent !== null) ??
    mine[0]
  )
}

export function setFallback(target: Target | undefined) {
  fallback = target
}

const boxSelector = '[data-ui="prompt-box"]'

function route() {
  const focused = document.activeElement?.closest(boxSelector)
  const box = focused && boxes.get(focused)
  if (box) return { target: box }
  if (fallback) return { target: fallback }
  const main = [
    ...document.querySelectorAll(
      `[data-ui="composer"][data-composer-target="conversation"] ${boxSelector}`,
    ),
  ].find((element) => !element.closest('[inert]'))
  const target = main && boxes.get(main)
  if (target) return { target, editor: main.querySelector('textarea') }
  return undefined
}

export function DictationShortcuts() {
  let owner: Take | undefined
  const talk = createTalk({
    tap: () => talkMode() === 'tap',
    talking: () => owner?.active() ?? false,
    async press() {
      owner = undefined
      const routed = route()
      if (!routed || capture.talking()) return
      routed.editor?.focus()
      const { target } = routed
      if (target.ready && !target.ready()) return
      target.wake?.()
      owner = capture.press(target.sink)
      await owner?.started
    },
    async release() {
      const finishing = owner
      owner = undefined
      await finishing?.release()
    },
    cancel: async () => owner?.cancel(),
    overCancel: () => false,
  })
  onSettled(() => {
    const unregister = registerShortcut(
      shortcut,
      (event) => {
        if (talkMode() === 'tap' && !event.repeat && !owner?.active()) {
          const target = route()?.target
          owner = target && capture.take(target.sink)
        }
        talk.keyDown(event)
      },
      {
        allowInInput: true,
        repeat: true,
        layer: () => document.activeElement?.closest(boxSelector) ?? document.body,
        description: 'Talk: dictate into the prompt box',
      },
    )
    const releaseKey = (event: KeyboardEvent) => {
      if (talk.keyUp(event)) event.preventDefault()
    }
    window.addEventListener('keyup', releaseKey)
    return () => {
      unregister()
      window.removeEventListener('keyup', releaseKey)
      talk.reset()
    }
  })
  createEffect(
    () => capture.pending(),
    (pending) =>
      pending
        ? holdEscape(() => {
            const take = capture.take()
            owner = undefined
            talk.reset()
            if (take) inProcess('a recording lives and ends with this open page', take.cancel())
          })
        : undefined,
  )
  return null
}
