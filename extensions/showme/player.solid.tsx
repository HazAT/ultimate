import type { ConversationId } from '@earendil-works/pi-durable'
import { MousePointer2, Pause, Play, Square, X } from '@lucide/solid'
import { Show, snapshot } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, errorMessage, ROOT, useExternal } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'
import { within } from '../../lib/timers.shared.ts'
import {
  previewFrame,
  shownPreview,
  previewFrameUrl,
  previews,
  showPreview,
} from '../instance/ui.solid.tsx'
import { speech, splitSentences } from '../read-aloud/ui.solid.tsx'
import type { Preview } from '../instance/refs.ts'
import type { FromFrame, ToFrame } from './protocol.web.ts'
import { isShowMe } from './protocol.web.ts'
import { RepairAction } from './refs.ts'
import type { ShowMeScript, ShowMeStep } from './refs.ts'

const READY_MS = 30_000

export type Replay = {
  conversation: ConversationId
  message: number
  steps: readonly ShowMeStep[]
  index: number
  paused: boolean
  phase: 'opening' | 'playing' | 'done' | 'broken' | 'failed'
  reason?: string
}

const replay = cell<Replay | undefined>(undefined)
let run: AbortController | undefined
let resumed: (() => void) | undefined

const update = (change: Partial<Replay>) => {
  const now = replay.get()
  if (now) replay.set({ ...now, ...change })
}

export const currentReplay = replay.get
export const onReplayChange = replay.subscribe

export function runningPreviewOf(
  known: readonly Preview[] | undefined,
  conversation: ConversationId,
  script: ShowMeScript,
) {
  const running = (known ?? []).filter(
    (preview) => preview.running && preview.conversationId === conversation,
  )
  const preview = running.find((item) => item.url === script.previewUrl) ?? running[0]
  const url = preview && previewFrameUrl(preview)
  return preview && url ? { preview, url } : undefined
}

function frameReady(origin: string, loaded: boolean, signal: AbortSignal) {
  return within(
    READY_MS,
    new Promise<Window>((resolve) => {
      const heard = (event: MessageEvent) => {
        const frame = previewFrame()?.contentWindow
        if (!frame || event.source !== frame || event.origin !== origin) return
        if (!isShowMe(event.data) || (event.data as FromFrame).showme !== 'ready') return
        removeEventListener('message', heard)
        resolve(frame)
      }
      signal.addEventListener('abort', () => removeEventListener('message', heard), { once: true })
      addEventListener('message', heard)
      if (loaded)
        previewFrame()?.contentWindow?.postMessage({ showme: 'hello' } satisfies ToFrame, origin)
    }),
    () => new Error('The preview did not answer; reload it and press Show me again.'),
    signal,
  )
}

function sendStep(
  frame: Window,
  origin: string,
  id: number,
  step: ShowMeStep,
  signal: AbortSignal,
) {
  return new Promise<string | undefined>((resolve, reject) => {
    const heard = (event: MessageEvent) => {
      if (event.source !== frame || event.origin !== origin || !isShowMe(event.data)) return
      const message = event.data as FromFrame
      if (message.showme !== 'done' || message.id !== id) return
      removeEventListener('message', heard)
      resolve(message.ok ? undefined : message.broken)
    }
    signal.addEventListener(
      'abort',
      () => {
        removeEventListener('message', heard)
        reject(signal.reason)
      },
      { once: true },
    )
    addEventListener('message', heard)
    frame.postMessage({ showme: 'step', id, step } satisfies ToFrame, origin)
  })
}

async function say(key: string, text: string) {
  speech.load(key, splitSentences(text, true).sentences, false)
  speech.play(0)
  await speech.idle()
}

function unpaused(signal: AbortSignal) {
  if (!replay.get()?.paused) return Promise.resolve()
  return new Promise<void>((resolve) => {
    resumed = resolve
    signal.addEventListener('abort', () => resolve(), { once: true })
  })
}

export async function startReplay(
  conversation: ConversationId,
  message: number,
  script: ShowMeScript,
) {
  stopReplay()
  const target = runningPreviewOf(previews(), conversation, script)
  const steps = snapshot(script.steps ?? [])
  if (!target || !steps.length) return
  const controller = new AbortController()
  run = controller
  const { signal } = controller
  replay.set({ conversation, message, steps, index: 0, paused: false, phase: 'opening' })
  const origin = new URL(target.url).origin
  try {
    const shown = shownPreview()
    const loaded = shown?.preview.id === target.preview.id && shown.url === target.url
    if (!loaded) showPreview(target.preview, target.url)
    const frame = await frameReady(origin, loaded, signal)
    update({ phase: 'playing' })
    for (const [index, step] of steps.entries()) {
      await unpaused(signal)
      signal.throwIfAborted()
      update({ index })
      const [broken] = await Promise.all([
        sendStep(frame, origin, index, step, signal),
        say(`showme:${conversation}/${message}:${index}`, step.say),
      ])
      signal.throwIfAborted()
      if (broken) {
        speech.stop()
        update({ phase: 'broken', reason: broken })
        await api.action(
          RepairAction,
          { conversation, message, step: index, reason: broken },
          { conversationId: ROOT },
        )
        return
      }
    }
    update({ phase: 'done' })
  } catch (error) {
    if (signal.aborted) return
    update({ phase: 'failed', reason: errorMessage(error) })
  }
}

export function pauseReplay() {
  update({ paused: true })
  speech.pause()
}

export function resumeReplay() {
  update({ paused: false })
  speech.resume()
  resumed?.()
  resumed = undefined
}

export function stopReplay() {
  if (run && !run.signal.aborted && speech.state.get().key?.startsWith('showme:')) speech.stop()
  run?.abort()
  run = undefined
  replay.set(undefined)
}

const iconButton =
  'h-auto rounded p-1 font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5'

export function ReplayStrip() {
  const now = useExternal(currentReplay, onReplayChange)
  return (
    <Show when={now()}>
      {(at) => {
        const count = () => at().steps.length
        const line = () => {
          const state = at()
          if (state.phase === 'opening') return 'Opening the preview…'
          if (state.phase === 'done') return 'That was the whole walkthrough.'
          if (state.phase === 'failed') return state.reason
          if (state.phase === 'broken')
            return `Step ${state.index + 1} broke: ${state.reason} · repairing`
          return state.steps[state.index]?.say
        }
        const live = () => at().phase === 'playing' || at().phase === 'opening'
        return (
          <div class="pointer-events-none fixed inset-x-0 top-11 z-50 flex justify-center px-3">
            <div
              class="pointer-events-auto flex w-full max-w-xl items-center gap-2.5 rounded-lg border border-border/70 bg-background/95 py-1.5 pr-1.5 pl-3 font-mono text-[11px] text-muted-foreground shadow-lg backdrop-blur-sm"
              data-showme-strip
            >
              <MousePointer2
                class={cn(
                  'size-3.5 shrink-0',
                  at().phase === 'broken' || at().phase === 'failed'
                    ? 'text-warning'
                    : 'text-brand',
                )}
              />
              <span class="shrink-0 tabular-nums">
                {at().phase === 'done' ? count() : at().index + 1}/{count()}
              </span>
              <span
                aria-live="polite"
                class={cn(
                  'line-clamp-2 min-w-0 flex-1 font-sans text-[13px] leading-snug text-foreground',
                  (at().phase === 'broken' || at().phase === 'failed') && 'text-warning',
                )}
                data-showme-line
              >
                {line()}
              </span>
              <span class="flex shrink-0 items-center">
                <Show when={live()}>
                  <Button
                    aria-label={at().paused ? 'Resume the walkthrough' : 'Pause the walkthrough'}
                    class={iconButton}
                    onClick={() => (at().paused ? resumeReplay() : pauseReplay())}
                    size={null}
                    title={at().paused ? 'Resume' : 'Pause'}
                    variant={null}
                  >
                    <Show when={at().paused} fallback={<Pause />}>
                      <Play />
                    </Show>
                  </Button>
                </Show>
                <Button
                  aria-label={live() ? 'Stop the walkthrough' : 'Close the walkthrough'}
                  class={iconButton}
                  onClick={() => stopReplay()}
                  size={null}
                  title={live() ? 'Stop' : 'Close'}
                  variant={null}
                >
                  <Show when={live()} fallback={<X />}>
                    <Square />
                  </Show>
                </Button>
              </span>
            </div>
          </div>
        )
      }}
    </Show>
  )
}
