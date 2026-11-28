import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context, withAbortSignal } from '@earendil-works/chord/context'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { JsonObject, TaskId } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { defineEffect, effectResult } from '../../lib/effect.ts'
import type { EffectOutcome } from '../../lib/effect.ts'
import { OPENAI_SECRET as SECRET } from '../../lib/openai.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { NO_TRANSCRIBER, transcribe, transcriber } from '../../lib/transcribe.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import {
  SegmentAction,
  SetSettingsAction,
  SettingsAction,
  StatusAction,
  TranscribeAction,
} from './refs.ts'
import type { DictationSettings } from './refs.ts'

const action12MbAudioLimit = 8 * 1024 * 1024
export { action12MbAudioLimit as MAX_AUDIO_BYTES }
const KEPT_TAKE_MS = 60 * 60_000
const STAGING_MS = 60_000
const TAKE_ID = /^[0-9a-f-]{36}$/
const MAX_SEGMENTS = 1000

export const secrets = [
  {
    name: SECRET,
    description: 'OpenAI API key for voice input in the composer (speech to text)',
    url: 'https://platform.openai.com/api-keys',
    provider: 'openai',
  },
]

const DEFAULTS: DictationSettings = {
  talk: 'tap',
  shortcut: 'mod+shift+space',
  cues: true,
  streaming: false,
  pauseMs: 700,
}

function dictationSettings(settings: JsonObject): DictationSettings {
  const stored = settings.dictation
  const { talk, shortcut, cues, streaming, pauseMs } =
    stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  return {
    talk: talk === 'hold' || talk === 'tap' ? talk : DEFAULTS.talk,
    shortcut: typeof shortcut === 'string' && shortcut.trim() ? shortcut : DEFAULTS.shortcut,
    cues: typeof cues === 'boolean' ? cues : DEFAULTS.cues,
    streaming: typeof streaming === 'boolean' ? streaming : DEFAULTS.streaming,
    pauseMs:
      typeof pauseMs === 'number' && pauseMs >= 200 && pauseMs <= 5000 ? pauseMs : DEFAULTS.pauseMs,
  }
}

type Segment = { task?: TaskId<EffectOutcome<string>>; file?: string; text?: string }
type Input = { take: string; index: number; file: string }
type Segments = { takes: Record<string, { at: number; segments: Record<string, Segment> }> }

export const SegmentsState = defineDoc<Segments>({
  kind: 'dictation.segments',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ takes: {} }),
})
export const docs = [SegmentsState]

const takes = (host: ExtensionHost) => join(host.home, 'dictation')
const segmentFile = (host: ExtensionHost, take: string, file: string) =>
  join(takes(host), take, file)

const effects = new WeakMap<
  ExtensionHost,
  { Segment: ReturnType<typeof segmentEffect>; Remove: ReturnType<typeof removeEffect> }
>()

const removeEffect = (host: ExtensionHost) =>
  defineEffect<Input, null>('dictation.segment-audio-remove', async ({ take, file }) => {
    await rm(segmentFile(host, take, file), { force: true })
    return null
  })

const segmentEffect = (host: ExtensionHost) =>
  defineEffect<Input, string>(
    'dictation.segment',
    async ({ take, file }, { signal }) => {
      const audio = await readFile(segmentFile(host, take, file))
      return transcribe(host, new Blob([audio], { type: 'audio/wav' }), signal, { silence: true })
    },
    async (tx, input, outcome) => {
      const { take, index } = input
      await tx.createTask(effects.get(host)!.Remove, input, {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      })
      const doc = await tx.doc(SegmentsState, ROOT_CONVERSATION_ID)
      const entry = doc.takes[take]
      if (!entry) return
      const { [index]: _settled, ...segments } = entry.segments
      doc.takes = {
        ...doc.takes,
        [take]: {
          ...entry,
          segments: outcome.ok ? { ...segments, [index]: { text: outcome.value } } : segments,
        },
      }
    },
  )

async function transcribeSegment(
  host: ExtensionHost,
  take: string,
  index: number,
  audio: Buffer,
  signal: AbortSignal,
) {
  const harness = host.harness()
  const known = (await harness.snapshot(SegmentsState, ROOT_CONVERSATION_ID, context))?.takes[take]
    ?.segments[index]
  if (known?.text !== undefined) return known.text
  const file = `${index}.${randomUUID()}.wav`
  await mkdir(join(takes(host), take), { recursive: true })
  await writeFile(segmentFile(host, take, file), audio, { mode: 0o600 })
  const { text, task, mine } = await harness.commit(async (tx) => {
    const doc = await tx.doc(SegmentsState, ROOT_CONVERSATION_ID)
    const now = Date.now()
    const kept = Object.fromEntries(
      Object.entries(doc.takes).filter(([, each]) => now - each.at < KEPT_TAKE_MS || pending(each)),
    )
    const entry = kept[take] ?? { at: now, segments: {} }
    const segment = entry.segments[index]
    if (segment?.text !== undefined || segment?.task !== undefined)
      return { text: segment.text, task: segment.task, mine: false }
    const created = await tx.createTask(
      effects.get(host)!.Segment,
      { take, index, file },
      {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      },
    )
    doc.takes = {
      ...kept,
      [take]: { ...entry, segments: { ...entry.segments, [index]: { task: created, file } } },
    }
    return { task: created, mine: true }
  }, context)
  if (!mine) await rm(segmentFile(host, take, file), { force: true })
  if (text === undefined) return effectResult(harness, task!, withAbortSignal(signal, context))
  return text
}

const pending = (take: Segments['takes'][string]) =>
  Object.values(take.segments).some((segment) => segment.task !== undefined)

async function sweep(host: ExtensionHost) {
  const segments = await host.harness().commit(async (tx) => {
    const doc = await tx.doc(SegmentsState, ROOT_CONVERSATION_ID)
    const now = Date.now()
    const kept = Object.fromEntries(
      Object.entries(doc.takes).filter(([, each]) => now - each.at < KEPT_TAKE_MS || pending(each)),
    )
    if (Object.keys(kept).length !== Object.keys(doc.takes).length) doc.takes = kept
    return Object.fromEntries(
      Object.entries(kept).map(([id, each]) => [
        id,
        Object.values(each.segments).flatMap((segment) =>
          segment.task !== undefined && segment.file ? [segment.file] : [],
        ),
      ]),
    )
  }, context)
  const folders = await readdir(takes(host)).catch((error: { code?: string }) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const staging = Date.now() - STAGING_MS
  for (const take of folders) {
    const folder = join(takes(host), take)
    if (!TAKE_ID.test(take) || !(await lstat(folder)).isDirectory()) continue
    const waiting = segments[take] ?? []
    let kept = waiting.length
    for (const file of await readdir(folder)) {
      if (waiting.includes(file)) continue
      const path = join(folder, file)
      const staged = await lstat(path).then(
        (found) => found.mtimeMs > staging,
        (error: { code?: string }) => {
          if (error.code === 'ENOENT') return false
          throw error
        },
      )
      if (staged) kept++
      else await rm(path, { force: true })
    }
    if (!kept)
      await rmdir(folder).catch((error: { code?: string }) => {
        if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error
      })
  }
}

export default function dictationExtension(host: ExtensionHost) {
  const Segment = segmentEffect(host)
  const Remove = removeEffect(host)
  effects.set(host, { Segment, Remove })
  host.onOpen(() => sweep(host))
  return defineExtension({ name: 'dictation', tasks: [Segment, Remove] })
}

const audioBytes = (audio: string) => {
  const bytes = Buffer.from(audio, 'base64')
  const audioOverActionLimit = bytes.byteLength > action12MbAudioLimit
  if (audioOverActionLimit) throw new Error('The recording is too large to transcribe')
  return bytes
}

export const actions = {
  status: implementAction(StatusAction, async (_args, { host, signal }) =>
    (await transcriber(host, signal))
      ? { available: true as const }
      : { available: false as const, reason: NO_TRANSCRIBER },
  ),

  settings: implementAction(SettingsAction, async (_args, { host }) =>
    dictationSettings(await readSettings(userSettingsPath(host.userHome))),
  ),

  setSettings: implementAction(SetSettingsAction, async (args, { host }) => {
    const { talk, shortcut, cues, streaming } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      (talk !== undefined && talk !== 'hold' && talk !== 'tap') ||
      (shortcut !== undefined && (typeof shortcut !== 'string' || !shortcut.trim())) ||
      (cues !== undefined && typeof cues !== 'boolean') ||
      (streaming !== undefined && typeof streaming !== 'boolean')
    )
      throw new Error(
        'Expected { talk?: "hold" | "tap", shortcut?: string, cues?: boolean, streaming?: boolean }',
      )
    let next = DEFAULTS
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      const stored = settings.dictation
      const dictation: JsonObject =
        stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
      if (talk !== undefined) dictation.talk = talk
      if (shortcut !== undefined) dictation.shortcut = shortcut
      if (cues !== undefined) dictation.cues = cues
      if (streaming !== undefined) dictation.streaming = streaming
      settings.dictation = dictation
      next = dictationSettings(settings)
    })
    return next
  }),

  transcribe: implementAction(TranscribeAction, async (args, { host, signal }) => {
    const { audio, mimeType } = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof audio !== 'string' || !audio || typeof mimeType !== 'string' || !mimeType)
      throw new Error('Expected { audio: base64, mimeType }')
    const bytes = audioBytes(audio)
    return { text: await transcribe(host, new Blob([bytes], { type: mimeType }), signal) }
  }),

  segment: implementAction(SegmentAction, async (args, { host, signal }) => {
    const { take, index, audio } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      typeof take !== 'string' ||
      !TAKE_ID.test(take) ||
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= MAX_SEGMENTS ||
      typeof audio !== 'string' ||
      !audio
    )
      throw new Error('Expected { take: uuid, index: 0…999, audio: base64 WAV }')
    return { text: await transcribeSegment(host, take, index, audioBytes(audio), signal) }
  }),
}
