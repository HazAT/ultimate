import { createStore } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { FromFrame, ToFrame } from '../../protocol.web.ts'
import type { ShowMeScript } from '../../refs.ts'

const frame = document.body.appendChild(document.createElement('iframe'))
const origin = 'http://127.0.0.1:41234'
const preview = {
  id: 'p',
  url: `${origin}/`,
  conversationId: parseConversationId(7),
  running: true,
}

frame.src = preview.url

vi.mock('../../../instance/ui.solid.tsx', () => ({
  previews: () => [preview],
  previewFrameUrl: (item: typeof preview) => item.url,
  shownPreview: () => ({ preview, url: preview.url }),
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

it('does not substitute another running preview from the same conversation', () => {
  const script: ShowMeScript = { status: 'ready', previewUrl: preview.url }
  expect(
    runningPreviewOf(
      [{ ...preview, url: 'http://127.0.0.1:41235/' }],
      parseConversationId(7),
      script,
    ),
  ).toBeUndefined()
})

it('replays a script read from a reactive document, whose steps a frame must be able to clone', async () => {
  const [script, setScript] = createStore<ShowMeScript>({
    status: 'recording',
    previewUrl: preview.url,
    steps: [{ say: 'Open the Inbox.', do: { label: 'Inbox', action: 'press' } }],
  })
  setScript((draft) => {
    draft.status = 'ready'
  })
  const window = frame.contentWindow!
  const answer = (data: FromFrame) =>
    dispatchEvent(new MessageEvent('message', { data, origin, source: window }))
  window.postMessage = ((message: ToFrame) => {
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
