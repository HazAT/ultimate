import { readFile, realpath } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import { defineTool } from '@earendil-works/pi-durable'
import type { EntryId } from '@earendil-works/pi-durable'
import { arr, bool, compile, int, num, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { readSecret } from '../../lib/secrets.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { VerdictEntry } from './refs.ts'
import type { ShowMeVerdict } from './refs.ts'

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
} & ({ cost: number; plan?: never } | { cost?: never; plan: Plan })

type Plan = { type?: string; used?: number; weekly: boolean }

export const costOf = (input: number, output: number) =>
  ((input > longContextTokens ? 2 : 1) * inputPerMillion * input +
    (input > longContextTokens ? 1.5 : 1) * outputPerMillion * output) /
  1e6

const inside = (roots: string[], path: string) =>
  roots.some((root) => {
    const rest = relative(root, path)
    return rest && !rest.startsWith('..') && !isAbsolute(rest)
  })

export async function recordingIn(home: string, path: string) {
  const roots = [join(home, 'recordings'), join(home, 'attachments')]
  if (!isAbsolute(path) || !inside(roots, path))
    throw new Error(
      `Only browser recordings and composer attachments can be watched: pass the Video: path under ${roots[0]} or an uploaded clip under ${roots[1]}.`,
    )
  const real = await realpath(path)
  const realHome = await realpath(home)
  if (!inside([join(realHome, 'recordings'), join(realHome, 'attachments')], real))
    throw new Error(
      `${path} links to ${real}, outside the recordings and attachments folders, so it is not uploaded. Pass the clip itself, not a link to it.`,
    )
  return real
}

export async function watch(
  host: WatchHost,
  path: string,
  question: string,
  effort: Effort,
  signal?: AbortSignal,
  bases: { codex?: string; api?: string } = {},
): Promise<Watched> {
  let token: string | undefined
  let refreshFailed: unknown
  try {
    token = (await host.modelRuntime.getAuth('openai-codex', { signal }))?.auth.apiKey
  } catch (error) {
    refreshFailed = error
  }
  if (token) return watchPlan(token, path, question, effort, signal, bases.codex)
  const key = await readSecret(host.userHome, 'OPENAI_API_KEY')
  if (!key) throw new Error(missingAuth, { cause: refreshFailed })
  return watchApi(key, path, question, effort, signal, bases.api)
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
): Promise<Watched> {
  const started = Date.now()
  const account = accountOf(token)
  if (!account) throw new Error(`watch_video found no ChatGPT account on the login. ${codexLogin}`)
  const post = async (endpoint: string, body: unknown, extra: Record<string, string> = {}) => {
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
      signal,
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
  const rpc = (method: string, params: unknown, notification = false) =>
    post(
      '/ps/mcp',
      { jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++rpcId }) },
      {
        'X-OpenAI-Product-Sku': 'codex',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocol,
        ...(session ? { 'mcp-session-id': session } : {}),
      },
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

  const view = async (args: object) => {
    const result = await rpcResult<{ content: ConnectorPart[]; isError?: boolean }>(
      await rpc('tools/call', {
        name: 'video_understanding.video_view',
        arguments: { source_ref: `sediment://${file_id}`, ...args },
      }),
    )
    const first = result?.content[0]
    if (!result || result.isError || first?.type !== 'text')
      throw new Error(
        'The ChatGPT video connector could not read the clip. Try a WebM or MP4 clip.',
      )
    return { metadata: first.text, content: result.content }
  }
  const { metadata } = await view({ modalities: [] })
  const input: object[] = [
    {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: `${question}\n\nVideo metadata: ${metadata}` }],
    },
  ]
  const reads: string[] = []
  let inputTokens = 0
  let outputTokens = 0
  for (let round = 0; round < maxRounds; round++) {
    const response = await post(
      '/codex/responses',
      {
        model: watchModel,
        store: false,
        stream: true,
        instructions: videoInstructions,
        input,
        include: ['reasoning.encrypted_content'],
        tools: round === maxRounds - 1 ? [] : [videoTool],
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
      if (!answer.trim()) throw new Error('ChatGPT returned no answer about the video. Ask again.')
      return {
        answer,
        inputTokens,
        outputTokens,
        plan: planOf(response.headers),
        ms: Date.now() - started,
        reads,
      }
    }
    if (round === maxRounds - 1) break
    input.push(...completed.output)
    for (const call of calls) {
      const args: unknown = JSON.parse(call.arguments)
      const output: VideoPart[] = []
      if (call.name !== videoTool.name || !videoArgs.check(args) || args.end <= args.start) {
        output.push({
          type: 'input_text',
          text: 'Call video_view with 0 <= start < end, 0 < fps <= 60, and a resolution up to 720 px.',
        })
      } else {
        const { start, end, fps, resolution, audio } = args
        reads.push(`${start}–${end} s at ${fps} fps`)
        let cursor: string | undefined
        let frames = 0
        for (let page = 0; page < maxPages; page++) {
          const slice = await view({
            start,
            end,
            fps,
            resolution,
            modalities: audio ? ['frames', 'audio'] : ['frames'],
            cursor,
          })
          const { next_cursor } = JSON.parse(slice.metadata) as { next_cursor?: string }
          cursor = next_cursor
          for (const [i, part] of slice.content.entries()) {
            if (
              part.type === 'text' &&
              (frames < maxFrames || slice.content[i + 1]?.type !== 'image')
            )
              output.push({ type: 'input_text', text: part.text })
            if (part.type === 'image' && frames++ < maxFrames)
              output.push({
                type: 'input_image',
                image_url: `data:${part.mimeType};base64,${part.data}`,
              })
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
  form.append(
    'file',
    new Blob([await readFile(path)], { type: path.endsWith('.mp4') ? 'video/mp4' : 'video/webm' }),
    basename(path),
  )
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
              { type: 'input_text', text: question },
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
    ? `ChatGPT plan · ${tokens}${plan.used === undefined ? '' : ` · ${plan.used}% of ${plan.weekly ? 'weekly' : 'plan'} limit used`}`
    : `${watchModel} · ${tokens} · $${watched.cost.toFixed(3)}`
  return `${usage} · ${(watched.ms / 1000).toFixed(0)} s · read ${watched.reads.join(', ') || 'nothing'}`
}

export const effortParameter = opt(strEnum(['low', 'medium', 'high']))

export function watchTool(host: WatchHost & Pick<ExtensionHost, 'home'>) {
  return defineTool({
    name: 'watch_video',
    replay: 'unsafe',
    description: `Ask ${watchModel} about a recorded browser clip or a video attached in the composer. It skims, then zooms into short windows at high frame rates, and answers with timestamps. Good for flicker, animation and timing that screenshots miss. Name the moment to inspect when you know it. Uses the ChatGPT/Codex plan; without that login, bills OPENAI_API_KEY.`,
    parameters: obj({
      path: str({
        description:
          'The Video: path from a browser call with record: true, or the path of a video attached in the composer.',
      }),
      question: str({ minLength: 1 }),
      effort: effortParameter,
      timeoutMs: opt(int({ minimum: 1 })),
    }),
    async execute(args, _api, context) {
      const timeout = args.timeoutMs === undefined ? undefined : AbortSignal.timeout(args.timeoutMs)
      const signals = [context.abortSignal, timeout].filter((signal) => signal !== undefined)
      const watched = await watch(
        host,
        await recordingIn(host.home, args.path),
        args.question,
        args.effort ?? 'medium',
        AbortSignal.any(signals),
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

const moments = arr(
  obj({ from: num({ minimum: 0 }), to: opt(num({ minimum: 0 })), what: str({ minLength: 1 }) }),
)
const outcome = strEnum(['hit', 'not_hit', 'fixed', 'inconclusive'])

export function verdictTool(host: Pick<ExtensionHost, 'home' | 'harness' | 'need'>) {
  return defineTool({
    name: 'showme_verdict',
    deferred: true,
    callers: ['model'],
    ...safeToRerun('the card is written under this call id, so a rerun writes it once'),
    description:
      "Show the user your judgment of one finding as a card in your owner's conversation: the verdict, why, the routes you tried, and one clip per layout you recorded (its width, the sidebar's state, its own verdict, the moments that prove it and anything else unexpected). before: the entry id an earlier verdict on this finding returned, for the rerun after a fix; verdict fixed only with before.",
    parameters: obj({
      finding: str({ minLength: 1 }),
      verdict: outcome,
      why: str({ minLength: 1 }),
      clips: arr(
        obj({
          path: str(),
          width: int({ minimum: 1 }),
          sidebar: opt(strEnum(['docked', 'closed'])),
          verdict: outcome,
          evidence: moments,
          unexpected: moments,
        }),
      ),
      routes: arr(str({ minLength: 1 }), { minItems: 1 }),
      slow: opt(int({ minimum: 2 })),
      cost: opt(num({ minimum: 0 })),
      before: opt(int({ minimum: 1 })),
    }),
    async execute(args, api, ctx) {
      for (const clip of args.clips) await recordingIn(host.home, clip.path)
      if (args.before === undefined && [args, ...args.clips].some((v) => v.verdict === 'fixed'))
        throw new Error(
          'fixed is the verdict of a rerun after a fix: pass before with the earlier card entry id, or use hit or not_hit.',
        )
      const owner = await host.harness().commit(async (tx) => {
        const starter = (await tx.conversation(api.conversationId))?.owner?.conversationId
        if (starter === undefined)
          throw new Error(
            'showme_verdict shows the card to whoever started you; only a tester a coordinator started can use it.',
          )
        const earlier =
          args.before === undefined ? undefined : await tx.entry(args.before as EntryId)
        const was =
          earlier?.kind === VerdictEntry.kind ? (earlier.data as ShowMeVerdict) : undefined
        if (args.before !== undefined && (!was || earlier?.conversationId !== starter))
          throw new Error(
            `Entry ${args.before} is not a verdict card in #${starter}; pass the entry id the earlier showme_verdict card has there, or leave before out.`,
          )
        const { before: _before, ...rest } = args
        const data: ShowMeVerdict = {
          ...rest,
          tester: api.conversationId,
          ...(was
            ? {
                before: {
                  entry: args.before as EntryId,
                  verdict: was.verdict,
                  clips: was.clips,
                },
              }
            : {}),
        }
        await host.need(ConversationsApi).submitAfter(tx, starter, {
          type: 'write',
          requestId: `showme.verdict:${api.conversationId}:${api.callId}`,
          entry: { kind: VerdictEntry.kind, data },
        })
        return starter
      }, ctx)
      return {
        output: [
          {
            type: 'text',
            text: `The card is in #${owner}. Report the verdict to your owner too; for a rerun after a fix, pass before with that card's entry id from #${owner}'s transcript, which your owner can give you.`,
          },
        ],
      }
    },
  })
}
