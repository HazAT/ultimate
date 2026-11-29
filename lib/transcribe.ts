import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExtensionHost } from '../server/extensions.ts'
import { exec } from './exec.ts'
import {
  audioExtension,
  OPENAI_SECRET,
  openaiSecretOrNonOAuthKey,
  openaiTranscribe,
} from './openai.ts'
import { readSettings, userSettingsPath } from './settings.ts'

export const NO_TRANSCRIBER = `Voice needs an OpenAI API key: add ${OPENAI_SECRET} in ⌘K → Secrets`
const LOCAL_TIMEOUT_MS = 120_000
const OPENAI_TIMEOUT_MS = 65_000

type Host = Pick<ExtensionHost, 'userHome' | 'modelRuntime'>

async function localCommand(userHome: string) {
  const dictation = (await readSettings(userSettingsPath(userHome))).dictation
  const command =
    dictation && typeof dictation === 'object' && !Array.isArray(dictation)
      ? dictation.command
      : undefined
  return typeof command === 'string' && command.trim() ? command.trim() : undefined
}

export async function transcriber(
  host: Host,
  signal?: AbortSignal,
): Promise<{ local: string } | { key: string } | undefined> {
  const local = await localCommand(host.userHome)
  if (local) return { local }
  const key = await openaiSecretOrNonOAuthKey(host, signal)
  return key ? { key } : undefined
}

export async function transcribeLocally(
  command: string,
  audio: Blob,
  signal: AbortSignal,
  { timeoutMs = LOCAL_TIMEOUT_MS, silence = false }: { timeoutMs?: number; silence?: boolean } = {},
) {
  const folder = await mkdtemp(join(tmpdir(), 'ultimate-dictation-'))
  try {
    const file = join(folder, `recording.${audioExtension(audio.type)}`)
    await writeFile(file, Buffer.from(await audio.arrayBuffer()), { mode: 0o600 })
    const timeout = AbortSignal.timeout(timeoutMs)
    const { stdout } = await exec('sh', ['-c', `${command} "$1"`, 'sh', file], {
      signal: AbortSignal.any([signal, timeout]),
      killSignal: 'SIGKILL',
    }).catch((error: { code?: unknown; stderr?: string; message: string }) => {
      if (signal.aborted) throw error
      if (timeout.aborted)
        throw new Error(`Local transcription timed out after ${timeoutMs / 1000} s`)
      const reason = error.stderr?.trim() || error.message
      throw new Error(
        typeof error.code === 'number'
          ? `Local transcription failed (exit ${error.code}): ${reason}`
          : `Local transcription failed: ${reason}`,
      )
    })
    const text = stdout.trim()
    if (!text && !silence) throw new Error('Local transcription printed nothing')
    return text
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

function openaiFailure(status: number, detail: string | undefined) {
  if (status === 401) return `OpenAI rejected the API key: check ${OPENAI_SECRET} in ⌘K → Secrets`
  if (status === 413) return 'The recording is too large to transcribe'
  if (status === 429)
    return `OpenAI is rate-limiting transcription${detail ? ` (${detail})` : ''}: try again in a minute`
  return `Transcription failed (HTTP ${status})${detail ? `: ${detail}` : ''}`
}

export async function transcribe(
  host: Host,
  audio: Blob,
  signal: AbortSignal,
  options: { silence?: boolean } = {},
) {
  const using = await transcriber(host, signal)
  if (!using) throw new Error(NO_TRANSCRIBER)
  if ('local' in using) return transcribeLocally(using.local, audio, signal, options)
  const answer = await openaiTranscribe(
    using.key,
    audio,
    AbortSignal.any([signal, AbortSignal.timeout(OPENAI_TIMEOUT_MS)]),
  ).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'TimeoutError')
      throw new Error('Transcription timed out: try a shorter recording')
    throw new Error(
      `Transcription failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  })
  if (answer.text === undefined) throw new Error(openaiFailure(answer.status, answer.detail))
  return answer.text.trim()
}
