import type { ConversationId } from '@earendil-works/pi-durable'
import { MousePointer2, Pause, Play, Square, X } from '@lucide/solid'
import { Show, snapshot } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, errorMessage, ROOT, useExternal } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'
import { deadline, every } from '../../lib/timers.shared.ts'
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
const ACK_MS = 60_000

export type Replay = {
  conversation: ConversationId
  message: number
  steps: readonly ShowMeStep[]
  index: number
  paused: boolean
  phase: 'opening' | 'playing' | 'done' | 'broken' | 'failed'
  reason?: string
}

const replayState = cell<Replay | undefined>(undefined)
type BoundFrame = { element: HTMLIFrameElement; window: Window }
type ActiveReplay = { id: string; abort: AbortController; origin: string; frame?: BoundFrame }
let run: ActiveReplay | undefined
let resumed: (() => void) | undefined

const update = (change: Partial<Replay>) => {
  const now = replayState.get()
  if (now) replayState.set({ ...now, ...change })
}

export const currentReplay = replayState.get
export const onReplayChange = replayState.subscribe

export function runningPreviewOf(
  known: readonly Preview[] | undefined,
  conversation: ConversationId,
  script: ShowMeScript,
) {
  const preview = known?.find(
    (item) =>
      item.running && item.conversationId === conversation && item.url === script.previewUrl,
  )
  const frameUrl = preview && previewFrameUrl(preview)
  if (!preview || !frameUrl) return undefined
  const url = new URL(frameUrl)
  url.searchParams.set('shell', '')
  return { preview, url: url.href }
}

function frameReady(active: ActiveReplay, url: string) {
  const {
    id: replay,
    abort: { signal },
    origin,
  } = active
  const src = new URL(url).href
  return new Promise<BoundFrame>((resolve, reject) => {
    const listening = new AbortController()
    const stop = () => {
      expire()
      retry()
      listening.abort()
    }
    const hello = () => {
      const frame = previewFrame()
      if (frame?.src !== src || !frame.contentWindow) return
      active.frame = { element: frame, window: frame.contentWindow }
      active.frame.window.postMessage({ showme: 'hello', replay } satisfies ToFrame, origin)
    }
    const expire = deadline(READY_MS, () => {
      stop()
      reject(new Error('The preview did not answer; reload it and press Show me again.'))
    })
    const retry = every(250, hello)
    addEventListener(
      'message',
      (event: MessageEvent) => {
        if (
          event.source !== active.frame?.window ||
          event.origin !== origin ||
          !isShowMe(event.data)
        )
          return
        if (event.data.showme !== 'ready' || event.data.replay !== replay || !active.frame) return
        stop()
        resolve(active.frame)
      },
      { signal: listening.signal },
    )
    signal.addEventListener(
      'abort',
      () => {
        stop()
        reject(signal.reason)
      },
      { once: true, signal: listening.signal },
    )
    hello()
  })
}

const frameGone = () =>
  new Error(
    'The preview went away mid-step. Reopen it and check its state before replaying: the last step may have run.',
  )

function sendStep(active: ActiveReplay, frame: BoundFrame, id: number, step: ShowMeStep) {
  const {
    id: replay,
    abort: { signal },
    origin,
  } = active
  return new Promise<string | undefined>((resolve, reject) => {
    if (!isCurrentFrame(frame)) {
      reject(frameGone())
      return
    }
    const listening = new AbortController()
    const stop = () => {
      expire()
      listening.abort()
    }
    const expire = deadline(ACK_MS, () => {
      stop()
      reject(
        new Error(
          'The preview did not acknowledge the step. Check its state before replaying: the step may have run.',
        ),
      )
    })
    addEventListener(
      'message',
      (event: MessageEvent) => {
        if (event.source !== frame.window || event.origin !== origin || !isShowMe(event.data))
          return
        const message = event.data as FromFrame
        if (message.showme !== 'done' || message.id !== id || message.replay !== replay) return
        stop()
        resolve(message.ok ? undefined : message.broken)
      },
      { signal: listening.signal },
    )
    signal.addEventListener(
      'abort',
      () => {
        stop()
        reject(signal.reason)
      },
      { once: true, signal: listening.signal },
    )
    frame.window.postMessage({ showme: 'step', replay, id, step } satisfies ToFrame, origin)
  })
}

const isCurrentFrame = ({ element, window }: BoundFrame) =>
  element.isConnected && previewFrame() === element && element.contentWindow === window

function cancel(active: ActiveReplay, reason?: Error) {
  active.frame?.window.postMessage(
    { showme: 'cancel', replay: active.id } satisfies ToFrame,
    active.origin,
  )
  active.abort.abort(reason)
  if (speech.state.get().key?.startsWith('showme:')) speech.stop()
}

function watchFrame(active: ActiveReplay, frame: BoundFrame) {
  const gone = () => {
    if (!active.abort.signal.aborted) cancel(active, frameGone())
  }
  const listener = new AbortController()
  const observer = new MutationObserver((changes) => {
    if (!isCurrentFrame(frame) || changes.some(({ type }) => type === 'attributes')) gone()
  })
  observer.observe(document.body, { childList: true, subtree: true })
  observer.observe(frame.element, { attributes: true, attributeFilter: ['src', 'srcdoc'] })
  addEventListener(
    'message',
    (event: MessageEvent) => {
      if (event.source !== frame.window || event.origin !== active.origin || !isShowMe(event.data))
        return
      if (event.data.showme === 'gone' && event.data.replay === active.id) gone()
    },
    { signal: listener.signal },
  )
  if (!isCurrentFrame(frame)) gone()
  return () => {
    listener.abort()
    observer.disconnect()
  }
}

async function say(key: string, text: string) {
  speech.load(key, splitSentences(text, true).sentences, false)
  speech.play(0)
  await speech.idle()
}

function unpaused(signal: AbortSignal) {
  if (!replayState.get()?.paused) return Promise.resolve()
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
  const active = {
    id: crypto.randomUUID(),
    abort: new AbortController(),
    origin: new URL(target.url).origin,
  }
  run = active
  const { signal } = active.abort
  replayState.set({ conversation, message, steps, index: 0, paused: false, phase: 'opening' })
  let unwatch: (() => void) | undefined
  try {
    const shown = shownPreview()
    const loaded = shown?.preview.id === target.preview.id && shown.url === target.url
    if (!loaded) showPreview(target.preview, target.url)
    const frame = await frameReady(active, target.url)
    signal.throwIfAborted()
    unwatch = watchFrame(active, frame)
    update({ phase: 'playing' })
    for (const [index, step] of steps.entries()) {
      await unpaused(signal)
      signal.throwIfAborted()
      update({ index })
      const [broken] = await Promise.all([
        sendStep(active, frame, index, step),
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
    if (run !== active) return
    if (!signal.aborted) cancel(active)
    update({ phase: 'failed', reason: errorMessage(error) })
  } finally {
    unwatch?.()
    if (run === active) run = undefined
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
  const active = run
  run = undefined
  if (active) cancel(active)
  resumed = undefined
  replayState.set(undefined)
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
