import { beforeEach, expect, it, vi } from 'vitest'
import { serverEndedSession } from './session.ts'
import { capture } from '../../../dictation/ui.solid.tsx'
import type { ConversationId } from '@earendil-works/pi-durable'
import {
  composeIn,
  dispatch,
  dock,
  setSideChatSource,
  sideChatSink,
  sideModeSink,
} from '../../dock.solid.tsx'
import { flush } from 'solid-js'

const actions = vi.hoisted(() => [] as string[])
vi.mock('@/sdk/solid', async () => {
  const { createSignal } = await import('solid-js')
  return {
    writerNow: () => 'person',
    writingAs: <T,>(_who: unknown, write: () => T) => write(),
    api: {
      action: (ref: { name: string }) => {
        actions.push(ref.name)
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
    const stopped = () => this.dispatchEvent(new Event('stop'))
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
    [sideChatSink, sideModeSink],
    [sideModeSink, sideChatSink],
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
  const retake = capture.press(sideModeSink)?.started
  await Promise.all([released, retake])
  flush()
  expect(dock.sideMode()).toBe(7)
  expect(capture.talking(sideModeSink)).toBe(true)
  expect(dock.state().phase).toBe('recording')
  await capture.take(sideModeSink)?.cancel()
  dock.setSideMode(false)
})

it('switching the main box back to Normal ends its side chat recording', async () => {
  dock.setSideMode(7)
  flush()
  await capture.press(sideModeSink)?.started
  expect(capture.talking(sideModeSink)).toBe(true)
  dock.setSideMode(false)
  flush()
  await vi.waitFor(() => expect(dock.state().phase).not.toBe('recording'))
  expect(capture.talking(sideModeSink)).toBe(false)
})

it('a main-box take released before a switch to Normal sends nothing once the recorder stops', async () => {
  dock.setSideMode(7)
  flush()
  await capture.press(sideModeSink)?.started
  now += 2000
  for (let frame = 0; frame < 8; frame++) for (const tick of frames.splice(0)) tick()
  const stop = Promise.withResolvers<void>()
  holdStop = stop.promise
  const released = capture.take(sideModeSink)?.release()
  dock.setSideMode(false)
  flush()
  holdStop = undefined
  stop.resolve()
  await released
  expect(actions).toEqual([])
  expect(dock.state().phase).not.toBe('recording')
})

it('a silent panel take finishing after a newer main-box take was cancelled sends nothing', async () => {
  draftText = 'panel text'
  setSideChatSource(7 as ConversationId)
  dock.setSideMode(7)
  flush()
  await capture.press(sideChatSink)?.started
  now += 2000
  const stop = Promise.withResolvers<void>()
  holdStop = stop.promise
  const released = capture.take(sideChatSink)?.release()
  const retake = capture.press(sideModeSink)
  const cancelled = retake?.cancel()
  holdStop = undefined
  stop.resolve()
  await Promise.all([retake?.started, cancelled])
  await released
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
