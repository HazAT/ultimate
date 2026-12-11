import type { ConversationId } from '@earendil-works/pi-durable'
import { MousePointer2, Pause, Play, SkipBack, SkipForward, Square } from '@lucide/solid'
import { Show, snapshot } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, errorMessage, ROOT, useExternal } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'
import { deadline, every, pace } from '../../lib/timers.shared.ts'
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
import { RepairAction, VerifiedAction } from './refs.ts'
import type { ShowMeScript, ShowMeStep } from './refs.ts'

const READY_MS = 30_000
const ACK_MS = 60_000
const READ_MS = 1200
const READ_MS_PER_CHAR = 50
const RESUME_MS = 400
const STAGE_MS = 600
const RECORDED_WIDTH = 1440

export type Replay = {
  conversation: ConversationId
  message: number
  steps: readonly ShowMeStep[]
  index: number
  paused: boolean
  phase: 'waiting' | 'ready' | 'opening' | 'playing' | 'stopped' | 'done' | 'broken' | 'failed'
  script: ShowMeScript
  loading: boolean
  clearing?: string
  reason?: string
}

const replayState = cell<Replay | undefined>(undefined)
type BoundFrame = { element: HTMLIFrameElement; window: Window }
type ActiveReplay = {
  id: string
  abort: AbortController
  origin: string
  frame?: BoundFrame
}
let run: ActiveReplay | undefined
let resumed: (() => void) | undefined
let jump: ((index: number) => void) | undefined
let unfit: (() => void) | undefined

function fitToRecording(frame: HTMLIFrameElement) {
  const stage = frame.parentElement
  if (!stage) return () => {}
  const fit = () => {
    const scale = Math.min(1, stage.clientWidth / RECORDED_WIDTH)
    const style = frame.style
    style.width = scale < 1 ? `${RECORDED_WIDTH}px` : ''
    style.height = scale < 1 ? `${stage.clientHeight / scale}px` : ''
    style.transform = scale < 1 ? `scale(${scale})` : ''
    style.transformOrigin = 'top left'
    stage.style.overflow = scale < 1 ? 'hidden' : ''
  }
  const observer = new ResizeObserver(fit)
  observer.observe(stage)
  fit()
  return () => {
    observer.disconnect()
    stage.style.removeProperty('overflow')
    frame.style.removeProperty('width')
    frame.style.removeProperty('height')
    frame.style.removeProperty('transform')
    frame.style.removeProperty('transform-origin')
  }
}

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
      if (active.frame?.element !== frame) {
        unfit?.()
        unfit = fitToRecording(frame)
      }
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
        if (message.replay !== replay || !('id' in message) || message.id !== id) return
        if (message.showme === 'clearing') {
          update({ clearing: message.label })
          return
        }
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
  observer.observe(frame.element, {
    attributes: true,
    attributeFilter: ['src', 'srcdoc'],
  })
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

const readingMs = (text: string) => READ_MS + text.length * READ_MS_PER_CHAR

async function narrate(key: string, text: string, skip: AbortSignal) {
  const { promise: read, resolve } = Promise.withResolvers<void>()
  const stop = deadline(readingMs(text), resolve)
  const skipped = new Promise<void>((done) =>
    skip.addEventListener('abort', () => done(), { once: true }),
  )
  await Promise.race([Promise.all([say(key, text), read]), skipped])
  stop()
  if (skip.aborted && speech.state.get().key === key) speech.stop()
}

async function unpaused(signal: AbortSignal, skip: AbortSignal) {
  if (!replayState.get()?.paused) return
  await new Promise<void>((resolve) => {
    resumed = resolve
    signal.addEventListener('abort', () => resolve(), { once: true })
    skip.addEventListener('abort', () => resolve(), { once: true })
  })
  if (!skip.aborted) await pace(RESUME_MS, signal)
}

export async function startReplay(
  conversation: ConversationId,
  message: number,
  script: ShowMeScript,
  verify?: string,
) {
  closeReplay()
  const target = runningPreviewOf(previews(), conversation, script)
  const steps = snapshot((verify ? script.candidate : script.steps) ?? [])
  const verified = (outcome: { ok: true } | { ok: false; step: number; reason: string }) =>
    verify &&
    api.action(
      VerifiedAction,
      { conversation, message, verify, ...outcome },
      { conversationId: ROOT },
    )
  if (!target || !steps.length) {
    await verified({
      ok: false,
      step: 0,
      reason: target ? 'The route has no steps.' : 'The preview is not running.',
    })
    return
  }
  const active = {
    id: crypto.randomUUID(),
    abort: new AbortController(),
    origin: new URL(target.url).origin,
  }
  run = active
  const { signal } = active.abort
  const shown = shownPreview()
  const loaded = shown?.preview.id === target.preview.id && shown.url === target.url
  replayState.set({
    conversation,
    message,
    steps,
    index: 0,
    paused: false,
    phase: 'opening',
    script,
    loading: !loaded,
  })
  let unwatch: (() => void) | undefined
  try {
    if (!loaded) showPreview(target.preview, target.url)
    const frame = await frameReady(active, target.url)
    signal.throwIfAborted()
    unwatch = watchFrame(active, frame)
    update({ phase: 'playing' })
    await pace(STAGE_MS, signal)
    let next = 0
    let requested = false
    let sent = 0
    let skip = new AbortController()
    jump = (to) => {
      next = Math.max(0, Math.min(steps.length - 1, to))
      requested = true
      skip.abort()
    }
    while (next < steps.length) {
      if (!requested) await unpaused(signal, skip.signal)
      signal.throwIfAborted()
      const index = next
      next = index + 1
      requested = false
      skip = new AbortController()
      update({ index, clearing: undefined })
      const step = steps[index]
      const [broken] = await Promise.all([
        sendStep(active, frame, sent++, step),
        verify
          ? undefined
          : narrate(`showme:${conversation}/${message}:${index}`, step.say, skip.signal),
      ])
      signal.throwIfAborted()
      if (broken) {
        speech.stop()
        update({ phase: 'broken', reason: broken })
        if (verify) await verified({ ok: false, step: index, reason: broken })
        else
          await api.action(
            RepairAction,
            { conversation, message, step: index, reason: broken },
            { conversationId: ROOT },
          )
        return
      }
    }
    update({ phase: 'done' })
    await verified({ ok: true })
  } catch (error) {
    if (run !== active) return
    if (!signal.aborted) cancel(active)
    update({ phase: 'failed', reason: errorMessage(error) })
    await verified({ ok: false, step: replayState.get()?.index ?? 0, reason: errorMessage(error) })
  } finally {
    unwatch?.()
    if (run === active) {
      run = undefined
      jump = undefined
      if (!signal.aborted) cancel(active)
    }
  }
}

export function jumpToStep(index: number) {
  if (!jump) return
  resumed = undefined
  update({ paused: false })
  jump(index)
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

function halt() {
  const active = run
  run = undefined
  jump = undefined
  resumed = undefined
  if (active) cancel(active)
}

export function stopReplay() {
  halt()
  update({ phase: 'stopped', index: 0, paused: false, clearing: undefined, reason: undefined })
}

const waiting: Partial<Record<ShowMeScript['status'], string>> = {
  recording: 'ShowMe is still preparing this walkthrough…',
  repairing: 'Repairing… ShowMe is finding a route that works, then checks it.',
  reported: 'ShowMe told the branch what did not work; it gets fixed before you see a walkthrough.',
}

export function primeReplay(conversation: ConversationId, message: number, script: ShowMeScript) {
  const target = runningPreviewOf(previews(), conversation, script)
  const steps = snapshot(script.steps ?? [])
  const unready = waiting[script.status]
  const reason = unready
    ? unready
    : !target
      ? 'The preview is not running. Start it again, then press Show me on the card.'
      : !steps.length
        ? 'This walkthrough has no steps.'
        : undefined
  if (target && !unready) showPreview(target.preview, target.url)
  replayState.set({
    conversation,
    message,
    steps,
    index: 0,
    paused: false,
    phase: reason ? (unready ? 'waiting' : 'failed') : 'ready',
    script,
    loading: false,
    reason,
  })
  return !reason
}

const LAUNCH_KEY = 'ultimate.showme.launch'

export function walkthroughHref(conversation: ConversationId, message: number) {
  const grant = crypto.randomUUID()
  localStorage.setItem(
    LAUNCH_KEY,
    JSON.stringify({ grant, walkthrough: `${conversation}:${message}` }),
  )
  const url = new URL(location.origin)
  url.searchParams.set('showme', `${conversation}:${message}`)
  url.searchParams.set('play', grant)
  return url.href
}

export function takeLaunch() {
  const url = new URL(location.href)
  const grant = url.searchParams.get('play')
  if (grant === null) return false
  url.searchParams.delete('play')
  history.replaceState(history.state, '', url)
  const stored = localStorage.getItem(LAUNCH_KEY)
  const launch = stored ? (JSON.parse(stored) as { grant: string; walkthrough: string }) : undefined
  const granted =
    !!grant && launch?.grant === grant && launch.walkthrough === url.searchParams.get('showme')
  if (granted) localStorage.removeItem(LAUNCH_KEY)
  return granted
}

export function walkthroughOfPage(search = location.search) {
  const query = new URLSearchParams(search)
  const match = /^(\d+):(\d+)$/.exec(query.get('showme') ?? '')
  const verify = query.get('verify') ?? undefined
  return match
    ? { conversation: Number(match[1]), message: Number(match[2]), ...(verify ? { verify } : {}) }
    : undefined
}

export function replayFromStart() {
  const now = replayState.get()
  if (now && now.script.status === 'ready')
    void startReplay(now.conversation, now.message, now.script)
}

function closeReplay() {
  halt()
  unfit?.()
  unfit = undefined
  resumed = undefined
  replayState.set(undefined)
}

const iconButton =
  'h-auto rounded p-1 font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-3.5'

export function ReplayStrip() {
  const now = useExternal(currentReplay, onReplayChange)
  return (
    <Show when={now()}>
      {(at) => {
        const count = () => at().steps.length
        const trouble = () => at().phase === 'broken' || at().phase === 'failed'
        const live = () => at().phase === 'playing' || at().phase === 'opening'
        const playing = () => at().phase === 'playing'
        const shown = () => (at().phase === 'done' ? count() : at().index + 1)
        const again = () =>
          at().phase === 'ready' || at().phase === 'stopped' || at().phase === 'done'
        const line = () => {
          const state = at()
          if (state.phase === 'ready') return 'Press ▶ to start the walkthrough.'
          if (state.phase === 'waiting') return state.reason
          if (state.phase === 'opening') return 'Opening the preview…'
          if (state.phase === 'done') return 'That was the whole walkthrough.'
          if (state.phase === 'stopped') return 'Stopped. Play starts again from step 1.'
          if (state.phase === 'failed') return state.reason
          if (state.phase === 'broken')
            return `Step ${state.index + 1} broke: ${state.reason} · repairing`
          if (state.clearing) return `Closing a popup in the way: ${state.clearing}`
          return state.steps[state.index]?.say
        }
        const back = () => Math.max(0, at().index - 1)
        return (
          <>
            <Show when={walkthroughOfPage()}>
              <div aria-hidden="true" class="fixed inset-0 z-[39] bg-background" />
            </Show>
            <div
              aria-hidden="true"
              class={cn(
                'pointer-events-none fixed inset-x-0 top-9 bottom-0 z-[45] ring-2 ring-brand/70 ring-inset transition-colors duration-500',
                at().phase === 'opening' && at().loading ? 'bg-background' : 'bg-transparent',
                trouble() && 'ring-warning/70',
              )}
              data-showme-stage
            />
            <div
              class="fixed inset-x-0 top-0 z-50 flex h-9 items-center gap-2.5 border-b border-brand/40 bg-sidebar pr-1.5 pl-3 font-mono text-[0.6875rem] text-muted-foreground"
              data-showme-strip
            >
              <MousePointer2
                class={cn('size-3.5 shrink-0', trouble() ? 'text-warning' : 'text-brand')}
              />
              <span class="hidden shrink-0 text-foreground/80 sm:inline">ShowMe</span>
              <span class="shrink-0 tabular-nums">
                {shown()}/{count()}
              </span>
              <span
                aria-live="polite"
                class={cn(
                  'line-clamp-2 min-w-0 flex-1 font-sans text-[0.7813rem] leading-[0.9375rem] text-foreground',
                  trouble() && 'text-warning',
                )}
                data-showme-line
                title={line()}
              >
                {line()}
              </span>
              <span class="flex shrink-0 items-center gap-0.5">
                <Show when={live()}>
                  <Button
                    aria-label="Replay the previous step"
                    class={iconButton}
                    disabled={!playing()}
                    onClick={() => jumpToStep(back())}
                    size={null}
                    title={`Back: run step ${back() + 1} again (nothing is undone)`}
                    variant={null}
                  >
                    <SkipBack />
                  </Button>
                  <Button
                    aria-label={at().paused ? 'Resume the walkthrough' : 'Pause the walkthrough'}
                    class={iconButton}
                    disabled={!playing()}
                    onClick={() => (at().paused ? resumeReplay() : pauseReplay())}
                    size={null}
                    title={at().paused ? 'Resume' : 'Pause'}
                    variant={null}
                  >
                    <Show when={at().paused} fallback={<Pause />}>
                      <Play />
                    </Show>
                  </Button>
                  <Button
                    aria-label="Skip to the next step"
                    class={iconButton}
                    disabled={!playing() || at().index + 1 >= count()}
                    onClick={() => jumpToStep(at().index + 1)}
                    size={null}
                    title={`Forward: go on to step ${Math.min(count(), at().index + 2)}`}
                    variant={null}
                  >
                    <SkipForward />
                  </Button>
                </Show>
                <Show when={again()}>
                  <Button
                    aria-label="Play the walkthrough from step 1"
                    class={iconButton}
                    onClick={() => replayFromStart()}
                    size={null}
                    title="Play from step 1"
                    variant={null}
                  >
                    <Play />
                  </Button>
                </Show>
                <Show when={live()}>
                  <Button
                    aria-label="Stop the walkthrough"
                    class={iconButton}
                    onClick={() => stopReplay()}
                    size={null}
                    title="Stop: back to step 1"
                    variant={null}
                  >
                    <Square />
                  </Button>
                </Show>
              </span>
              <i
                aria-hidden="true"
                class={cn(
                  'absolute bottom-[-1px] left-0 h-px transition-[width] duration-500 ease-out',
                  trouble() ? 'bg-warning' : 'bg-brand',
                )}
                style={{ width: `${(at().phase === 'opening' ? 0 : shown() / count()) * 100}%` }}
              />
            </div>
          </>
        )
      }}
    </Show>
  )
}
