import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { claudeReading, codexReading } from './readings.ts'
import { LimitsDoc } from './refs.ts'
import type { LimitsState, Reading } from './refs.ts'

const State = defineDoc<LimitsState>({
  kind: LimitsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ readings: {} }),
})
export const docs = [State]

export const CODEX = 'openai-codex'
export const CODEX_EVERY = 10 * 60_000
const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

type Host = Pick<ExtensionHost, 'harness' | 'modelRuntime' | 'onOpen'>

export const codexDue = (reading: Reading | undefined, asked: number | undefined, now: number) =>
  Math.max(reading?.at ?? 0, asked ?? 0) + CODEX_EVERY <= now

const accountOf = (token: string) => {
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
    'https://api.openai.com/auth'?: { chatgpt_account_id?: string }
  }
  return claims['https://api.openai.com/auth']?.chatgpt_account_id
}

async function fetchCodex(host: Host, now: number): Promise<Reading> {
  try {
    const token = (await host.modelRuntime.getAuth(CODEX))?.auth.apiKey
    if (!token) throw new Error('not logged in')
    const account = accountOf(token)
    const response = await fetch(USAGE_URL, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(account ? { 'chatgpt-account-id': account } : {}),
        originator: 'pi',
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return codexReading(await response.json(), now)
  } catch (error) {
    return { at: now, windows: [], error: error instanceof Error ? error.message : String(error) }
  }
}

async function store(host: Host, provider: string, reading: Reading) {
  await host.harness().commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    const before = doc.readings[provider]
    doc.readings = {
      ...doc.readings,
      [provider]: reading.error && before ? { ...before, error: reading.error } : reading,
    }
  }, context)
}

const codexLoggedIn = (host: Host) =>
  host.modelRuntime.getProviderAuthStatus(CODEX).configured && host.modelRuntime.isUsingOAuth(CODEX)

export default function limits(host: Host) {
  let asked: number | undefined
  const refreshCodex = async () => {
    const now = Date.now()
    const reading = (await host.harness().snapshot(State, ROOT_CONVERSATION_ID, context))?.readings[
      CODEX
    ]
    if (!codexDue(reading, asked, now) || !codexLoggedIn(host)) return
    asked = now
    await store(host, CODEX, await fetchCodex(host, now))
  }
  const record = (why: string, work: Promise<void>) =>
    inProcess(
      why,
      work.catch((error: unknown) => console.error('limits: recording a reading failed:', error)),
    )
  host.onOpen(async () => {
    record('a usage reading is advisory: the next Codex answer asks again', refreshCodex())
  })
  return defineExtension({
    name: 'limits',
    hooks: [
      hook(GenerationTask, {
        afterResponse(message) {
          if (message.provider === CODEX)
            record('a usage reading is advisory: the next Codex answer asks again', refreshCodex())
          const reading = claudeReading(message, Date.now())
          if (reading)
            record(
              'a usage reading is advisory: the next Claude Code answer carries a new one',
              store(host, message.provider, reading),
            )
        },
      }),
    ],
  })
}
