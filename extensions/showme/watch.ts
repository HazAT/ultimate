import { readFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import { defineTool } from '@earendil-works/pi-durable'
import type { EntryId } from '@earendil-works/pi-durable'
import { arr, int, num, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { readOnly, safeToRerun } from '../../lib/replay.ts'
import { overshadowed } from '../../lib/errors.shared.ts'
import { readSecret } from '../../lib/secrets.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { VerdictEntry } from './refs.ts'
import type { ShowMeVerdict } from './refs.ts'

export const watchModel = 'gpt-6.3-astra'
const inputPerMillion = 8
const outputPerMillion = 40
const longContextTokens = 272_000
const missingKey =
  'watch_video needs OPENAI_API_KEY: add an OpenAI platform key in the Secrets panel (⌘K → Secrets). A ChatGPT login cannot read video.'

export type Watched = {
  answer: string
  inputTokens: number
  outputTokens: number
  cost: number
  ms: number
  reads: string[]
}

export const costOf = (input: number, output: number) =>
  ((input > longContextTokens ? 2 : 1) * inputPerMillion * input +
    (input > longContextTokens ? 1.5 : 1) * outputPerMillion * output) /
  1e6

export function recordingIn(home: string, path: string) {
  const inside = relative(join(home, 'recordings'), path)
  if (!isAbsolute(path) || !inside || inside.startsWith('..') || isAbsolute(inside))
    throw new Error(
      `Only clips the browser tool recorded can be watched: pass the Video: path a browser call with record: true returned, under ${join(home, 'recordings')}.`,
    )
  return path
}

type Output = {
  type: string
  content?: { text?: string }[]
  start_seconds?: number
  end_seconds?: number
  frames?: { fps?: number }
}

export async function watch(
  key: string,
  path: string,
  question: string,
  effort: 'low' | 'medium' | 'high',
  signal?: AbortSignal,
  base = process.env.ULTIMATE_OPENAI_TEST_URL ?? 'https://api.openai.com/v1',
  deleteTimeoutMs = 10_000,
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
    new Blob([await readFile(path, { signal })], {
      type: path.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
    }),
    basename(path),
  )
  const upload = await fetch(`${base}/files`, { method: 'POST', headers, body: form, signal })
  if (!upload.ok) await failed('upload', upload)
  const { id } = (await upload.json()) as { id: string }
  let failedPrimary = false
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
  } catch (error) {
    failedPrimary = true
    throw error
  } finally {
    const cleanup = (async () => {
      const removed = await fetch(`${base}/files/${id}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(deleteTimeoutMs),
      })
      if (!removed.ok) await failed(`deleting the uploaded clip ${id}`, removed)
    })()
    await (failedPrimary
      ? cleanup.catch(overshadowed)
      : cleanup.catch((error: unknown) => {
          throw new Error(
            `The question was answered, but deleting the uploaded clip ${id} failed: ${error instanceof Error ? error.message : String(error)}. Check or delete that file on OpenAI instead of rerunning the billed watch_video call.`,
            { cause: error },
          )
        }))
  }
}

export async function openAiKey(host: Pick<ExtensionHost, 'userHome'>) {
  const key = await readSecret(host.userHome, 'OPENAI_API_KEY')
  if (!key) throw new Error(missingKey)
  return key
}

export const usageLine = (watched: Watched) =>
  `${watchModel} · ${watched.inputTokens} in / ${watched.outputTokens} out · $${watched.cost.toFixed(3)} · ${(watched.ms / 1000).toFixed(0)} s · read ${watched.reads.join(', ') || 'nothing'}`

export const effortParameter = opt(strEnum(['low', 'medium', 'high']))

export function watchTool(host: Pick<ExtensionHost, 'userHome' | 'home'>) {
  return defineTool({
    name: 'watch_video',
    deferred: true,
    ...readOnly,
    description: `Ask ${watchModel} a question about a clip the browser tool recorded (record: true; its result names the Video: path). It watches the clip, zooming into short windows at full frame rate, and answers with timestamps. Good for flicker, animation, timing and what happens over a flow, which screenshots miss. Name the moment to inspect when you know it; in a long clip it skims at about 1 fps. Billed to OPENAI_API_KEY, a few cents a clip.`,
    parameters: obj({
      path: str({ description: 'The Video: path from a recorded browser call.' }),
      question: str({ minLength: 1 }),
      effort: effortParameter,
      timeoutMs: opt(int({ minimum: 1 })),
    }),
    async execute(args, _api, context) {
      const timeout = args.timeoutMs === undefined ? undefined : AbortSignal.timeout(args.timeoutMs)
      const watched = await watch(
        await openAiKey(host),
        recordingIn(host.home, args.path),
        args.question,
        args.effort ?? 'medium',
        context.abortSignal && timeout
          ? AbortSignal.any([context.abortSignal, timeout])
          : (timeout ?? context.abortSignal),
      )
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
      for (const clip of args.clips) recordingIn(host.home, clip.path)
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
