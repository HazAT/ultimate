import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import { createTestExtensionHost, openers, temp, until } from '../../../test/helpers.ts'
import dictationExtension, { actions } from '../server.ts'

const transcribed = vi.hoisted(() => ({
  calls: [] as string[],
  answer: (_audio: string, _signal: AbortSignal) => Promise.resolve(''),
}))
vi.mock('../../../lib/transcribe.ts', async (actual) => ({
  ...(await actual<typeof import('../../../lib/transcribe.ts')>()),
  transcribe: async (_host: unknown, audio: Blob, signal: AbortSignal) => {
    const heard = await audio.text()
    transcribed.calls.push(heard)
    return transcribed.answer(heard, signal)
  },
}))

const opened = new Set<OpenHost>()
afterEach(async () => {
  for (const host of opened) await host.close()
  opened.clear()
  transcribed.calls.length = 0
})

async function fixture() {
  const home = await temp('ultimate-dictation-')
  const prepared = await prepareHarness({ home, ultimateRoot: home, userHome: home })
  let current: OpenHost
  const lifecycle = openers()
  const host = createTestExtensionHost({
    home,
    userHome: home,
    harness: () => current.harness,
    onOpen: lifecycle.onOpen,
  })
  prepared.registry.install(dictationExtension(host))
  const open = async () => {
    current = await prepared.open(false)
    opened.add(current)
    await lifecycle.open()
    current.harness.resume()
  }
  await open()
  const close = async () => {
    await lifecycle.close()
    await current.close()
    opened.delete(current)
  }
  const action = { host, signal: new AbortController().signal } as ActionContext
  return { home, open, close, action }
}

const take = '0b8a3c3e-4b1d-4f8e-9a7d-3c1f2e5d6a7b'
const wav = (text: string) => Buffer.from(text).toString('base64')

it('transcribes a take and index once: a repeat, also while the first runs, returns the stored text', async () => {
  const { action, home } = await fixture()
  const gate = Promise.withResolvers<void>()
  transcribed.answer = async (heard) => {
    await gate.promise
    return `heard ${heard}`
  }
  const first = actions.segment({ take, index: 0, audio: wav('one') }, action)
  const racing = actions.segment({ take, index: 0, audio: wav('one') }, action)
  gate.resolve()
  expect(await Promise.all([first, racing])).toEqual([{ text: 'heard one' }, { text: 'heard one' }])
  expect(await actions.segment({ take, index: 0, audio: wav('one') }, action)).toEqual({
    text: 'heard one',
  })
  expect(transcribed.calls).toEqual(['one'])
  await until(async () => (await readdir(join(home, 'dictation', take))).length === 0)
})

it('removes a failed segment’s audio with no request waiting for it', async () => {
  const { action, home } = await fixture()
  transcribed.answer = () => Promise.reject(new Error('Superwhisper is not running'))
  const controller = new AbortController()
  const gone = actions
    .segment({ take, index: 3, audio: wav('four') }, { ...action, signal: controller.signal })
    .catch((error: unknown) => error)
  controller.abort()
  await gone
  await until(async () => (await readdir(join(home, 'dictation', take))).length === 0)
  expect(transcribed.calls).toEqual(['four'])
})

it('a segment running when the host restarts finishes once in the new process', async () => {
  const fixtureHost = await fixture()
  const started = Promise.withResolvers<void>()
  transcribed.answer = (_heard, signal) => {
    started.resolve()
    return new Promise<string>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason as Error)),
    )
  }
  const lost = actions
    .segment({ take, index: 1, audio: wav('two') }, fixtureHost.action)
    .catch((error: unknown) => error)
  await started.promise
  await fixtureHost.close()
  expect(await lost).toMatchObject({ message: 'Harness is closed' })
  transcribed.answer = async (heard) => `heard ${heard}`
  const abandoned = join(fixtureHost.home, 'dictation', '9c1e5f0a-2b3d-4e5f-8a9b-0c1d2e3f4a5b')
  await mkdir(abandoned, { recursive: true })
  await writeFile(join(abandoned, '0.wav'), 'left by a crash')
  const longAgo = new Date(Date.now() - 10 * 60_000)
  await utimes(join(abandoned, '0.wav'), longAgo, longAgo)
  await fixtureHost.open()
  expect(await readdir(join(fixtureHost.home, 'dictation'))).toEqual([take])
  expect(await actions.segment({ take, index: 1, audio: wav('two') }, fixtureHost.action)).toEqual({
    text: 'heard two',
  })
  expect(transcribed.calls).toEqual(['two', 'two'])
})

it('a failed segment is forgotten so the same index can try again', async () => {
  const { action } = await fixture()
  transcribed.answer = () => Promise.reject(new Error('Superwhisper is not running'))
  await expect(actions.segment({ take, index: 2, audio: wav('three') }, action)).rejects.toThrow(
    'Superwhisper is not running',
  )
  transcribed.answer = async () => ''
  expect(await actions.segment({ take, index: 2, audio: wav('three') }, action)).toEqual({
    text: '',
  })
})
