import { createStore } from 'solid-js'
import { expect, it, vi } from 'vitest'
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

const { startReplay, currentReplay, runningPreviewOf } = await import('../../player.solid.tsx')

it('refuses another preview on the same branch even if it reuses the recorded tailnet address', () => {
  const recorded = { status: 'ready' as const, previewUrl: preview.url, previewTailnet: tailnet }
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
  frame.src = tailnet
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
  await startReplay(parseConversationId(7), 3, script)
  expect(currentReplay()).toMatchObject({ phase: 'done', index: 0 })
})
