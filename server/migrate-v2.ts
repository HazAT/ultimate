import { constants, existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Context } from '@earendil-works/chord/context'
import type {
  ConversationId,
  Cursor,
  Harness,
  JsonObject,
  Storage,
  TaskId,
  TaskRecord,
} from '@earendil-works/pi-durable'
import type { JsonValue } from '@earendil-works/chord/json'
import { copyCheckpointed, vacuum } from '../lib/database-files.ts'
import { readJson, writeJson } from '../lib/json-file.ts'
import { UiState } from '../shared/ui-state.ts'
import {
  clearV2MigrationMarker,
  DELETED_MAIN_TASK_KINDS,
  isRemovedLegacyAutomation,
  V2_MIGRATION_DOC_KIND,
  V2_MIGRATION_MARKER,
  type AbortedLegacyTask,
  type ChapterMigrationInfo,
  type V2MigrationSummary,
} from '../lib/v2-migration.ts'

export const FIRST_CHAPTER = 'the-beginning'
export const CHAPTERS_FILE = 'chapters.json'
export const PENDING_CHAPTER_FILE = 'pending-chapter.json'
export const CHAPTERS_DIR = 'chapters'
export { clearV2MigrationMarker, V2_MIGRATION_DOC_KIND, V2_MIGRATION_MARKER }

const CHAPTER_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const DB_SUFFIXES = ['', '-wal', '-shm'] as const
const NON_TERMINAL_TASK_STATUSES = [
  'pending',
  'running',
  'sleeping',
  'waiting',
  'completing',
] as const
const CLOSED_PLAN_STATUSES = new Set(['done', 'closed', 'canceled', 'cancelled'])

type StoredChapters = {
  active: string
  chapters: { name: string; createdAt?: number }[]
}

type PendingMarker = Partial<V2MigrationSummary>

function parseChaptersFile(raw: string, path: string): StoredChapters {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(
      `Cannot migrate chapters: ${path} is not valid JSON (${error instanceof Error ? error.message : String(error)}). Fix or restore ${path} from backup before starting Ultimate; original files were left untouched.`,
      { cause: error },
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(
      `Cannot migrate chapters: ${path} must be a JSON object with active and chapters. Original files were left untouched.`,
    )
  const { active, chapters } = parsed as { active?: unknown; chapters?: unknown }
  if (typeof active !== 'string' || !CHAPTER_NAME.test(active))
    throw new Error(
      `Cannot migrate chapters: ${path} has an invalid active chapter name ${JSON.stringify(active)}. Refusing to fall back to chapter 1; fix ${path} before starting Ultimate.`,
    )
  if (
    !Array.isArray(chapters) ||
    chapters.length === 0 ||
    !chapters.every(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { name?: unknown }).name === 'string' &&
        CHAPTER_NAME.test((entry as { name: string }).name),
    )
  )
    throw new Error(
      `Cannot migrate chapters: ${path} has an invalid chapters list. Refusing to fall back to chapter 1; original files were left untouched.`,
    )
  const listed = chapters as { name: string; createdAt?: number }[]
  if (!listed.some((entry) => entry.name === active))
    throw new Error(
      `Cannot migrate chapters: active chapter "${active}" is not listed in ${path}. Refusing to fall back to chapter 1; original files were left untouched.`,
    )
  return { active, chapters: listed }
}

function verifyUltimateDatabase(file: string, label: string) {
  if (!existsSync(file))
    throw new Error(
      `Cannot migrate chapters: ${label} (${file}) is missing. Refusing to fall back to chapter 1; restore from backup or fix ${CHAPTERS_FILE} before starting Ultimate.`,
    )
  if (statSync(file).size === 0)
    throw new Error(
      `Cannot migrate chapters: ${label} (${file}) is empty. Refusing to fall back to chapter 1; restore from backup before starting Ultimate.`,
    )
  let hasConversations: unknown
  let integrity: Record<string, unknown>[]
  try {
    using db = new DatabaseSync(file, { readOnly: true })
    hasConversations = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversations'")
      .get()
    integrity = db.prepare('PRAGMA quick_check').all()
  } catch (error) {
    throw new Error(
      `Cannot migrate chapters: ${label} (${file}) is not readable as SQLite (${error instanceof Error ? error.message : String(error)}). Original files were left untouched.`,
      { cause: error },
    )
  }
  if (!hasConversations)
    throw new Error(
      `Cannot migrate chapters: ${label} (${file}) is missing the conversations table. Refusing to migrate; original files were left untouched.`,
    )
  if (integrity.length !== 1 || integrity[0]?.quick_check !== 'ok')
    throw new Error(
      `Cannot migrate chapters: ${label} (${file}) failed SQLite integrity check (${integrity.map((row) => (typeof row.quick_check === 'string' ? row.quick_check : 'error')).join('; ')}). Refusing to migrate; original files were left untouched.`,
    )
}

async function copyDatabaseFiles(from: string, to: string) {
  for (const suffix of DB_SUFFIXES) {
    const source = from + suffix
    if (existsSync(source)) await copyFile(source, to + suffix, constants.COPYFILE_FICLONE)
  }
}

async function copyTree(from: string, to: string) {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) await copyTree(source, target)
    else await copyFile(source, target, constants.COPYFILE_FICLONE)
  }
}

async function stageCleanDatabase(from: string, staging: string) {
  await rm(staging, { force: true })
  if (!(await copyCheckpointed(from, staging))) await vacuum(from, staging)
}

async function installStagedDatabase(staging: string, target: string) {
  await rm(target + '-wal', { force: true })
  await rm(target + '-shm', { force: true })
  await rename(staging, target)
}

async function removeDatabaseFiles(target: string) {
  for (const suffix of DB_SUFFIXES) await rm(target + suffix, { force: true })
}

function backupFolderName(backupsRoot: string, now: Date) {
  const iso = now
    .toISOString()
    .replaceAll(':', '-')
    .replace(/\.\d+Z$/, 'Z')
  const base = `pre-v2-${iso}`
  return existsSync(join(backupsRoot, base)) ? `${base}-${now.getTime()}` : base
}

export async function migrateChaptersBeforeOpen(
  home: string,
  now = new Date(),
): Promise<ChapterMigrationInfo | undefined> {
  const chaptersFile = join(home, CHAPTERS_FILE)
  const pendingFile = join(home, PENDING_CHAPTER_FILE)
  const chaptersDir = join(home, CHAPTERS_DIR)
  const markerFile = join(home, V2_MIGRATION_MARKER)

  if (existsSync(pendingFile))
    throw new Error(
      `Cannot migrate ${home} to v2 while ${PENDING_CHAPTER_FILE} exists (a chapter switch was pending). Inspect or remove ${pendingFile} after confirming which chapter should remain active, then restart Ultimate.`,
    )

  if (!existsSync(chaptersFile)) {
    if (!existsSync(chaptersDir)) return undefined
    const marker = await readJson<PendingMarker | undefined>(markerFile, undefined)
    const completedBackup =
      marker?.chapters?.backup &&
      existsSync(join(home, 'backups', marker.chapters.backup, 'manifest.json'))
    if (completedBackup) {
      await rm(chaptersDir, { recursive: true, force: true })
      return marker.chapters
    }
    throw new Error(
      `Cannot migrate ${home} to v2: found ${chaptersDir} without ${chaptersFile}. Refusing to fall back to chapter 1; restore ${CHAPTERS_FILE} or move the intended chapter database into ${home} after backing up.`,
    )
  }

  const stored = parseChaptersFile(await readFile(chaptersFile, 'utf8'), chaptersFile)
  const { active, chapters } = stored
  const activeDir = active === FIRST_CHAPTER ? home : join(chaptersDir, active)
  const activeDb = join(activeDir, 'state.sqlite')
  const activeTrace = join(activeDir, 'trace.sqlite')

  verifyUltimateDatabase(activeDb, `Active chapter "${active}" database`)

  const stagedState = join(home, 'state.sqlite.v2-migrating')
  const stagedTrace = join(home, 'trace.sqlite.v2-migrating')
  await rm(stagedState, { force: true })
  await rm(stagedTrace, { force: true })

  const backupsRoot = join(home, 'backups')
  await mkdir(backupsRoot, { recursive: true })
  const backupName = backupFolderName(backupsRoot, now)
  const tempBackup = join(backupsRoot, `.${backupName}.${process.pid}.tmp`)
  const finalBackup = join(backupsRoot, backupName)
  const migratedAt = now.toISOString()
  const chapterNames = chapters.map((entry) => entry.name)
  const movedDatabase = active !== FIRST_CHAPTER
  const hasActiveTrace = movedDatabase && existsSync(activeTrace) && statSync(activeTrace).size > 0

  await rm(tempBackup, { recursive: true, force: true })
  await mkdir(tempBackup, { recursive: true })
  try {
    await copyFile(chaptersFile, join(tempBackup, CHAPTERS_FILE), constants.COPYFILE_FICLONE)
    await copyDatabaseFiles(join(home, 'state.sqlite'), join(tempBackup, 'state.sqlite'))
    await copyDatabaseFiles(join(home, 'trace.sqlite'), join(tempBackup, 'trace.sqlite'))
    if (existsSync(chaptersDir)) await copyTree(chaptersDir, join(tempBackup, CHAPTERS_DIR))
    await writeJson(join(tempBackup, 'manifest.json'), {
      migratedAt,
      activeChapter: active,
      chapters: chapterNames,
      home,
      movedDatabase,
      movedTrace: hasActiveTrace,
    })
    await rename(tempBackup, finalBackup)
  } catch (error) {
    await rm(tempBackup, { recursive: true, force: true })
    throw error
  }

  if (movedDatabase) {
    try {
      await stageCleanDatabase(activeDb, stagedState)
      verifyUltimateDatabase(stagedState, `Staged active chapter "${active}" database`)
      if (hasActiveTrace) await stageCleanDatabase(activeTrace, stagedTrace)
      await installStagedDatabase(stagedState, join(home, 'state.sqlite'))
      if (hasActiveTrace) await installStagedDatabase(stagedTrace, join(home, 'trace.sqlite'))
      else await removeDatabaseFiles(join(home, 'trace.sqlite'))
    } catch (error) {
      await rm(stagedState, { force: true })
      await rm(stagedTrace, { force: true })
      throw error
    }
  }

  const info: ChapterMigrationInfo = {
    activeChapter: active,
    chapters: chapterNames,
    backup: backupName,
    migratedAt,
  }
  await writeJson(markerFile, { chapters: info } satisfies PendingMarker)
  await rm(chaptersFile)
  await rm(chaptersDir, { recursive: true, force: true })
  return info
}

function hasOpenPlanEpic(value: JsonObject): boolean {
  const epics = value.epics
  if (!epics || typeof epics !== 'object' || Array.isArray(epics)) return false
  return Object.values(epics as Record<string, unknown>).some((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    const epic = entry as { status?: unknown; tasks?: Record<string, { status?: unknown }> }
    if (typeof epic.status === 'string' && !CLOSED_PLAN_STATUSES.has(epic.status)) return true
    if (epic.tasks && typeof epic.tasks === 'object')
      return Object.values(epic.tasks).some(
        (task) => typeof task?.status === 'string' && !CLOSED_PLAN_STATUSES.has(task.status),
      )
    return false
  })
}

async function concludedConversationIds(
  storage: Pick<Storage, 'findDocument' | 'document'>,
  rootId: ConversationId,
  context: Context,
): Promise<Set<number>> {
  const record = await storage.findDocument(
    { kind: UiState.definition.kind, scope: { kind: 'conversation', conversationId: rootId } },
    'current',
    context,
  )
  if (!record) return new Set()
  const stored = await storage.document(record.id, 'current', context)
  const ids = stored?.value['ext.conversations.concluded']
  return new Set(Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [])
}

async function findOpenPlanConversations(
  storage: Pick<Storage, 'scanConversations' | 'findDocument' | 'document'>,
  rootId: ConversationId,
  context: Context,
): Promise<number[]> {
  const concluded = await concludedConversationIds(storage, rootId, context)
  const owners = new Map<number, number>()
  const isConcluded = (id: number) => {
    for (let at: number | undefined = id; at !== undefined; at = owners.get(at))
      if (concluded.has(at)) return true
    return false
  }
  const open: number[] = []
  let cursor: Cursor | undefined
  do {
    const page = await storage.scanConversations({}, 256, cursor, context)
    for (const conversation of page.items) {
      const id = Number(conversation.id)
      if (conversation.owner) owners.set(id, Number(conversation.owner.conversationId))
      if (isConcluded(id)) continue
      const record = await storage.findDocument(
        {
          kind: 'ultimate.plan',
          scope: { kind: 'conversation', conversationId: conversation.id },
        },
        'current',
        context,
      )
      if (!record) continue
      const stored = await storage.document(record.id, 'current', context)
      if (stored && hasOpenPlanEpic(stored.value)) open.push(id)
    }
    cursor = page.next
  } while (cursor)
  return open
}

async function scanNonTerminalTasks(
  storage: Pick<Storage, 'scanTasks'>,
  context: Context,
): Promise<TaskRecord<JsonValue, JsonValue, JsonValue>[]> {
  const tasks: TaskRecord<JsonValue, JsonValue, JsonValue>[] = []
  for (const status of NON_TERMINAL_TASK_STATUSES) {
    let cursor: Cursor | undefined
    do {
      const page = await storage.scanTasks({ status }, 256, cursor, context)
      tasks.push(...page.items)
      cursor = page.next
    } while (cursor)
  }
  return tasks
}

async function ownersOfSurvivingTasks(
  liveTasks: readonly TaskRecord<JsonValue, JsonValue, JsonValue>[],
  storage: Pick<Storage, 'conversation'>,
  context: Context,
): Promise<Set<number>> {
  const byId = new Map(liveTasks.map((task) => [Number(task.id), task]))
  const conversationOwners = new Map<ConversationId, TaskId | undefined>()
  const parentOf = async (
    task: TaskRecord<JsonValue, JsonValue, JsonValue>,
  ): Promise<TaskId | undefined> => {
    if (task.owner !== undefined) return task.owner
    if (task.background) return undefined
    if (!conversationOwners.has(task.conversationId)) {
      const conversation = await storage.conversation(task.conversationId, context)
      conversationOwners.set(task.conversationId, conversation?.owner?.taskId)
    }
    return conversationOwners.get(task.conversationId)
  }
  const protectedOwners = new Set<number>()
  for (const task of liveTasks) {
    if (DELETED_MAIN_TASK_KINDS.has(task.kind)) continue
    let current: TaskRecord<JsonValue, JsonValue, JsonValue> | undefined = task
    while (current) {
      const ownerId = await parentOf(current)
      if (ownerId === undefined || protectedOwners.has(Number(ownerId))) break
      protectedOwners.add(Number(ownerId))
      current = byId.get(Number(ownerId))
    }
  }
  return protectedOwners
}

function dedupeAbortedTasks(tasks: AbortedLegacyTask[]): AbortedLegacyTask[] {
  const seen = new Map<number, AbortedLegacyTask>()
  for (const task of tasks) seen.set(task.id, task)
  return [...seen.values()].toSorted((a, b) => a.id - b.id)
}

export async function inspectAndMigrateStoreOnOpen(
  home: string,
  storage: Pick<
    Storage,
    'findDocument' | 'document' | 'scanTasks' | 'scanConversations' | 'conversation'
  >,
  harness: Pick<Harness, 'abortTask'>,
  rootId: ConversationId,
  context: Context,
): Promise<V2MigrationSummary | undefined> {
  const recordedDoc = await storage.findDocument(
    {
      kind: V2_MIGRATION_DOC_KIND,
      scope: { kind: 'conversation', conversationId: rootId },
    },
    'current',
    context,
  )
  const recorded = recordedDoc
    ? (await storage.document(recordedDoc.id, 'current', context))?.value.recorded === true
    : false
  if (recorded) {
    await clearV2MigrationMarker(home)
    return undefined
  }

  const markerFile = join(home, V2_MIGRATION_MARKER)
  const marker = await readJson<PendingMarker | undefined>(markerFile, undefined)

  const todosRecord = await storage.findDocument(
    { kind: 'todos', scope: { kind: 'conversation', conversationId: rootId } },
    'current',
    context,
  )
  const todosStored = todosRecord
    ? await storage.document(todosRecord.id, 'current', context)
    : undefined
  const todosMigrated = todosStored?.version === 1

  const automationsRecord = await storage.findDocument(
    { kind: 'ultimate.automations', scope: { kind: 'session' } },
    'current',
    context,
  )
  const automationsStored = automationsRecord
    ? await storage.document(automationsRecord.id, 'current', context)
    : undefined
  const automationsMap =
    (automationsStored?.value.automations as Record<string, Record<string, unknown>> | undefined) ??
    {}
  const droppedAutomations = Object.values(automationsMap)
    .filter(isRemovedLegacyAutomation)
    .map((entry) =>
      `${typeof entry.id === 'string' ? entry.id : ''} ${typeof entry.name === 'string' ? entry.name : ''}`.trim(),
    )

  const liveTasks = await scanNonTerminalTasks(storage, context)
  const deliveryTasksMigrated = liveTasks.filter(
    (task) => task.kind === 'ultimate.automation-delivery' && task.version === 1,
  ).length
  const protectedOwners = await ownersOfSurvivingTasks(liveTasks, storage, context)
  const orphanTasks = liveTasks
    .filter(
      (task) => DELETED_MAIN_TASK_KINDS.has(task.kind) && !protectedOwners.has(Number(task.id)),
    )
    .toSorted((a, b) => Number(b.id) - Number(a.id))
  const plannedAbortedTasks: AbortedLegacyTask[] = orphanTasks.map((task) => ({
    id: Number(task.id),
    kind: task.kind,
  }))

  const chapters = marker?.chapters
  const mergedTodosMigrated = Boolean(todosMigrated || marker?.todosMigrated)
  const mergedDropped = [...new Set([...(marker?.droppedAutomations ?? []), ...droppedAutomations])]
  const mergedDelivery = Math.max(deliveryTasksMigrated, marker?.deliveryTasksMigrated ?? 0)
  const mergedAborted = dedupeAbortedTasks([
    ...(marker?.abortedTasks ?? []),
    ...plannedAbortedTasks,
  ])

  const migrated = Boolean(
    chapters ||
    mergedTodosMigrated ||
    mergedDropped.length > 0 ||
    mergedDelivery > 0 ||
    mergedAborted.length > 0,
  )
  if (!migrated) return undefined

  const openPlanConversations = await findOpenPlanConversations(storage, rootId, context)
  const summary: V2MigrationSummary = {
    ...(chapters ? { chapters } : {}),
    ...(mergedTodosMigrated ? { todosMigrated: true } : {}),
    droppedAutomations: mergedDropped,
    ...(mergedDelivery > 0 ? { deliveryTasksMigrated: mergedDelivery } : {}),
    abortedTasks: mergedAborted,
    openPlans: openPlanConversations.length,
    ...(openPlanConversations.length > 0 ? { openPlanConversations } : {}),
  }
  await writeJson(markerFile, summary)
  for (const task of orphanTasks) await harness.abortTask(task.id, context)
  return summary
}
