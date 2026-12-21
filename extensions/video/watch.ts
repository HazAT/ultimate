import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { defineTool } from '@earendil-works/pi-durable'
import { bool, compile, int, num, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { readSecret } from '../../lib/secrets.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { recordingIn } from '../../lib/watchable.ts'

export const watchModel = 'gpt-6.3-astra'
const inputPerMillion = 8
const outputPerMillion = 40
const longContextTokens = 272_000
const codexLogin = 'Log in to ChatGPT/Codex in Settings.'
const missingAuth =
  'watch_video needs a ChatGPT/Codex login in Settings or an OPENAI_API_KEY in the Secrets panel (⌘K → Secrets).'

type WatchHost = { userHome: string; modelRuntime: Pick<ExtensionHost['modelRuntime'], 'getAuth'> }
type Effort = 'low' | 'medium' | 'high'

export type Watched = {
  answer: string
  inputTokens: number
  outputTokens: number
  ms: number
  reads: string[]
  sampled?: string
} & ({ cost: number; plan?: never } | { cost?: never; plan: Plan })

type Plan = { type?: string; used?: number; weekly: boolean }
export type How = {
  look?: AbortSignal
  budget?: AbortSignal
  window?: { start: number; end: number }
}
type Received = { frames: number; audio: number }
const receivedText = ({ frames, audio }: Received) =>
  `${frames} frames and ${audio} audio parts received`

export const costOf = (input: number, output: number) =>
  ((input > longContextTokens ? 2 : 1) * inputPerMillion * input +
    (input > longContextTokens ? 1.5 : 1) * outputPerMillion * output) /
  1e6

export async function watch(
  host: WatchHost,
  path: string,
  question: string,
  effort: Effort,
  signal?: AbortSignal,
  bases: { codex?: string; api?: string } = {},
  how: How = {},
): Promise<Watched> {
  let token: string | undefined
  let refreshFailed: unknown
  try {
    token = (await host.modelRuntime.getAuth('openai-codex', { signal }))?.auth.apiKey
  } catch (error) {
    refreshFailed = error
  }
  const received: Received = { frames: 0, audio: 0 }
  const key = token ? undefined : await readSecret(host.userHome, 'OPENAI_API_KEY')
  if (!token && !key) throw new Error(missingAuth, { cause: refreshFailed })
  const watched = token
    ? watchPlan(token, path, question, effort, signal, bases.codex, how, received)
    : watchApi(key!, path, question, effort, signal, bases.api, how)
  return watched.catch((error: unknown) => {
    if (!how.look?.aborted) throw error
    const what = token ? receivedText(received) : 'the API key route answers only when done'
    throw new Error(firstLookFailed(what), { cause: error })
  })
}

const videoParameters = obj({
  start: num({ minimum: 0, description: 'Start in seconds.' }),
  end: num({ exclusiveMinimum: 0, description: 'End in seconds.' }),
  fps: num({ exclusiveMinimum: 0, maximum: 60 }),
  resolution: int({ minimum: 1, maximum: 720, description: 'Short side in pixels.' }),
  audio: opt(bool({ description: 'Include the soundtrack for this window.' })),
})
const videoArgs = compile(videoParameters)
const videoTool = {
  type: 'function',
  name: 'video_view',
  description: 'Read timestamped frames and optionally audio from a window of the video.',
  parameters: videoParameters,
}
const videoInstructions =
  'Answer the question by inspecting the uploaded video with video_view. Skim sparsely first (around 1 fps), then zoom into short windows at high frame rates for flicker or precise timing. Ask for audio when it matters. Cite the seconds that support your answer, and say when the clip does not show enough to tell.'

const firstLookInstructions = (window: How['window']) =>
  `This is a quick first look under a time limit. Skim ${window ? `seconds ${window.start}–${window.end}` : 'the whole clip'} once, sparsely (about 1 fps or less, at low resolution), with audio, then answer briefly with timestamps. Say that it was a sparse skim, not a complete viewing; name the parts you did not see or hear; never estimate a measurement you did not see or hear.`
const timeIsUp =
  'Time is up for this first look. Answer now, briefly and with timestamps, only from the frames and audio you received. Say it was a sparse skim, name what you did not see or hear, and give no measurement you did not see or hear.'
export const firstLookFailed = (sampled: string) =>
  `watch_video's first look ran out of time before it had an answer (${sampled}). Ask again with full: true, or about a shorter window with start and end.`
const windowText = (window: How['window']) =>
  window ? `\n\nOnly look at seconds ${window.start}–${window.end} of the clip.` : ''

const videoTypes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
}
const videoType = (path: string) => videoTypes[extname(path).toLowerCase()] ?? 'video/webm'

const protocol = '2025-06-18'
const maxFrames = 120
const maxPages = 12
const maxRounds = 8

type ConnectorPart =
  | { type: 'text'; text: string }
  | { type: 'image' | 'audio'; mimeType: string; data: string }
type VideoPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string }
  | { type: 'input_audio'; audio_url: string }
type ResponseItem =
  | { type: 'function_call'; name: string; call_id: string; arguments: string }
  | { type: 'message' | 'reasoning' }
type ResponseEvent = {
  type: string
  delta?: string
  item?: ResponseItem
  response?: {
    output: ResponseItem[]
    usage: { input_tokens: number; output_tokens: number }
  }
}

function accountOf(token: string) {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
      'https://api.openai.com/auth'?: { chatgpt_account_id?: string }
    }
    return claims['https://api.openai.com/auth']?.chatgpt_account_id
  } catch {
    throw new Error(`watch_video could not read the ChatGPT account from the login. ${codexLogin}`)
  }
}

function sseData(body: string) {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice(6).trimEnd())
}

async function rpcResult<T>(response: Response): Promise<T | undefined> {
  const body = await response.text()
  const { result } = JSON.parse(sseData(body).at(-1) ?? body) as { result?: T }
  return result
}

function planOf(headers: Headers): Plan {
  const weeklyWindow = ['primary', 'secondary'].find(
    (window) => headers.get(`x-codex-${window}-window-minutes`) === '10080',
  )
  const percent = headers.get(`x-codex-${weeklyWindow ?? 'primary'}-used-percent`)
  return {
    type: headers.get('x-codex-plan-type') ?? undefined,
    used: percent && Number.isFinite(Number(percent)) ? Number(percent) : undefined,
    weekly: weeklyWindow !== undefined,
  }
}

async function watchPlan(
  token: string,
  path: string,
  question: string,
  effort: Effort,
  signal?: AbortSignal,
  base = 'https://chatgpt.com/backend-api',
  how: How = {},
  received: Received = { frames: 0, audio: 0 },
): Promise<Watched> {
  const started = Date.now()
  const account = accountOf(token)
  if (!account) throw new Error(`watch_video found no ChatGPT account on the login. ${codexLogin}`)
  const post = async (
    endpoint: string,
    body: unknown,
    extra: Record<string, string> = {},
    within = signal,
  ) => {
    const response = await fetch(`${base}${endpoint}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'chatgpt-account-id': account,
        originator: 'pi',
        'content-type': 'application/json',
        ...extra,
      },
      body: JSON.stringify(body),
      signal: within,
      redirect: 'error',
    })
    if (!response.ok)
      throw new Error(
        `ChatGPT ${endpoint} failed with HTTP ${response.status}. Check the ChatGPT/Codex login in Settings and try again.`,
      )
    return response
  }
  const bytes = await readFile(path)
  const created = await post('/files', {
    file_name: basename(path),
    file_size: bytes.length,
    use_case: 'codex',
  })
  const { file_id, upload_url } = (await created.json()) as { file_id: string; upload_url: string }
  const upload = await fetch(upload_url, {
    method: 'PUT',
    headers: { 'x-ms-blob-type': 'BlockBlob', 'content-length': String(bytes.length) },
    body: bytes,
    signal,
  })
  if (!upload.ok)
    throw new Error(`ChatGPT video upload failed with HTTP ${upload.status}. Retry with the clip.`)
  const uploaded = (await (await post(`/files/${file_id}/uploaded`, {})).json()) as {
    status: string
  }
  if (uploaded.status !== 'success')
    throw new Error('ChatGPT did not finish the video upload. Retry with the clip.')

  let session: string | null = null
  let rpcId = 0
  const rpc = (method: string, params: unknown, notification = false, within = signal) =>
    post(
      '/ps/mcp',
      { jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++rpcId }) },
      {
        'X-OpenAI-Product-Sku': 'codex',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocol,
        ...(session ? { 'mcp-session-id': session } : {}),
      },
      within,
    )
  const initialized = await rpc('initialize', {
    protocolVersion: protocol,
    capabilities: {},
    clientInfo: { name: 'ultimate', version: '0' },
  })
  session = initialized.headers.get('mcp-session-id')
  const ready = await rpcResult<{ protocolVersion: string }>(initialized)
  if (ready?.protocolVersion !== protocol)
    throw new Error('ChatGPT did not initialize the video connector. Ask again.')
  await (await rpc('notifications/initialized', {}, true)).text()

  const view = async (args: object, within = signal) => {
    const result = await rpcResult<{ content: ConnectorPart[]; isError?: boolean }>(
      await rpc(
        'tools/call',
        {
          name: 'video_understanding.video_view',
          arguments: { source_ref: `sediment://${file_id}`, ...args },
        },
        false,
        within,
      ),
    )
    const first = result?.content[0]
    if (!result || result.isError || first?.type !== 'text')
      throw new Error(
        'The ChatGPT video connector could not read the clip. Try a WebM or MP4 clip.',
      )
    return { metadata: first.text, content: result.content }
  }
  const { metadata } = await view({ modalities: [] })
  const silent = (JSON.parse(metadata) as { has_audio?: boolean }).has_audio === false
  const firstLook = how.look !== undefined
  const input: object[] = [
    {
      type: 'message',
      role: 'user',
      content: [
        {
          type: 'input_text',
          text: `${question}${windowText(how.window)}\n\nVideo metadata: ${metadata}`,
        },
      ],
    },
  ]
  const reads: string[] = []
  let inputTokens = 0
  let outputTokens = 0
  for (let round = 0; round < maxRounds; round++) {
    const last = round === maxRounds - 1 || !!how.budget?.aborted
    if (firstLook && how.budget?.aborted && !received.frames)
      throw new Error(firstLookFailed(receivedText(received)))
    if (firstLook && how.budget?.aborted)
      input.push({
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: timeIsUp }],
      })
    const response = await post(
      '/codex/responses',
      {
        model: watchModel,
        store: false,
        stream: true,
        instructions: firstLook
          ? `${videoInstructions} ${firstLookInstructions(how.window)}`
          : videoInstructions,
        input,
        include: ['reasoning.encrypted_content'],
        tools: last ? [] : [videoTool],
        parallel_tool_calls: false,
        reasoning: { effort },
      },
      { 'OpenAI-Beta': 'responses=experimental', accept: 'text/event-stream' },
    )
    let answer = ''
    let completed: ResponseEvent['response']
    const calls: Extract<ResponseItem, { type: 'function_call' }>[] = []
    for (const data of sseData(await response.text())) {
      if (data === '[DONE]') continue
      const event = JSON.parse(data) as ResponseEvent
      if (event.type === 'response.output_text.delta') answer += event.delta ?? ''
      if (event.type === 'response.output_item.done' && event.item?.type === 'function_call')
        calls.push(event.item)
      if (event.type === 'response.completed') completed = event.response
    }
    if (!completed)
      throw new Error(
        'ChatGPT did not finish the video question. Ask again about a shorter window.',
      )
    inputTokens += completed.usage.input_tokens
    outputTokens += completed.usage.output_tokens
    if (!calls.length) {
      if (!answer.trim()) {
        if (firstLook) throw new Error(firstLookFailed(receivedText(received)))
        throw new Error('ChatGPT returned no answer about the video. Ask again.')
      }
      const audio = silent
        ? 'the clip has no audio track'
        : received.audio
          ? 'audio sampled'
          : 'audio not listened to'
      return {
        answer,
        inputTokens,
        outputTokens,
        plan: planOf(response.headers),
        ms: Date.now() - started,
        reads,
        ...(firstLook
          ? { sampled: `First look: a sparse skim, not a complete viewing; ${audio}.` }
          : silent
            ? { sampled: 'The clip has no audio track.' }
            : {}),
      }
    }
    if (last) break
    input.push(...completed.output)
    for (const call of calls) {
      const args: unknown = JSON.parse(call.arguments)
      const output: VideoPart[] = []
      const window = how.window ?? { start: 0, end: Infinity }
      if (how.budget?.aborted) {
        output.push({ type: 'input_text', text: 'Not read: time is up for this first look.' })
      } else if (
        call.name !== videoTool.name ||
        !videoArgs.check(args) ||
        Math.min(args.end, window.end) <= Math.max(args.start, window.start)
      ) {
        output.push({
          type: 'input_text',
          text: `Call video_view with ${window.start} <= start < end${Number.isFinite(window.end) ? ` <= ${window.end}` : ''}, 0 < fps <= 60, and a resolution up to 720 px.`,
        })
      } else {
        const { fps, resolution, audio } = args
        const start = Math.max(args.start, window.start)
        const end = Math.min(args.end, window.end)
        reads.push(`${start}–${end} s at ${fps} fps`)
        let cursor: string | undefined
        let frames = 0
        for (let page = 0; page < maxPages; page++) {
          const read = { start, end, fps, resolution, cursor }
          const modalities = audio ? ['frames', 'audio'] : ['frames']
          const readSignal = AbortSignal.any([how.budget, signal].filter((s) => s !== undefined))
          const slice = await view({ ...read, modalities }, readSignal).catch((error: unknown) => {
            if (!how.budget?.aborted || signal?.aborted) throw error
            return undefined
          })
          if (!slice) {
            output.push({ type: 'input_text', text: 'Time ran out during this read.' })
            break
          }
          const { next_cursor } = JSON.parse(slice.metadata) as { next_cursor?: string }
          cursor = next_cursor
          for (const [i, part] of slice.content.entries()) {
            if (
              part.type === 'text' &&
              (frames < maxFrames || slice.content[i + 1]?.type !== 'image')
            )
              output.push({ type: 'input_text', text: part.text })
            if (part.type === 'image' && frames < maxFrames) received.frames++
            if (part.type === 'image' && frames++ < maxFrames)
              output.push({
                type: 'input_image',
                image_url: `data:${part.mimeType};base64,${part.data}`,
              })
            if (part.type === 'audio') received.audio++
            if (part.type === 'audio')
              output.push({
                type: 'input_audio',
                audio_url: `data:${part.mimeType};base64,${part.data}`,
              })
          }
          if (!cursor || frames >= maxFrames) break
        }
        if (cursor || frames > maxFrames)
          output.push({
            type: 'input_text',
            text: 'This read was cut short at the frame or page limit. Ask for a shorter window or lower fps to see the rest.',
          })
      }
      input.push({ type: 'function_call_output', call_id: call.call_id, output })
    }
  }
  if (firstLook) throw new Error(firstLookFailed(receivedText(received)))
  throw new Error(
    'ChatGPT reached its video read limit without answering. Ask about a shorter window.',
  )
}

type Output = {
  type: string
  content?: { text?: string }[]
  start_seconds?: number
  end_seconds?: number
  frames?: { fps?: number }
}

async function watchApi(
  key: string,
  path: string,
  question: string,
  effort: Effort,
  signal?: AbortSignal,
  base = process.env.ULTIMATE_OPENAI_TEST_URL ?? 'https://api.openai.com/v1',
  how: How = {},
): Promise<Watched> {
  const started = Date.now()
  const headers = { Authorization: `Bearer ${key}` }
  const failed = async (what: string, response: Response) => {
    throw new Error(
      `OpenAI ${what} failed with HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`,
    )
  }
  const form = new FormData()
  form.append('purpose', 'user_data')
  form.append('file', new Blob([await readFile(path)], { type: videoType(path) }), basename(path))
  const upload = await fetch(`${base}/files`, { method: 'POST', headers, body: form, signal })
  if (!upload.ok) await failed('upload', upload)
  const { id } = (await upload.json()) as { id: string }
  try {
    const response = await fetch(`${base}/responses`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: watchModel,
        reasoning: { effort },
        tools: [{ type: 'video_read', execution: 'server' }],
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_video_reference', execution: 'server', file_id: id },
              {
                type: 'input_text',
                text: `${question}${windowText(how.window)}${how.look ? `\n\n${firstLookInstructions(how.window)}` : ''}`,
              },
            ],
          },
        ],
      }),
    })
    if (!response.ok) await failed('video question', response)
    const result = (await response.json()) as {
      output: Output[]
      usage?: { input_tokens: number; output_tokens: number }
    }
    const answer = result.output
      .filter((item) => item.type === 'message')
      .flatMap((item) => item.content?.map((part) => part.text ?? '') ?? [])
      .join('')
    if (!answer.trim()) throw new Error('OpenAI returned no answer about the video; ask again.')
    const inputTokens = result.usage?.input_tokens ?? 0
    const outputTokens = result.usage?.output_tokens ?? 0
    return {
      answer,
      inputTokens,
      outputTokens,
      cost: costOf(inputTokens, outputTokens),
      ms: Date.now() - started,
      reads: result.output
        .filter((item) => item.type === 'video_read_call')
        .map((item) => `${item.start_seconds}–${item.end_seconds} s at ${item.frames?.fps} fps`),
    }
  } finally {
    const removed = await fetch(`${base}/files/${id}`, { method: 'DELETE', headers })
    if (!removed.ok) await failed(`deleting the uploaded clip ${id}`, removed)
  }
}

export function usageLine(watched: Watched) {
  const { plan } = watched
  const tokens = `${watched.inputTokens} in / ${watched.outputTokens} out`
  const usage = plan
    ? `ChatGPT plan · ${tokens}${plan.used === undefined ? '' : ` · ${plan.weekly ? 'weekly' : 'plan'} usage: ${plan.used}% of the limit in total, not this call`}`
    : `${watchModel} · ${tokens} · $${watched.cost.toFixed(3)}`
  return `${watched.sampled ? `${watched.sampled}\n` : ''}${usage} · ${(watched.ms / 1000).toFixed(0)} s · read ${watched.reads.join(', ') || 'nothing'}`
}

const firstLookMs = 60_000
const answerShare = 2 / 3

export const effortParameter = opt(strEnum(['low', 'medium', 'high']))

export function watchTool(host: WatchHost & Pick<ExtensionHost, 'home'>) {
  return defineTool({
    name: 'watch_video',
    replay: 'unsafe',
    description: `Ask ${watchModel} about a recorded browser clip or a video attached in the composer. By default it takes a quick first look: a sparse skim of about a minute with a short timestamped answer, or a clear failure when no answer is ready in time. Then ask again with full: true to skim and zoom into short windows at high frame rates (flicker, animation, timing, exact measurements), optionally only between start and end seconds to work through a long clip in parts. Uses the ChatGPT/Codex plan; without that login, bills OPENAI_API_KEY. Each call uploads the clip again.`,
    parameters: obj({
      path: str({
        description:
          'The Video: path from a browser call with record: true, or the path of a video attached in the composer.',
      }),
      question: str({ minLength: 1 }),
      effort: effortParameter,
      full: opt(bool({ description: 'Watch closely instead of the quick first look.' })),
      start: opt(num({ minimum: 0, description: 'Only look from this second.' })),
      end: opt(num({ exclusiveMinimum: 0, description: 'Only look until this second.' })),
      timeoutMs: opt(int({ minimum: 1 })),
    }),
    async execute(args, _api, context) {
      if (args.start !== undefined && args.end !== undefined && args.end <= args.start)
        throw new Error('watch_video needs start before end; pass the seconds to look between.')
      const timeout = args.timeoutMs === undefined ? undefined : AbortSignal.timeout(args.timeoutMs)
      const lookMs = Math.min(firstLookMs, args.timeoutMs ?? firstLookMs)
      const look = args.full ? undefined : AbortSignal.timeout(lookMs)
      const budget = args.full ? undefined : AbortSignal.timeout(Math.round(lookMs * answerShare))
      const signals = [context.abortSignal, timeout, look].filter((signal) => signal !== undefined)
      const window =
        args.start === undefined && args.end === undefined
          ? undefined
          : { start: args.start ?? 0, end: args.end ?? Infinity }
      const watched = await watch(
        host,
        await recordingIn(host.home, args.path),
        args.question,
        args.effort ?? (args.full ? 'medium' : 'low'),
        AbortSignal.any(signals),
        {},
        { look, budget, window },
      ).catch((error: unknown) => {
        if (!timeout?.aborted) throw error
        throw new Error(
          `watch_video timed out after ${args.timeoutMs} ms; raise timeoutMs or ask about a shorter window.`,
          { cause: error },
        )
      })
      return { output: [{ type: 'text', text: `${watched.answer}\n\n${usageLine(watched)}` }] }
    },
  })
}
