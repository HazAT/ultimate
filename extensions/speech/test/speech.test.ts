import { expect, it, vi } from 'vitest'
import { speechService } from '../server.ts'
import type { SpeechProvider } from '../api.ts'
import type { JsonObject } from '@earendil-works/pi-durable'
import { createTestExtensionHost } from '../../../test/helpers.ts'

function host(ui: JsonObject = {}) {
  const resources = new Map<string, unknown>()
  return Object.assign(
    createTestExtensionHost({
      resource: (key: string, create: () => unknown) => {
        if (!resources.has(key)) resources.set(key, create())
        return resources.get(key)
      },
      uiState: async () => ui,
    }),
    { ui },
  )
}

function provider(id: string, ready: true | string = true) {
  const synthesize = vi.fn<SpeechProvider['synthesize']>(async (text) => ({
    mime: 'audio/wav',
    data: Buffer.from(text),
  }))
  const value: SpeechProvider = {
    id,
    label: id,
    voices: [{ id: 'a', label: 'A' }],
    ready: async () => ready,
    synthesize,
  }
  return { value, synthesize }
}

it('speaks in the chosen voice from UI state with no page, or an explicit one, and never another provider', async () => {
  const shared = host({ 'ext.speech.voice': { provider: 'local', id: 'a' } })
  const speech = speechService(shared)
  const local = provider('local')
  const openai = provider('openai', 'needs OPENAI_API_KEY in ⌘K → Secrets')
  speech.register(local.value)
  const unregister = speech.register(openai.value)

  expect(await speech.speak('Hello.')).toEqual({
    mime: 'audio/wav',
    data: Buffer.from('Hello.'),
    voice: { provider: 'local', id: 'a' },
  })
  await expect(speech.speak('Hi.', { provider: 'openai', id: 'a' })).rejects.toThrow(
    'openai voice: needs OPENAI_API_KEY',
  )
  shared.ui['ext.speech.voice'] = { provider: 'system', id: 'default' }
  await expect(speech.speak('Hi.')).rejects.toThrow('plays only in a browser')
  unregister()
  await expect(speech.speak('Hi.', { provider: 'openai', id: 'a' })).rejects.toThrow(
    'openai is not installed or is off',
  )
  expect(openai.synthesize).not.toHaveBeenCalled()
  expect(local.synthesize).toHaveBeenCalledTimes(1)
})

it('keeps one registry across a speech reload and refuses a second provider with the same id', () => {
  const shared = host()
  const first = speechService(shared)
  const remove = first.register(provider('local').value)
  const reloaded = speechService(shared)
  expect(reloaded.providers().map((each) => each.id)).toEqual(['local'])
  expect(() => reloaded.register(provider('local').value)).toThrow('already registered')
  remove()
  expect(reloaded.providers()).toEqual([])
})

it('reads the voice read aloud stored before speech existed', async () => {
  const speech = speechService(
    host({ 'ext.read-aloud.voice': 'gemini', 'ext.read-aloud.gemini-voice': 'Kore' }),
  )
  expect(await speech.chosen()).toEqual({ provider: 'gemini', id: 'Kore' })
  const defaulted = speechService(host({ 'ext.read-aloud.openai-voice': 'marin' }))
  expect(await defaulted.chosen()).toEqual({ provider: 'openai', id: 'marin' })
  expect(await speechService(host()).chosen()).toBeUndefined()
})
