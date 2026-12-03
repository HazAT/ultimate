import { createRoot, createStore, flush } from 'solid-js'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { Preview } from '../../../instance/refs.ts'
import type { FromFrame, ToFrame } from '../../protocol.web.ts'
import type { ShowMeScript } from '../../refs.ts'

const frame = document.body.appendChild(document.createElement('iframe'))
const tailnet = 'https://preview.example:41234/'
const preview: Preview = {
  id: 'p',
  url: 'http://127.0.0.1:41234/',
  conversationId: parseConversationId(7),
  running: true,
}

let running = preview

vi.mock('../../../instance/ui.solid.tsx', () => ({
  previews: () => [running],
  previewFrameUrl: (item: Preview) => item.tailnet ?? item.url,
  shownPreview: () => ({ preview: running, url: frame.src }),
  showPreview: () => {},
  previewFrame: () => frame,
  onPreviewsChange: () => () => {},
}))
const [records, setRecords] = createRoot(() => createStore<Record<number, ShowMeScript>>({}))
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useDocOf: () => () => records,
  useStore: () => () => 'agent',
}))
vi.mock('../../../read-aloud/ui.solid.tsx', () => ({
  speech: {
    load() {},
    play() {},
    stop() {},
    idle: () => Promise.resolve(),
    state: { get: () => ({}) },
  },
  splitSentences: (text: string) => ({ sentences: [text] }),
}))

const {
  startReplay,
  currentReplay,
  runningPreviewOf,
  jumpToStep,
  primeReplay,
  walkthroughOfPage,
  walkthroughHref,
  ReplayStrip,
} = await import('../../player.solid.tsx')
const { Walkthrough } = await import('../../walkthrough.solid.tsx')

afterEach(() => vi.useRealTimers())

it('refuses another preview on the same branch even if it reuses the recorded tailnet address', () => {
  const recorded = { status: 'ready' as const, previewUrl: preview.url }
  const replacement = { ...preview, id: 'replacement', url: 'http://127.0.0.1:41235/', tailnet }
  expect(runningPreviewOf([replacement], preview.conversationId, recorded)).toBeUndefined()
})

it('replays a reactive script on the tailnet even if the preview was published after recording', async () => {
  const [script, setScript] = createStore<ShowMeScript>({
    status: 'recording',
    previewUrl: preview.url,
    steps: [{ say: 'Open the Inbox.', do: { label: 'Inbox', action: 'press' } }],
  })
  setScript((draft) => {
    draft.status = 'ready'
  })
  running = { ...preview, tailnet }
  frame.src = `${tailnet}?shell=`
  const origin = new URL(tailnet).origin
  const window = frame.contentWindow!
  const answer = (data: FromFrame) =>
    dispatchEvent(new MessageEvent('message', { data, origin, source: window }))
  window.postMessage = ((message: ToFrame, target: string) => {
    expect(target).toBe(origin)
    const cloned = structuredClone(message)
    if (cloned.showme === 'hello') answer({ showme: 'ready', replay: cloned.replay })
    else if (cloned.showme === 'step') {
      answer({
        showme: 'done',
        id: cloned.id,
        replay: 'stale-replay',
        ok: false,
        broken: 'Old reply',
      })
      answer({ showme: 'done', id: cloned.id, replay: cloned.replay, ok: true })
    }
  }) as Window['postMessage']
  vi.useFakeTimers()
  const replay = startReplay(parseConversationId(7), 3, script)
  await vi.runAllTimersAsync()
  await replay
  expect(currentReplay()).toMatchObject({ phase: 'done', index: 0 })
})

it('back runs the previous step again and forward runs the next one, without undoing either', async () => {
  running = preview
  frame.src = `${preview.url}?shell=`
  const origin = new URL(preview.url).origin
  const window = frame.contentWindow!
  const ran: string[] = []
  const acting = new Map<number, () => void>()
  window.postMessage = ((message: ToFrame) => {
    const reply = (data: FromFrame) =>
      dispatchEvent(new MessageEvent('message', { data, origin, source: window }))
    if (message.showme === 'hello') reply({ showme: 'ready', replay: message.replay })
    else if (message.showme === 'step') {
      ran.push(message.step.say)
      const { id, replay } = message
      acting.set(id, () => reply({ showme: 'done', replay, id, ok: true }))
    }
  }) as Window['postMessage']
  const steps = ['One.', 'Two.', 'Three.'].map((say) => ({ say }))
  vi.useFakeTimers()
  const replay = startReplay(parseConversationId(7), 4, {
    status: 'ready',
    previewUrl: preview.url,
    steps,
  })
  const acted = async (index: number) => {
    await vi.advanceTimersByTimeAsync(1000)
    expect(currentReplay()?.index).toBe(index)
    for (const [id, done] of acting) {
      acting.delete(id)
      done()
    }
  }
  await acted(0)
  jumpToStep(1)
  await acted(1)
  jumpToStep(0)
  await acted(0)
  await vi.advanceTimersByTimeAsync(5000)
  await acted(1)
  await vi.advanceTimersByTimeAsync(5000)
  await acted(2)
  await vi.runAllTimersAsync()
  await replay
  expect(ran).toEqual(['One.', 'Two.', 'One.', 'Two.', 'Three.'])
  expect(currentReplay()).toMatchObject({ phase: 'done' })
})

it('the walkthrough page has no Close, and Stop then Play runs it again from step 1', async () => {
  running = preview
  frame.src = `${preview.url}?shell=`
  const origin = new URL(preview.url).origin
  const window = frame.contentWindow!
  const ran: string[] = []
  const cancelled: string[] = []
  window.postMessage = ((message: ToFrame) => {
    const reply = (data: FromFrame) =>
      dispatchEvent(new MessageEvent('message', { data, origin, source: window }))
    if (message.showme === 'hello') reply({ showme: 'ready', replay: message.replay })
    else if (message.showme === 'cancel') cancelled.push(message.replay)
    else if (message.showme === 'step') {
      ran.push(message.step.say)
      reply({ showme: 'done', replay: message.replay, id: message.id, ok: true })
    }
  }) as Window['postMessage']
  const script: ShowMeScript = {
    status: 'ready',
    previewUrl: preview.url,
    steps: ['One.', 'Two.'].map((say) => ({ say })),
  }
  const page = renderSolid(() => <ReplayStrip />)
  const labels = () =>
    [...page.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
  const press = (label: string) =>
    page.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click()
  vi.useFakeTimers()
  expect(primeReplay(parseConversationId(7), 6, script)).toBe(true)
  flush()
  expect(labels()).toEqual(['Play the walkthrough from step 1'])
  press('Play the walkthrough from step 1')
  await vi.advanceTimersByTimeAsync(1000)
  flush()
  expect(ran).toEqual(['One.'])
  expect(labels()).not.toContainEqual(expect.stringMatching(/close/i))
  press('Stop the walkthrough')
  await vi.runAllTimersAsync()
  flush()
  expect(cancelled).toHaveLength(1)
  expect(currentReplay()).toMatchObject({ phase: 'stopped', index: 0 })
  expect(labels()).toEqual(['Play the walkthrough from step 1'])
  press('Play the walkthrough from step 1')
  await vi.runAllTimersAsync()
  flush()
  expect(ran).toEqual(['One.', 'One.', 'Two.'])
  expect(currentReplay()).toMatchObject({ phase: 'done' })
  expect(labels()).toEqual(['Play the walkthrough from step 1'])
})

it('reads the walkthrough named in the page address', () => {
  expect(walkthroughOfPage('?showme=92:4')).toEqual({ conversation: 92, message: 4 })
  expect(walkthroughOfPage('?showme=92')).toBeUndefined()
  expect(new URL(walkthroughHref(parseConversationId(92), 4)).searchParams.get('showme')).toBe(
    '92:4',
  )
})

it('a walkthrough tab plays once from the card, never from a guessed link or a reload, and follows the recording status', () => {
  running = preview
  const startsBefore = { count: 0 }
  frame.contentWindow!.postMessage = ((message: ToFrame) => {
    if (message.showme === 'hello') startsBefore.count++
  }) as Window['postMessage']
  const page = renderSolid(() => <ReplayStrip />)
  const labels = () =>
    [...page.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
  const line = () => page.querySelector('[data-showme-line]')?.textContent
  const mount = (search: string) => {
    history.replaceState(null, '', search)
    return renderSolid(() => <Walkthrough />)
  }
  const record = (next: ShowMeScript) =>
    setRecords((draft) => {
      draft[8] = next
    })
  const change = (edit: (script: ShowMeScript) => void) =>
    setRecords((draft) => {
      edit(draft[8])
    })
  record({ status: 'ready', previewUrl: preview.url, steps: [{ say: 'One.' }] })
  mount('/?showme=7:8&play=guessed')
  flush()
  expect(location.search).toBe('?showme=7%3A8')
  expect(currentReplay()).toMatchObject({ phase: 'ready' })
  record({ status: 'recording', previewUrl: preview.url })
  mount(new URL(walkthroughHref(parseConversationId(7), 8)).search)
  flush()
  expect(location.search).toBe('?showme=7%3A8')
  expect(line()).toBe('ShowMe is still recording this walkthrough…')
  expect(labels()).toEqual([])
  change((script) => {
    script.status = 'ready'
    script.steps = [{ say: 'One.' }]
  })
  flush()
  expect(currentReplay()).toMatchObject({ phase: 'opening' })
  change((script) => {
    script.status = 'repairing'
    script.broken = { step: 0, reason: 'Gone' }
  })
  flush()
  expect(currentReplay()).toMatchObject({ phase: 'waiting' })
  expect(labels()).toEqual([])
  change((script) => {
    script.status = 'ready'
  })
  mount('/?showme=7:8')
  flush()
  expect(currentReplay()).toMatchObject({ phase: 'ready' })
  expect(line()).toBe('Press ▶ to start the walkthrough.')
  expect(labels()).toEqual(['Play the walkthrough from step 1'])
  const stuck: ShowMeScript = {
    status: 'stuck',
    previewUrl: preview.url,
    stuck: 'No timeline here.',
  }
  expect(primeReplay(parseConversationId(7), 8, stuck)).toBe(false)
  flush()
  expect(line()).toBe("ShowMe couldn't use it: No timeline here.")
  expect(labels()).toEqual([])
})
