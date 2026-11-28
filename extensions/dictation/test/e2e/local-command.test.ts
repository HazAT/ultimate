import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { actions } from '../../server.ts'
import type { ActionContext } from '../../../../server/actions.ts'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { transcribeLocally } from '../../../../lib/transcribe.ts'

const cleanup: string[] = []
let recordings = ''
let scripts = ''
beforeEach(async () => {
  const root = await temp()
  cleanup.push(root)
  scripts = join(root, 'scripts')
  await mkdir(scripts)
  recordings = join(root, 'with space')
  await mkdir(recordings)
  vi.stubEnv('TMPDIR', recordings)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const root of cleanup.splice(0)) await removeTemp(root)
})

async function fake(body: string) {
  const path = join(scripts, `transcriber-${(await readdir(scripts)).length}`)
  await writeFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return path
}

const audio = new Blob([Buffer.from('fake audio')], { type: 'audio/webm;codecs=opus' })
const signal = new AbortController().signal

it('runs dictation.command with the recording path and returns its trimmed stdout', async () => {
  const userHome = join(scripts, 'home')
  const echo = await fake('printf "  heard %s from %s via %s\\n" "$(cat "$2")" "${2##*.}" "$1"')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ dictation: { command: `${echo} --flag` } }),
  )
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const ctx = { host: { userHome }, signal } as unknown as ActionContext
  expect(await actions.status(null, ctx)).toEqual({ available: true })
  expect(
    await actions.transcribe(
      { audio: Buffer.from('fake audio').toString('base64'), mimeType: 'audio/webm' },
      ctx,
    ),
  ).toEqual({ text: 'heard fake audio from webm via --flag' })
  expect(fetch).not.toHaveBeenCalled()
  expect(await readdir(recordings)).toEqual([])
})

it('fails loudly on a non-zero exit, empty output and a timeout, cleaning up each time', async () => {
  const failing = await fake('echo "model not found" >&2; exit 3')
  await expect(transcribeLocally(failing, audio, signal)).rejects.toThrow(
    'Local transcription failed (exit 3): model not found',
  )
  const silent = await fake('exit 0')
  await expect(transcribeLocally(silent, audio, signal)).rejects.toThrow(
    'Local transcription printed nothing',
  )
  expect(await transcribeLocally(silent, audio, signal, { silence: true })).toBe('')
  const lingering = await fake('echo partial; (sleep 5; echo late) & exit 0')
  await expect(transcribeLocally(lingering, audio, signal, { timeoutMs: 300 })).rejects.toThrow(
    'Local transcription timed out after 0.3 s',
  )
  expect(await readdir(recordings)).toEqual([])
})
