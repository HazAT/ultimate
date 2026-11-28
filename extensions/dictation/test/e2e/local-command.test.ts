import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { actions } from '../../server.ts'
import type { ActionContext } from '../../../../server/actions.ts'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { transcribeLocally } from '../../../../lib/transcribe.ts'

const cleanup: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const root of cleanup.splice(0)) await removeTemp(root)
})

async function fake(name: string, body: string) {
  const folder = await temp()
  cleanup.push(folder)
  const path = join(folder, name)
  await writeFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return path
}

const leftovers = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith('ultimate-dictation-'))

const audio = new Blob([Buffer.from('fake audio')], { type: 'audio/webm;codecs=opus' })
const signal = new AbortController().signal

it('runs dictation.command with the recording path and returns its trimmed stdout', async () => {
  const userHome = await temp()
  cleanup.push(userHome)
  const echo = await fake(
    'my transcriber',
    'printf "  heard %s from %s\\n" "$(cat "$1")" "${1##*.}"',
  )
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ dictation: { command: `'${echo}'` } }),
  )
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const ctx = { host: { userHome }, signal } as unknown as ActionContext
  const before = await leftovers()
  expect(await actions.status(null, ctx)).toEqual({ available: true })
  expect(
    await actions.transcribe(
      { audio: Buffer.from('fake audio').toString('base64'), mimeType: 'audio/webm' },
      ctx,
    ),
  ).toEqual({ text: 'heard fake audio from webm' })
  expect(fetch).not.toHaveBeenCalled()
  expect(await leftovers()).toEqual(before)
})

it('fails loudly on a non-zero exit, empty output and a timeout, cleaning up each time', async () => {
  const before = await leftovers()
  const failing = await fake('fails', 'echo "model not found" >&2; exit 3')
  await expect(transcribeLocally(failing, audio, signal)).rejects.toThrow(
    'Local transcription failed (exit 3): model not found',
  )
  const silent = await fake('silent', 'exit 0')
  await expect(transcribeLocally(silent, audio, signal)).rejects.toThrow(
    `Local transcription printed nothing: ${silent}`,
  )
  const hanging = await fake('hangs', 'sleep 5')
  await expect(transcribeLocally(hanging, audio, signal, 200)).rejects.toThrow(
    `Local transcription timed out after 0.2 s: ${hanging}`,
  )
  expect(await leftovers()).toEqual(before)
})
