import { existsSync } from 'node:fs'
import { mkdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { privateModelsStore, projectHome } from '../lib/project-paths.ts'
import type { Source } from '../lib/project-paths.ts'
import { compareExtensions } from '../lib/discovery.ts'
import { acquireLock } from '../lib/lock.ts'
import { identify } from '../lib/process-group.ts'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { FauxProviderHandle } from '@earendil-works/pi-ai/providers/faux'
import { startPiOpenTelemetry } from './pi-opentelemetry.ts'
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent'
import { AgentDoc, createRegistry, defineDoc, Harness } from '@earendil-works/pi-durable'
import type { JsonValue } from '@earendil-works/chord/json'
import type { Context } from '@earendil-works/chord/context'
import { UiState } from '../shared/ui-state.ts'
import { listModels } from './models.ts'
import { guardToolArguments, modelTrace } from './tool-arguments.ts'
import { readFamilies } from '../lib/families-settings.ts'
import { callTrace } from './trace.ts'
import { projectSkills } from './skills.ts'
import { writeProject } from './project.ts'
import { projectName, projectSettings } from '../lib/project-setup.ts'
import { requestSwap } from './supervisor-protocol.ts'
import type { HoldWebForSwap } from './supervisor-protocol.ts'
import { defaultAgent } from '../lib/agents.ts'
import { secretsAuthContext } from '../lib/secrets.ts'
import type {
  ConversationId,
  Cursor,
  EnvTarget,
  Extension,
  HarnessSettings,
  ModelRef,
  Report,
  CompactionPolicy,
  Page,
  Storage,
  SubmissionQuery,
  SubmissionRecord,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { createNodePhotonImages } from '@earendil-works/pi-durable/images/node'
// Pi upstream: @earendil-works/pi-durable@1.10.0 src/storage/sqlite/node.ts — opens the connection as openNodeSqliteStorage does, keeping the DatabaseSync so ultimate.sql can check its statements. Drop when Pi exposes a statement authorizer.
import { NodeSqliteDatabase } from '@earendil-works/pi-durable/storage/sqlite/node'
import { SqliteStorage } from '@earendil-works/pi-durable/storage/sqlite'
import { constants, DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import { createBuild } from './build.ts'
import { backUpBeforeSwap } from './swap-backup.ts'
import { inspectAndMigrateStoreOnOpen, migrateChaptersBeforeOpen } from './migrate-v2.ts'
import type { V2MigrationSummary } from '../lib/v2-migration.ts'
import { spawn } from '../lib/spawn.ts'
import {
  delegatedCore,
  isolateWork,
  lowerWorkPriority,
  workMemoryMax,
  workPriority,
  workSpawn,
} from '../lib/cgroup.ts'
import { applyHttpProxySettings, configureHttpDispatcher } from './http.ts'
import type { ConversationSummary, Notice } from '../shared/protocol.ts'
import { createDrainer } from './drain.ts'

export { context }
export type { DrainOptions, RestartOptions } from './drain.ts'
export { DRAIN_TIMED_OUT, DEFAULT_DRAIN_TIMEOUT_MS } from './drain.ts'

const UiStateBeforeLatestHistory = defineDoc<Record<string, JsonValue>>({
  ...UiState.definition,
  history: 'rewindable',
  fork: 'asOf',
})

export function reportMessage({ error, ...info }: Report): string {
  const parts: string[] = []
  if ('task' in info && info.task)
    parts.push(`task #${info.task.id} (${info.task.kind}) in #${info.task.conversationId}`)
  else if ('conversationId' in info && info.conversationId !== undefined)
    parts.push(`#${info.conversationId}`)
  if ('extension' in info && info.extension) parts.push(`extension ${info.extension}`)
  if (info.kind === 'host_error') parts.push(`host callback ${info.callback}`)
  const reason = 'reason' in info ? ` (${info.reason.replaceAll('_', ' ')})` : ''
  const about = parts.length > 0 ? `: ${parts.join(', ')}` : ''
  return `${info.kind.replaceAll('_', ' ')}${reason}${about}. ${String(error)}`
}

export function compactionProfile(contextWindow: number): Partial<CompactionPolicy> {
  if (contextWindow >= 1_000_000)
    return { reserveTokens: 32768, keepRecentTokens: 60000, backgroundTokens: 131072 }
  if (contextWindow >= 500_000)
    return { reserveTokens: 32768, keepRecentTokens: 40000, backgroundTokens: 65536 }
  return {}
}

const maxNodeTimeoutMs = 2147483647

export function createHarnessSettings(
  settings: SettingsManager,
  contextWindow: (provider: string, modelId: string) => number | undefined,
  extensions: () => Extension[],
): HarnessSettings {
  return {
    get extensions() {
      return extensions()
    },
    get stream() {
      const provider = settings.getProviderRetrySettings()
      const idle = settings.getHttpIdleTimeoutMs()
      return {
        timeoutMs: provider.timeoutMs ?? (idle === 0 ? maxNodeTimeoutMs : idle),
        maxRetryDelayMs: provider.maxRetryDelayMs,
        ...(provider.maxRetries === undefined ? {} : { maxRetries: provider.maxRetries }),
      }
    },
    get compaction() {
      const configured = settings.getSettings().compaction?.modelOverrides ?? {}
      const lazilyResolvedModelOverrides = new Proxy(configured, {
        get(entries, key) {
          if (typeof key !== 'string' || !key.includes('/')) return Reflect.get(entries, key)
          const slash = key.indexOf('/')
          const window = contextWindow(key.slice(0, slash), key.slice(slash + 1)) ?? 0
          return { ...compactionProfile(window), ...entries[key] }
        },
      })
      return { ...settings.getCompactionSettings(), modelOverrides: lazilyResolvedModelOverrides }
    },
    get retry() {
      return settings.getRetrySettings()
    },
    get steeringMode() {
      return settings.getSteeringMode()
    },
    followUpMode: 'all',
  }
}
export interface HostOptions {
  ultimateRoot: string
  projectRoot?: string
  userHome?: string
  home?: string
  faux?: FauxProviderHandle
  report?: (notice: Notice) => void
  conversations?: () => readonly Pick<ConversationSummary, 'id' | 'label' | 'title'>[]
  onDrainChange?: () => void
  swap?: typeof requestSwap
}
const SQL_ROWS = 10_000

const PRAGMA_READS = [
  'table_info',
  'table_xinfo',
  'table_list',
  'index_list',
  'index_info',
  'index_xinfo',
  'foreign_key_list',
]

function keepsTransactionAndConnection(action: number, name: string | null) {
  const pragmaOtherThanRead =
    action === constants.SQLITE_PRAGMA && !PRAGMA_READS.includes(name?.toLowerCase() ?? '')
  return action === constants.SQLITE_TRANSACTION ||
    action === constants.SQLITE_SAVEPOINT ||
    action === constants.SQLITE_ATTACH ||
    action === constants.SQLITE_DETACH ||
    pragmaOtherThanRead
    ? constants.SQLITE_DENY
    : constants.SQLITE_OK
}

export async function prepareHarness(options: HostOptions, holdWebForSwap?: HoldWebForSwap) {
  const { ultimateRoot } = options
  const projectRoot = await realpath(options.projectRoot ?? ultimateRoot)
  const startedOnOwnUserHome = process.env.ULTIMATE_USER_HOME
  const userHome = options.userHome ?? startedOnOwnUserHome ?? homedir()
  const builds = createBuild(ultimateRoot)
  const home = options.home ?? process.env.ULTIMATE_HOME ?? projectHome(projectRoot, userHome)
  await mkdir(home, { recursive: true })
  const database = join(home, 'state.sqlite')
  const runtime = await ModelRuntime.create({
    authContext: secretsAuthContext(userHome),
    ...(startedOnOwnUserHome ? { modelsStorePath: privateModelsStore(userHome) } : {}),
  })
  const settings = SettingsManager.create(projectRoot)
  const otel = await startPiOpenTelemetry(projectRoot).catch((error: unknown) => {
    options.report?.({
      level: 'error',
      message: `OpenTelemetry export is off: ${error instanceof Error ? error.message : String(error)}`,
    })
    return undefined
  })
  applyHttpProxySettings(settings.getGlobalSettings().httpProxy)
  configureHttpDispatcher(settings.getHttpIdleTimeoutMs())
  const registry = createRegistry()
  const extensionOrders = new Map<string, number>()
  const extensionSources = new Map<string, Source>()
  const envs = new Map<string, NodeExecutionEnv>()
  const processHelperExecutionEnv = ({ cwd = projectRoot }: EnvTarget) => {
    let found = envs.get(cwd)
    if (!found) {
      found = new NodeExecutionEnv({ cwd, spawn: workSpawn(spawn) })
      envs.set(cwd, found)
    }
    return found
  }
  const trace = callTrace(join(home, 'trace.sqlite'))
  const modelCalls = modelTrace(trace)
  registry.install(modelCalls.extension)
  const guardedRuntime = guardToolArguments(runtime, modelCalls)
  const contextWindow = (provider: string, modelId: string) =>
    guardedRuntime.getModel(provider, modelId)?.contextWindow
  const { faux } = options
  if (faux) {
    runtime.registerNativeProvider(faux.provider)
    await runtime.refresh({ allowNetwork: false })
  }
  const defaultAgentAfterRegistration = async () => {
    const family = (await readFamilies(userHome, projectRoot)).families.default
    const agent = defaultAgent(await guardedRuntime.getAvailable(), settings, family)
    return faux
      ? { ...agent, model: { provider: faux.getModel().provider, modelId: faux.getModel().id } }
      : agent
  }
  let active:
    | {
        harness: Harness
        root: { id: ConversationId }
        storage: SqliteStorage
        db: NodeSqliteDatabase
        raw: DatabaseSync
      }
    | undefined
  let migrationSummary: V2MigrationSummary | undefined
  const holds = new Set<string>()
  const hold = (reason: string) => {
    holds.add(reason)
    active?.harness.hold()
  }
  const release = (reason: string) => {
    if (!holds.delete(reason)) return
    if (holds.size === 0) active?.harness.release()
  }
  const drainer = createDrainer({
    harness: () => active?.harness,
    conversations: options.conversations ?? (() => []),
    canSwap: () => options.swap !== undefined || process.send !== undefined,
    swap: (approved) => (options.swap ?? requestSwap)(approved, builds.current(), holdWebForSwap),
    onChange: options.onDrainChange,
    hold,
    release,
  })
  return {
    async uiState(caller: Context) {
      if (!active) throw new Error('Harness is not open')
      return (await active.harness.snapshot(UiState, active.root.id, caller)) ?? {}
    },
    scanSubmissions(
      query: SubmissionQuery,
      limit: number,
      cursor: Cursor | undefined,
      caller: Context,
    ): Promise<Page<SubmissionRecord, Cursor>> {
      if (!active) throw new Error('Harness is not open')
      return active.storage.scanSubmissions(query, limit, cursor, caller)
    },
    sql(statements: [string, SQLInputValue[]][]) {
      if (!active) throw new Error('Harness is not open')
      const { raw } = active
      return active.db.transaction(async () => {
        raw.setAuthorizer(keepsTransactionAndConnection)
        try {
          return statements.map(([query, params]) => {
            const statement = raw.prepare(query)
            if (query.slice(statement.sourceSQL.length).trim())
              throw new Error('One statement per query; pass [[query, params], …] for several')
            const rows = []
            for (const row of statement.iterate(...params)) {
              if (rows.length === SQL_ROWS)
                throw new Error(`More than ${SQL_ROWS} rows; add a LIMIT`)
              rows.push(row)
            }
            return rows
          })
        } finally {
          raw.setAuthorizer(null)
        }
      })
    },
    eventStorage(): Pick<Storage, 'findDocument' | 'document' | 'scanEntries'> {
      if (!active) throw new Error('Harness is not open')
      return active.storage
    },
    models: async () => (await listModels(guardedRuntime)).models,
    model: (ref: ModelRef) => guardedRuntime.getModel(ref.provider, ref.modelId),
    skills: (cwd: string) => projectSkills({ ultimateRoot, projectRoot, userHome }, cwd).skills,
    hold,
    release,
    v2Migration: () => migrationSummary,
    draining: drainer.current,
    restart: drainer.restart,
    images: await createNodePhotonImages(),
    ultimateRoot,
    projectRoot,
    userHome,
    builds,
    build: builds.current,
    home,
    database,
    callTrace: trace,
    closeTelemetry: async () => {
      await otel?.close()
    },
    modelRuntime: guardedRuntime,
    settings,
    registry,
    extensionOrders,
    extensionSources,
    faux,
    async open(resume = true, swappedIn = false) {
      const core = delegatedCore()
      if (core) await isolateWork(core, () => workMemoryMax(projectRoot, userHome))
      if (process.platform === 'linux' && process.env.ULTIMATE_SUPERVISED === '1')
        await lowerWorkPriority(await workPriority(projectRoot, userHome))
      const coreStartForStaleOwnerCheck = identify(process.pid)
      if (!coreStartForStaleOwnerCheck)
        throw new Error(`Cannot identify Ultimate core pid ${process.pid}`)
      const owner = await acquireLock(
        join(home, 'storage.lock'),
        { pid: process.pid, coreStart: coreStartForStaleOwnerCheck },
        process.env.ULTIMATE_SUPERVISED === '1' ? 10000 : 0,
      )
      let harness: Harness | undefined
      let storage: SqliteStorage | undefined
      let db: NodeSqliteDatabase | undefined
      let raw: DatabaseSync | undefined
      try {
        const resetOrRestoreIncomplete = existsSync(join(home, 'reset.json'))
        if (resetOrRestoreIncomplete)
          throw new Error(
            `A reset or restore of ${home} was interrupted; rerun pnpm reset or pnpm restore`,
          )
        await writeProject(
          home,
          projectRoot,
          projectName(projectRoot, await projectSettings(projectRoot, userHome)),
        )
        await migrateChaptersBeforeOpen(home)
        if (swappedIn) await backUpBeforeSwap(home, database)
        raw = new DatabaseSync(database, { timeout: 5000 })
        db = new NodeSqliteDatabase(raw)
        await db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
        storage = await SqliteStorage.open(db)
        harness = await Harness.open(
          storage,
          {
            models: guardedRuntime,
            registry,
            settings: createHarnessSettings(settings, contextWindow, () =>
              registry
                .snapshot()
                .installed()
                .toSorted((a, b) =>
                  compareExtensions(
                    {
                      name: a.name,
                      source: extensionSources.get(a.name) ?? 'builtin',
                      order: extensionOrders.get(a.name),
                    },
                    {
                      name: b.name,
                      source: extensionSources.get(b.name) ?? 'builtin',
                      order: extensionOrders.get(b.name),
                    },
                  ),
                ),
            ),
            env: processHelperExecutionEnv,
            telemetry: otel?.context,
            onReport: (report) =>
              options.report?.({ level: 'error', message: reportMessage(report) }),
            conversationCreated: async (tx, conversation) => {
              if (conversation.parent)
                await tx.retireDoc(UiStateBeforeLatestHistory, conversation.id)
            },
          },
          context,
        )
        const currentDefaultRootAgent = await defaultAgentAfterRegistration()
        const root = await harness.root(context, { agent: { cwd: projectRoot } })
        const storedUi = await storage.findDocument(
          {
            kind: UiState.definition.kind,
            scope: { kind: 'conversation', conversationId: root.id },
          },
          'current',
          context,
        )
        await root.commit(async (tx) => {
          if (storedUi?.history === 'rewindable') {
            const value = { ...(await tx.doc(UiStateBeforeLatestHistory, root.id)) }
            await tx.retireDoc(UiStateBeforeLatestHistory, root.id)
            Object.assign(await tx.doc(UiState, root.id), value)
          } else await tx.doc(UiState, root.id)
          Object.assign(await tx.doc(AgentDoc, root.id), currentDefaultRootAgent)
        }, context)
        migrationSummary = await inspectAndMigrateStoreOnOpen(
          home,
          storage,
          harness,
          root.id,
          context,
        )
        active = { harness, root, storage, db, raw }
        const openedHarness = harness
        if (holds.size > 0) openedHarness.hold()
        if (resume) openedHarness.resume()
        return {
          harness: openedHarness,
          root,
          async close() {
            active = undefined
            migrationSummary = undefined
            await openedHarness.close(context)
            for (const execution of envs.values()) await execution.cleanup(context)
            envs.clear()
            await owner.close()
          },
        }
      } catch (error) {
        active = undefined
        migrationSummary = undefined
        try {
          if (harness) await harness.close(context)
          else if (storage) await storage.close(context)
          else if (raw?.isOpen) raw.close()
        } finally {
          await owner.close()
        }
        throw error
      }
    },
  }
}
export type PreparedHost = Awaited<ReturnType<typeof prepareHarness>>
export type OpenHost = Awaited<ReturnType<PreparedHost['open']>>
