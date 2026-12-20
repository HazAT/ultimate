import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  spoken: [] as { text: string; voice: unknown }[],
  said: [] as string[],
  chosen: null as unknown,
  system: undefined as unknown,
  notices: [] as unknown[],
}))
vi.mock('@/sdk/solid', async () => {
  const { createSignal } = await import('solid-js')
  return {
    api: {
      action: (ref: { name: string }, args: { text?: string; voice?: unknown }) => {
        if (ref.name === 'voices')
          return Promise.resolve([
            {
              id: 'openai',
              label: 'OpenAI',
              voices: [{ id: 'cedar', label: 'cedar' }],
              ready: true,
            },
          ])
        if (ref.name === 'speak' && args.text)
          harness.spoken.push({ text: args.text, voice: args.voice })
        return new Promise(() => undefined)
      },
    },
    errorMessage: String,
    ROOT: 1,
    useAction: () => ({
      data: () => [
        { id: 'openai', label: 'OpenAI', voices: [{ id: 'cedar', label: 'cedar' }], ready: true },
      ],
      refetch: async () => undefined,
    }),
    useEvent: () => undefined,
    useSystem: () => () => harness.system,
    notify: (notice: unknown) => harness.notices.push(notice),
    useUiState: (key: string, initial: unknown) =>
      createSignal<unknown>(key === 'ext.speech.voice' ? harness.chosen : initial),
  }
})

class FakeSynth extends EventTarget {
  voices: unknown[] = []
  getVoices = () => this.voices
  cancel() {}
  speak(utterance: { text: string }) {
    harness.said.push(utterance.text)
  }
}

beforeEach(() => {
  vi.resetModules()
  harness.spoken.length = 0
  harness.said.length = 0
  harness.notices.length = 0
  harness.system = undefined
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      text: string
      constructor(text: string) {
        this.text = text
      }
      addEventListener() {}
    },
  )
})

const speakWith = async (synth: FakeSynth, chosen: unknown) => {
  harness.chosen = chosen
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal(
    'Audio',
    class {
      addEventListener() {}
    },
  )
  const { speech } = await import('../../voice.solid.tsx')
  const { splitSentences } = await import('../../speech.web.ts')
  flush()
  const say = () => {
    speech.load('reply', [], true)
    speech.push('reply', splitSentences('Hello there.', true).sentences[0])
  }
  return { speech, say }
}

it('speaks with the first ready provider when nothing is chosen and the browser has no system voices', async () => {
  const { say } = await speakWith(new FakeSynth(), null)
  say()
  await vi.waitFor(() =>
    expect(harness.spoken).toEqual([
      { text: 'Hello there.', voice: { provider: 'openai', id: 'cedar' } },
    ]),
  )
  expect(harness.said).toEqual([])
})

it('keeps the chosen system voice, including voices that load late, and never asks a provider', async () => {
  const synth = new FakeSynth()
  const { speech, say } = await speakWith(synth, { provider: 'system', id: 'default' })
  synth.voices = [{ name: 'Late voice' }]
  synth.dispatchEvent(new Event('voiceschanged'))
  flush()
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
})

it('a chosen provider that is gone falls back to the system voice in the browser, never another provider', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech, say } = await speakWith(synth, { provider: 'caramel', id: 'female' })
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
})

it('keeps the rewrite local when the chosen provider is gone, never sending text to the summary model', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech } = await speakWith(synth, { provider: 'demo', id: 'low' })
  expect(speech.local()).toBe(true)
})

it('rewrites with the summary model for the system voice, as before speech providers', async () => {
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech } = await speakWith(synth, { provider: 'system', id: 'default' })
  expect(speech.local()).toBe(false)
})

it('rewrites remotely for a known remote provider', async () => {
  const { speech } = await speakWith(new FakeSynth(), { provider: 'openai', id: 'cedar' })
  expect(speech.local()).toBe(false)
})

it('lists no providers and raises no error while speech is off', async () => {
  harness.system = { extensions: [{ name: 'speech', enabled: false }] }
  const synth = new FakeSynth()
  synth.voices = [{ name: 'Voice' }]
  const { speech, say } = await speakWith(synth, { provider: 'openai', id: 'cedar' })
  expect(speech.serverVoice()).toBeUndefined()
  say()
  expect(harness.said).toEqual(['Hello there.'])
  expect(harness.spoken).toEqual([])
  expect(harness.notices).toEqual([])
})
