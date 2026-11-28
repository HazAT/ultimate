import { beforeEach, expect, it, vi } from 'vitest'
import { serverEndedSession } from './session.ts'
import { capture } from '../../../dictation/ui.solid.tsx'
import type { Sink } from '../../../dictation/ui.solid.tsx'
import type { ConversationId } from '@earendil-works/pi-durable'
import {
  composeIn,
  dispatch,
  dock,
  sendTyped,
  setSideChatSource,
  sideChatSink,
  sideModeSink,
} from '../../dock.solid.tsx'
import { flush } from 'solid-js'

const actions = vi.hoisted(() => [] as string[])
const turns = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('@/sdk/solid', async () => {
  const { createSignal } = await import('solid-js')
  return {
    writerNow: () => 'person',
    writingAs: <T,>(_who: unknown, write: () => T) => write(),
    api: {
      action: (ref: { name: string }, args: Record<string, unknown>) => {
        actions.push(ref.name)
        if (ref.name === 'turn') turns.push(args)
        if (ref.name === 'record') return Promise.resolve({ audio: 'rec' })
        return Promise.resolve({})
      },
    },
    composerDraft: () => ({
      text: draftText,
      images: [],
      files: 0,
      attachments: [],
      reserve: () => () => {},
      subscribe: () => () => {},
    }),
    errorMessage: String,
    useConversation: () => () => ({ entries: [], live: {}, busy: false }),
    ROOT: 1,
    useAction: () => ({ data: () => undefined, refetch: async () => undefined }),
    useDocOf: () => () => undefined,
    useUiState: (key: string, initial: unknown) =>
      createSignal<unknown>(key === 'ext.side-chat.cues' ? false : initial),
  }
})

let holdStop: Promise<void> | undefined
let stopping: (() => void) | undefined
let draftText = ''
class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true
  mimeType = 'audio/webm'
  state = 'inactive'
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    const stopped = () => {
      this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['a']) }))
      this.dispatchEvent(new Event('stop'))
    }
    stopping?.()
    if (holdStop) holdStop.then(stopped, stopped)
    else stopped()
  }
}
vi.stubGlobal('speechSynthesis', { cancel() {}, speak() {} })
vi.stubGlobal('isSecureContext', true)
vi.stubGlobal('MediaRecorder', FakeRecorder)
const frames: Array<() => void> = []
vi.stubGlobal('requestAnimationFrame', (tick: () => void) => frames.push(tick))
let now = 0
vi.spyOn(performance, 'now').mockImplementation(() => now)
vi.stubGlobal('cancelAnimationFrame', () => {})
vi.stubGlobal('matchMedia', () => ({ matches: false }))
vi.stubGlobal(
  'AudioContext',
  class {
    state = 'running'
    close = () => Promise.resolve()
    createAnalyser = () => ({
      fftSize: 8,
      getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.5),
    })
    createMediaStreamSource = () => ({ connect() {} })
  },
)
vi.stubGlobal('navigator', {
  userAgent: '',
  mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
})

const press = () => capture.press(sideChatSink)?.started
const cancelRecording = () => capture.take(sideChatSink)?.cancel()
const talking = () => capture.talking(sideChatSink)

beforeEach(async () => {
  await serverEndedSession(composeIn)
  actions.length = 0
  turns.length = 0
})

it('a retake started while a cancel stops the mic keeps the interruption the cancelled take held', async () => {
  await press()
  dispatch({ type: 'press', busy: true })
  const cancelled = cancelRecording()
  const retake = press()
  await Promise.all([cancelled, retake])
  flush()
  expect(dock.state()).toMatchObject({ phase: 'recording', busy: true })
  await cancelRecording()
})

it('a retake on the other mic while a cancel stops the first keeps the new recording', async () => {
  for (const [first, second] of [
    [sideChatSink, sideModeSink()],
    [sideModeSink(), sideChatSink],
  ]) {
    await capture.press(first)?.started
    dispatch({ type: 'press', busy: true })
    const cancelled = capture.take(first)?.cancel()
    const retake = capture.press(second)?.started
    await Promise.all([cancelled, retake])
    flush()
    expect(dock.state()).toMatchObject({ phase: 'recording', busy: true })
    await capture.take(second)?.cancel()
  }
})

it('a spoken panel take released while the main box starts recording leaves side mode and its recording on', async () => {
  dock.setSideMode(7)
  flush()
  await capture.press(sideChatSink)?.started
  now += 2000
  for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  const released = capture.take(sideChatSink)?.release()
  const retake = capture.press(sideModeSink())?.started
  await Promise.all([released, retake])
  flush()
  expect(dock.sideMode()).toBe(7)
  expect(capture.talking(sideModeSink())).toBe(true)
  expect(dock.state().phase).toBe('recording')
  await capture.take(sideModeSink())?.cancel()
  dock.setSideMode(false)
})

it('switching the main box back to Normal ends its recording and sends the spoken audio without the box', async () => {
  draftText = 'normal draft'
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const sink = sideModeSink()
  await capture.press(sink)?.started
  now += 2000
  for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  dock.setSideMode(false)
  flush()
  await vi.waitFor(() => expect(turns).toHaveLength(1))
  expect(turns[0]).toMatchObject({ text: '', audio: 'rec' })
  expect(capture.talking(sink)).toBe(false)
  setSideChatSource(undefined)
  draftText = ''
})

async function releaseHeld(sink: Sink, spoken: boolean) {
  await capture.press(sink)?.started
  now += 2000
  if (spoken) for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  const stop = Promise.withResolvers<void>()
  const inStop = Promise.withResolvers<void>()
  holdStop = stop.promise
  stopping = inStop.resolve
  const released = capture.take(sink)?.release()
  await inStop.promise
  holdStop = undefined
  stopping = undefined
  return async () => {
    stop.resolve()
    await released
  }
}

it('a main-box take still stopping when side mode is left sends its audio alone, never the main box or a newer take’s Enter text', async () => {
  draftText = 'main box text'
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const finish = await releaseHeld(sideModeSink(), true)
  dock.setSideMode(false)
  flush()
  dock.setSideMode(7)
  flush()
  const retake = capture.press(sideModeSink())
  dispatch({ type: 'enter', typed: { text: 'for the newer take', images: [] } })
  await finish()
  expect(turns).toEqual([expect.objectContaining({ text: '', audio: 'rec' })])
  expect(dock.sideMode()).toBe(7)
  await retake?.started
  await retake?.cancel()
  dock.setSideMode(false)
  setSideChatSource(undefined)
  draftText = ''
})

it('Enter that stops a main-box recording sends it with the typed text even when side mode ends before the recorder stops', async () => {
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  await capture.press(sideModeSink())?.started
  now += 2000
  for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  const stop = Promise.withResolvers<void>()
  const inStop = Promise.withResolvers<void>()
  holdStop = stop.promise
  stopping = inStop.resolve
  const sent = sendTyped('typed with it', [], sideModeSink())
  await inStop.promise
  holdStop = undefined
  stopping = undefined
  dock.setSideMode(false)
  flush()
  stop.resolve()
  await sent
  expect(turns).toEqual([expect.objectContaining({ text: 'typed with it', audio: 'rec' })])
  setSideChatSource(undefined)
})

it('Enter during a panel recording keeps its text with that audio when the main mic is pressed before the recorder stops', async () => {
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  await capture.press(sideChatSink)?.started
  now += 2000
  for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  const stop = Promise.withResolvers<void>()
  const inStop = Promise.withResolvers<void>()
  holdStop = stop.promise
  stopping = inStop.resolve
  const sent = sendTyped('with the panel audio')
  await inStop.promise
  holdStop = undefined
  stopping = undefined
  const retake = capture.press(sideModeSink())
  stop.resolve()
  await sent
  expect(turns).toEqual([expect.objectContaining({ text: 'with the panel audio', audio: 'rec' })])
  await retake?.started
  await retake?.cancel()
  dock.setSideMode(false)
  setSideChatSource(undefined)
})

it('a spoken main-box stop keeps its box when the panel mic is pressed before the recorder stops', async () => {
  draftText = 'main box text'
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const finish = await releaseHeld(sideModeSink(), true)
  const retake = capture.press(sideChatSink)
  await finish()
  expect(turns).toEqual([expect.objectContaining({ text: 'main box text', audio: 'rec' })])
  await retake?.started
  await retake?.cancel()
  dock.setSideMode(false)
  setSideChatSource(undefined)
  draftText = ''
})

it('a spoken panel stop overtaken by a cancelled panel retake still leaves side mode', async () => {
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const finish = await releaseHeld(sideChatSink, true)
  const retake = capture.press(sideChatSink)
  const cancelled = retake?.cancel()
  await finish()
  await cancelled
  expect(dock.sideMode()).toBe(false)
  setSideChatSource(undefined)
})

it('Enter in the side chat panel leaves a main-box recording to the main box', async () => {
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const take = capture.press(sideModeSink())
  await take?.started
  await sendTyped('panel text')
  expect(turns).toEqual([expect.objectContaining({ text: 'panel text' })])
  expect(turns[0]).not.toHaveProperty('audio')
  expect(capture.talking(sideModeSink())).toBe(true)
  await take?.cancel()
  dock.setSideMode(false)
  setSideChatSource(undefined)
})

it('a silent panel take finishing after a newer main-box take was cancelled sends nothing', async () => {
  draftText = 'panel text'
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  const finish = await releaseHeld(sideChatSink, false)
  const retake = capture.press(sideModeSink())
  const cancelled = retake?.cancel()
  await finish()
  await cancelled
  expect(actions).toEqual([])
  dock.setSideMode(false)
  setSideChatSource(undefined)
  draftText = ''
})

it('cancelling a retake before its mic starts resumes the reply the first take paused', async () => {
  dock.player.load('reply', [], false)
  await press()
  const resume = vi.spyOn(dock.player, 'resume')
  vi.spyOn(dock.player.state, 'get').mockReturnValue({
    ...dock.player.state.get(),
    key: 'reply',
    paused: true,
  })
  dispatch({ type: 'press', busy: true })
  const cancelled = cancelRecording()
  const retake = press()
  const retakeCancelled = cancelRecording()
  await Promise.all([cancelled, retake, retakeCancelled])
  expect(resume).toHaveBeenCalledOnce()
  expect(talking()).toBe(false)
  vi.restoreAllMocks()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
