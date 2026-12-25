import { AsyncLocalStorage } from 'node:async_hooks'
import { realpath, stat } from 'node:fs/promises'
import type { AuthCheck } from '@earendil-works/pi-ai'
import type { ConversationId } from '@earendil-works/pi-durable'
import {
  createClaudeCodeProvider,
  claudeCodeEnv,
} from '@earendil-works/pi-claude-code/src/provider.ts'
import {
  getClaudeStatus,
  closeClaudeProcesses,
  resolveClaudeExecutable,
  useSpawn,
} from '@earendil-works/pi-claude-code/src/claude-cli.ts'
import { defineExtension, GenerationTask, hook, ProviderDoc } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { spawn } from '../../lib/spawn.ts'
import { inProcess, isMissing } from '../../lib/errors.shared.ts'
import { ClaudeCodeEnv } from './api.ts'
import type { ClaudeCodeEnvService } from './api.ts'
import { StatusAction } from './refs.ts'

type ClaudeCodeProvider = ReturnType<typeof createClaudeCodeProvider>
type ClaudeCodeModel = ReturnType<ClaudeCodeProvider['getModels']>[number]

const OFFICIAL_RATES_WHERE_PI_HAS_NONE: Record<string, ClaudeCodeModel['cost'] | undefined> = {
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
}

function correctMetadata(model: ClaudeCodeModel): ClaudeCodeModel {
  if (model.id === 'claude-sonnet-5')
    return { ...model, thinkingLevelMap: { ...model.thinkingLevelMap, off: null } }
  const cost = OFFICIAL_RATES_WHERE_PI_HAS_NONE[model.id]
  const hasRates = Object.values(model.cost).some(Boolean)
  return cost && !hasRates ? { ...model, cost } : model
}

type StableLifecycleFields = {
  readonly active: Set<Promise<unknown>>
  closing: boolean
  readonly facets: Set<symbol>
}
type RenameOnMeaningChangeFields = {
  provider: ClaudeCodeProvider
  sessions: Map<string, ConversationId>
}
type ReloadSharedProviderState = StableLifecycleFields & RenameOnMeaningChangeFields

const reloadSharedFieldFactories: {
  [K in keyof ReloadSharedProviderState]: () => ReloadSharedProviderState[K]
} = {
  provider: () => createClaudeCodeProvider(),
  active: () => new Set<Promise<unknown>>(),
  closing: () => false,
  facets: () => new Set<symbol>(),
  sessions: () => new Map<string, ConversationId>(),
}
export default function claudeCode(host: ExtensionHost) {
  // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts useSpawn (patched).
  useSpawn(spawn)
  const shared = host.resource('claude-code.provider', () => {
    const state = {} as ReloadSharedProviderState
    host.onClose(async () => {
      state.closing = true
      if (state.active.size)
        inProcess(
          'Claude processes are owned by this process',
          Promise.allSettled(state.active)
            .then(() => closeClaudeProcesses())
            .catch((error: unknown) =>
              host.notice(`Closing Claude processes failed: ${String(error)}`),
            ),
        )
      else await closeClaudeProcesses()
    })
    return state
  })
  for (const [key, create] of Object.entries(reloadSharedFieldFactories)) {
    const value = create()
    const fieldIsMissingOrHasChangedKind =
      (Reflect.get(shared, key) as unknown)?.constructor !== value.constructor
    if (fieldIsMissingOrHasChangedKind) Reflect.set(shared, key, value)
  }
  const upstream = shared.provider
  const withBestEffortProjectEnv = <
    O extends { env?: Record<string, string | undefined>; sessionId?: string },
  >(
    options: O | undefined,
  ) => {
    let extra: Record<string, string> | undefined
    try {
      const sessionId = options?.sessionId
      const env: ClaudeCodeEnvService | undefined = host.want(ClaudeCodeEnv)
      extra = env?.env(sessionId === undefined ? undefined : shared.sessions.get(sessionId))
    } catch (error) {
      host.notice(`Claude Code environment lookup failed, using the default: ${String(error)}`)
    }
    const env: Record<string, string | undefined> = {
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? '1',
      ...options?.env,
      ...extra,
    }
    return { ...options, env } as O
  }
  const track = (response: ReturnType<typeof upstream.streamSimple>) => {
    try {
      const settlementForCleanupOnly = response.result()
      shared.active.add(settlementForCleanupOnly)
      inProcess(
        'the active Claude request set belongs to this process',
        settlementForCleanupOnly.then(
          () => shared.active.delete(settlementForCleanupOnly),
          () => shared.active.delete(settlementForCleanupOnly),
        ),
      )
    } catch (error) {
      host.notice(`Claude Code request tracking failed, running it untracked: ${String(error)}`)
    }
    return response
  }
  const stream: typeof upstream.stream = (model, context, options) => {
    if (shared.closing) throw new Error('Claude Code provider is closing')
    return track(upstream.stream(model, context, withBestEffortProjectEnv(options)))
  }
  const streamSimple: typeof upstream.streamSimple = (model, context, options) => {
    if (shared.closing) throw new Error('Claude Code provider is closing')
    return track(upstream.streamSimple(model, context, withBestEffortProjectEnv(options)))
  }
  const apiKey = upstream.auth.apiKey!
  const authDuringDiscovery = new AsyncLocalStorage<AuthCheck>()
  let discoveredBinary: string | undefined
  let discovering: Promise<void> | undefined
  const checkAuthWithProjectEnv: typeof apiKey.check = async (input) => {
    const checked = authDuringDiscovery.getStore()
    if (checked) return checked
    let extra: Record<string, string> | undefined
    try {
      extra = host.want(ClaudeCodeEnv)?.env(undefined)
    } catch (error) {
      host.notice(`Claude Code environment lookup failed, checking the default: ${String(error)}`)
    }
    const ctx = extra
      ? { ...input.ctx, env: async (name: string) => extra[name] ?? input.ctx.env(name) }
      : input.ctx
    const auth = await apiKey.check!({ ...input, ctx })
    if (!auth || shared.closing) return auth
    try {
      const command = await resolveClaudeExecutable(claudeCodeEnv())
      if (!command) return auth
      const path = await realpath(command)
      const { ino, mtimeMs } = await stat(path)
      const binary = JSON.stringify([path, ino, mtimeMs])
      if (binary !== discoveredBinary) {
        discovering ??= authDuringDiscovery
          .run(auth, async () => {
            if (await refreshClaudeModels(host, input.signal)) discoveredBinary = binary
          })
          .finally(() => (discovering = undefined))
        await discovering
      }
    } catch (error) {
      if (!input.signal.aborted && !isMissing(error))
        host.notice(`Claude Code model discovery failed: ${String(error)}`)
    }
    return auth
  }
  const getModels = () => upstream.getModels().map(correctMetadata)
  const provider = {
    ...upstream,
    getModels,
    getAllModels: getModels,
    stream,
    streamSimple,
    auth: { ...upstream.auth, apiKey: { ...apiKey, check: checkAuthWithProjectEnv } },
  }
  if (provider.auth.oauth) Reflect.deleteProperty(provider.auth.oauth, 'login')
  const facet = Symbol('claude-code')
  shared.facets.add(facet)
  host.onClose(async () => {
    shared.facets.delete(facet)
    if (!shared.facets.size) host.modelRuntime.unregisterProvider(provider.id)
  })
  host.modelRuntime.registerNativeProvider(provider)
  return defineExtension({
    name: 'claude-code',
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (_request, api, context) => {
          const session = await api.snapshot(ProviderDoc, api.conversationId, context)
          if (!session) return
          shared.sessions.delete(session.sessionId)
          shared.sessions.set(session.sessionId, api.conversationId)
          if (shared.sessions.size > 10_000)
            shared.sessions.delete(shared.sessions.keys().next().value!)
        },
      }),
    ],
  })
}

async function refreshClaudeModels(
  host: Pick<ExtensionHost, 'modelRuntime' | 'notice'>,
  signal?: AbortSignal,
) {
  const refreshed = await host.modelRuntime.refresh({
    allowNetwork: true,
    providers: ['claude-code'],
    signal,
  })
  const error = refreshed.errors.get('claude-code')
  if (error) host.notice(`Claude Code model discovery failed: ${String(error)}`)
  return !error && !refreshed.aborted
}

export const actions = {
  status: implementAction(StatusAction, async (_args, { host, signal }) => {
    signal.throwIfAborted()
    const refreshed = await host.modelRuntime.refresh({ allowNetwork: false, signal })
    if (refreshed.aborted || refreshed.errors.has('claude-code'))
      throw new Error('Claude Code status refresh failed')
    const status = await getClaudeStatus(claudeCodeEnv(), signal)
    if (status.loggedIn) await refreshClaudeModels(host, signal)
    signal.throwIfAborted()
    return {
      available: status.available,
      loggedIn: status.loggedIn,
      subscription: status.subscription,
      plan: status.plan ?? null,
    }
  }),
}
