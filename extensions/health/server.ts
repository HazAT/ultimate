import type { AssistantMessage } from '@earendil-works/pi-ai'
import {
  defineExtension,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { inProcess } from '../../lib/errors.shared.ts'
import { readHealth, record, reset } from './store.ts'
import { HealthApi } from './api.ts'
import { LoginChanged } from '../models/api.ts'
import type { Flip, HealthEntry } from './store.ts'
import { Changed } from './refs.ts'
import type { Outage } from './refs.ts'
import { OutageEntry } from './entries.shared.ts'
import { AutomationsApi } from '../automations/api.ts'
import { Standing } from '../subagents/api.ts'

export type FailedCall = { error: string; model: string; conversation: ConversationId }

export function responseEntry(message: AssistantMessage, now: number): HealthEntry | undefined {
  if (message.stopReason === 'aborted') return undefined
  if (message.stopReason === 'error')
    return { lastFail: now, error: message.errorMessage ?? 'error', lastUsed: now }
  return { lastOk: now, lastUsed: now }
}

function openHarness(host: Pick<ExtensionHost, 'harness'>) {
  try {
    return host.harness()
  } catch {
    return undefined
  }
}

export async function announce(
  host: Pick<ExtensionHost, 'harness' | 'emit'>,
  flips: Flip[],
  call?: FailedCall,
  now = Date.now(),
) {
  const changed = flips.filter((flip) => flip.from !== flip.to)
  if (!changed.length) return
  const harness = openHarness(host)
  if (!harness) return
  await harness
    .commit(async (tx) => {
      for (const { provider, to, error } of changed)
        await host.emit(tx, Changed, { provider, state: to, ...(error ? { error } : {}) })
    }, context)
    .catch((error: unknown) => console.error('health: announcing a change failed:', error))
  await writeOutageCards(harness, changed, call, now).catch((error: unknown) =>
    console.error('health: writing an outage card failed:', error),
  )
}

async function writeOutageCards(
  harness: ReturnType<ExtensionHost['harness']>,
  flips: Flip[],
  call: FailedCall | undefined,
  at: number,
) {
  const outages = flips.filter(
    (flip) => flip.to === 'failing' || (flip.from === 'failing' && flip.to === 'ok'),
  )
  if (!outages.length) return
  const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
  if (ultimate === undefined) return
  const conversation = await harness.conversation(ultimate, context)
  for (const { provider, to, error } of outages) {
    const data: Outage =
      to === 'failing'
        ? {
            provider,
            state: 'failing',
            at,
            ...(error ? { summary: error } : {}),
            ...(call
              ? {
                  error: call.error.slice(0, 500),
                  model: call.model,
                  conversation: call.conversation,
                }
              : {}),
          }
        : { provider, state: 'ok', at }
    await conversation?.submit(
      {
        type: 'write',
        requestId: `health.outage:${provider}:${to}:${at}`,
        entry: { kind: OutageEntry.kind, data },
      },
      context,
    )
  }
}

export async function recordHealth(
  userHome: string,
  provider: string,
  entry: HealthEntry,
  announceHealthFlip: (flips: Flip[]) => Promise<void> = async () => {},
) {
  await announceHealthFlip([await record(userHome, provider, entry)])
}

export default function health(host: ExtensionHost) {
  host.react('login-changed', [LoginChanged], async (tx, { data }) => {
    for (const { provider, from, to } of await reset(host.userHome, [data.provider]))
      if (from !== to) await host.emit(tx, Changed, { provider, state: to })
  })
  const automations = host.need(AutomationsApi)
  host.onOpen(async (opened) => {
    opened.defer(
      automations.trigger({
        event: Changed,
        description: 'Provider health changed',
        fields: { provider: 'Provider name', state: 'ok | failing | unknown' },
      }),
    )
  })
  host.react('automations', [Changed], (tx, event) => automations.matched(tx, event), {
    from: { cursorOf: 'automations/events' },
  })
  host.implement(HealthApi, {
    providers: async () =>
      (await readHealth(host.userHome)).filter(
        (entry) => host.modelRuntime.getProviderAuthStatus(entry.provider).configured,
      ),
  })
  return defineExtension({
    name: 'health',
    hooks: [
      hook(GenerationTask, {
        afterResponse(message, api) {
          const entry = responseEntry(message, Date.now())
          if (!entry) return
          const hasLocalLogin = host.modelRuntime.getProviderAuthStatus(message.provider).configured
          if (!hasLocalLogin) return
          const call: FailedCall | undefined =
            message.stopReason === 'error'
              ? {
                  error: message.errorMessage ?? 'error',
                  model: `${message.provider}/${message.model}`,
                  conversation: api.conversationId,
                }
              : undefined
          const advisoryWrite = recordHealth(host.userHome, message.provider, entry, (flips) =>
            announce(host, flips, call),
          )
          inProcess(
            'a health sample is advisory: the next response to the same provider records its state',
            advisoryWrite.catch((error: unknown) => {
              console.error('health: recording a response failed:', error)
            }),
          )
        },
      }),
    ],
  })
}
