import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fauxProvider, fauxAssistantMessage, fauxText } from '@earendil-works/pi-ai/providers/faux'
import { configure, defineDoc, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject, TaskId } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { afterEach, describe, expect, it } from 'vitest'
import { context, prepareHarness } from '../server/harness.ts'
import type { OpenHost } from '../server/harness.ts'
import { Metadata } from '../server/metadata.ts'
import { UiState } from '../shared/ui-state.ts'
import { isRemovedLegacyAutomation } from '../lib/v2-migration.ts'
import {
  CHAPTERS_DIR,
  CHAPTERS_FILE,
  migrateChaptersBeforeOpen,
  PENDING_CHAPTER_FILE,
  V2_MIGRATION_MARKER,
} from '../server/migrate-v2.ts'
import inboxExtension, { Inbox, V2MigrationRecorded } from '../extensions/inbox/server.ts'
import automationsExtension, { Automations } from '../extensions/automations/server.ts'
import { Standing } from '../extensions/subagents/api.ts'
import type { SubagentsService } from '../extensions/subagents/api.ts'
import { Workspaces } from '../extensions/workspaces/workspaces.ts'
import { apis, eventHost, openers, temp, until } from './helpers.ts'

const openHosts: OpenHost[] = []
const lifecycles: ReturnType<typeof openers>[] = []

afterEach(async () => {
  for (const lifecycle of lifecycles.splice(0)) await lifecycle.close()
  for (const host of openHosts.splice(0)) await host.close()
})

const LegacyTodosV1 = defineDoc<{
  next: number
  items: { id: number; text: string; owner: 'user' | 'ultimate'; at: number }[]
}>({
  kind: 'todos',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
})

const LegacyPlanDoc = defineDoc<{
  next: number
  epics: Record<
    string,
    { key: string; title: string; status: string; tasks: Record<string, { status: string }> }
  >
}>({
  kind: 'ultimate.plan',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, epics: {} }),
})

const LegacyDreamDoc = defineDoc<{ next?: number }>({
  kind: 'dream.next',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

const legacyTask = (name: string) =>
  defineTask<JsonObject, { phase: 'wait' }, null>({
    name,
    version: 1,
    initial: () => ({ phase: 'wait' }),
    phases: {
      wait: (_task, runtime, ctx) =>
        runtime.sleepUntil(Date.now() + 3_600_000, { phase: 'wait' }, ctx),
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })

const LegacyDeliveryV1 = defineTask<JsonObject, { phase: 'deliver' }, null>({
  name: 'ultimate.automation-delivery',
  version: 1,
  initial: () => ({ phase: 'deliver' }),
  phases: {
    deliver: (_task, runtime, ctx) =>
      runtime.sleepUntil(Date.now() + 3_600_000, { phase: 'deliver' }, ctx),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})

async function createMinimalUltimateDb(database: string, note: string) {
  const storage = await openNodeSqliteStorage(database)
  await storage.close(context)
  const root = await temp('ultimate-seed-')
  const prepared = await prepareHarness({
    ultimateRoot: root,
    userHome: root,
    home: root,
    faux: fauxProvider(),
  })
  await copyFile(database, join(root, 'state.sqlite'))
  const opened = await prepared.open(false)
  await opened.harness.commit(async (tx) => {
    await tx.appendEntry(ROOT_CONVERSATION_ID, {
      kind: 'test.marker',
      data: { note },
    })
  }, context)
  await opened.close()
  await copyFile(join(root, 'state.sqlite'), database)
}

async function createUncheckpointedChapterDb(
  targetDb: string,
  seed: (opened: OpenHost) => Promise<void>,
) {
  const scratch = await temp('ultimate-wal-seed-')
  const prepared = await prepareHarness({
    ultimateRoot: scratch,
    userHome: scratch,
    home: scratch,
    faux: fauxProvider(),
  })
  const opened = await prepared.open(false)
  await seed(opened)
  await opened.close()

  // Reopen with WAL autocheckpoint disabled and copy all three files while the writer holds uncommitted WAL frames.
  const source = join(scratch, 'state.sqlite')
  const raw = new DatabaseSync(source)
  try {
    raw.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;')
    raw.exec('CREATE TABLE IF NOT EXISTS wal_probe (tag TEXT)')
    raw.prepare('INSERT INTO wal_probe VALUES (?)').run('uncommitted-wal-frame')
    expect(existsSync(source + '-wal')).toBe(true)
    expect(statSync(source + '-wal').size).toBeGreaterThan(0)
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(source + suffix)) await copyFile(source + suffix, targetDb + suffix)
    }
  } finally {
    raw.close()
  }
}

function createUncheckpointedTraceDb(targetTrace: string, tag: string) {
  const raw = new DatabaseSync(targetTrace)
  try {
    raw.exec(
      'PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE calls (id TEXT PRIMARY KEY);',
    )
    raw.prepare('INSERT INTO calls VALUES (?)').run(tag)
    expect(existsSync(targetTrace + '-wal')).toBe(true)
    expect(statSync(targetTrace + '-wal').size).toBeGreaterThan(0)
    // Snapshot while open so WAL frames remain uncheckpointed on disk after closing.
    const snap = targetTrace + '.snap'
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(targetTrace + suffix)) {
        const buf = new DatabaseSync(targetTrace, { readOnly: true })
        buf.close()
      }
    }
    return { raw, snap }
  } catch (error) {
    raw.close()
    throw error
  }
}

async function openWithExtensions(home: string) {
  const root = await temp('ultimate-v2-host-')
  const userHome = await temp('ultimate-v2-user-')
  const faux = fauxProvider()
  faux.setResponses([() => fauxAssistantMessage([fauxText('OK')])])
  const prepared = await prepareHarness({
    ultimateRoot: root,
    userHome,
    home,
    faux,
  })
  let opened!: OpenHost
  const notices: string[] = []
  const provided = new Map<string, unknown>()
  const resources = new Map<string, unknown>()
  const lifecycle = openers()
  lifecycles.push(lifecycle)
  const host = {
    ...prepared,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    ...eventHost(() => opened.harness, 'test'),
    onOpen: lifecycle.onOpen,
    notice: (message: string) => void notices.push(message),
    onClose: () => {},
    projectSetup: async () => ({ decision: false }),
    projectSettings: async () => ({}),
    harness: () => opened.harness,
    metadata: Metadata,
    ...apis(provided),
  }
  provided.set('subagents', {
    residents: async () => [{ name: 'ultimate', description: '' }],
    standing: async () => ROOT_CONVERSATION_ID,
  } satisfies Partial<SubagentsService>)
  provided.set('workspaces', { doc: Workspaces })
  prepared.registry.install(inboxExtension(host as never))
  prepared.registry.install(automationsExtension(host as never))

  const start = async (resume = true) => {
    opened = await prepared.open(false)
    openHosts.push(opened)
    await lifecycle.open()
    if (resume) opened.harness.resume()
    return opened
  }
  const stop = async () => {
    await lifecycle.close()
    const index = openHosts.indexOf(opened)
    if (index !== -1) openHosts.splice(index, 1)
    await opened.close()
  }
  await start()
  return {
    prepared,
    notices,
    get opened() {
      return opened
    },
    start,
    stop,
  }
}

describe('main -> v2 migration', () => {
  it('backs up a multi-chapter home, promotes the active chapter with WAL/SHM intact, writes one Inbox to-do, and is idempotent on restart', async () => {
    const home = await temp('ultimate-multi-chapter-')
    await createMinimalUltimateDb(join(home, 'state.sqlite'), 'chapter-1-only')
    // Leave a root WAL/SHM from chapter 1 to prove it is never mixed into chapter 2.
    await writeFile(join(home, 'state.sqlite-wal'), 'stale-chapter-1-wal')
    await writeFile(join(home, 'state.sqlite-shm'), 'stale-chapter-1-shm')

    const chapter2Dir = join(home, CHAPTERS_DIR, 'second-chapter')
    await mkdir(chapter2Dir, { recursive: true })
    let keepWarmTaskId!: TaskId
    await createUncheckpointedChapterDb(join(chapter2Dir, 'state.sqlite'), async (opened) => {
      await opened.harness.commit(async (tx) => {
        await tx.appendEntry(ROOT_CONVERSATION_ID, {
          kind: 'test.marker',
          data: { note: 'chapter-2-active' },
        })
        const todos = await tx.doc(LegacyTodosV1, ROOT_CONVERSATION_ID)
        todos.items.push({ id: todos.next++, text: 'Carry from chapter 2', owner: 'user', at: 1 })
        keepWarmTaskId = await tx.createTask(
          legacyTask('keep-warm.ping'),
          {},
          {
            ownership: { kind: 'conversation' },
            conversationId: ROOT_CONVERSATION_ID,
            background: true,
          },
        )
      }, context)
    })

    // Also create chapter 2 trace.sqlite with uncheckpointed WAL frames.
    const traceScratch = await temp('ultimate-trace-scratch-')
    const { raw: traceRaw } = createUncheckpointedTraceDb(
      join(traceScratch, 'trace.sqlite'),
      'chapter-2-trace-wal',
    )
    try {
      for (const suffix of ['', '-wal', '-shm']) {
        if (existsSync(join(traceScratch, 'trace.sqlite' + suffix))) {
          await copyFile(
            join(traceScratch, 'trace.sqlite' + suffix),
            join(chapter2Dir, 'trace.sqlite' + suffix),
          )
        }
      }
    } finally {
      traceRaw.close()
    }

    await writeFile(
      join(home, CHAPTERS_FILE),
      JSON.stringify({
        active: 'second-chapter',
        chapters: [{ name: 'the-beginning' }, { name: 'second-chapter', createdAt: 123 }],
      }),
    )

    const run = await openWithExtensions(home)

    // Old chapter layout retired and backup created before promotion.
    expect(existsSync(join(home, CHAPTERS_FILE))).toBe(false)
    expect(existsSync(join(home, CHAPTERS_DIR))).toBe(false)
    expect(existsSync(join(home, V2_MIGRATION_MARKER))).toBe(false)

    const backups = await readdir(join(home, 'backups'))
    expect(backups).toHaveLength(1)
    expect(backups[0]).toMatch(/^pre-v2-/)
    const backupDir = join(home, 'backups', backups[0])
    expect(existsSync(join(backupDir, CHAPTERS_FILE))).toBe(true)
    expect(existsSync(join(backupDir, 'state.sqlite'))).toBe(true)
    expect(existsSync(join(backupDir, CHAPTERS_DIR, 'second-chapter', 'state.sqlite'))).toBe(true)
    expect(existsSync(join(backupDir, CHAPTERS_DIR, 'second-chapter', 'state.sqlite-wal'))).toBe(
      true,
    )
    const manifest = JSON.parse(await readFile(join(backupDir, 'manifest.json'), 'utf8'))
    expect(manifest).toMatchObject({
      activeChapter: 'second-chapter',
      chapters: ['the-beginning', 'second-chapter'],
      movedDatabase: true,
      movedTrace: true,
    })

    // Promoted DB has chapter 2's committed entries AND its uncommitted WAL table row.
    const rootContext = await run.opened.root.context(context)
    const markers = rootContext.entries.filter((entry) => entry.kind === 'test.marker')
    expect(markers.map((entry) => entry.data)).toEqual([{ note: 'chapter-2-active' }])
    using promotedRaw = new DatabaseSync(join(home, 'state.sqlite'), { readOnly: true })
    expect(promotedRaw.prepare('SELECT tag FROM wal_probe').all()).toEqual([
      { tag: 'uncommitted-wal-frame' },
    ])
    using promotedTrace = new DatabaseSync(join(home, 'trace.sqlite'), { readOnly: true })
    expect(promotedTrace.prepare('SELECT id FROM calls').all()).toEqual([
      { id: 'chapter-2-trace-wal' },
    ])

    // Orphan keep-warm.ping task settled as orphaned.
    const orphanState = await run.opened.harness.commit((tx) => tx.task(keepWarmTaskId), context)
    expect(orphanState?.state).toEqual({
      status: 'terminal',
      outcome: { status: 'orphaned', reason: 'missing_task' },
    })

    // Inbox upgraded from v1 to v2 with original item + exactly one migration to-do for @ultimate.
    const inbox = await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(2)
    expect(inbox?.items[0]).toMatchObject({
      id: 1,
      kind: 'todo',
      text: 'Carry from chapter 2',
      owner: 'user',
    })
    expect(inbox?.items[1]).toMatchObject({
      id: 2,
      kind: 'todo',
      owner: 'ultimate',
    })
    expect(inbox?.items[1].text).toContain('promoted chapter second-chapter')
    expect(inbox?.items[1].text).toContain('migrate-to-v2')
    expect(inbox?.items[1].text.length).toBeLessThanOrEqual(300)

    const recorded = await run.opened.harness.snapshot(
      V2MigrationRecorded,
      ROOT_CONVERSATION_ID,
      context,
    )
    expect(recorded?.recorded).toBe(true)
    expect(recorded?.summary?.chapters?.activeChapter).toBe('second-chapter')

    // Second restart is a complete no-op: no extra backup, no duplicate to-do.
    await run.stop()
    await run.start()
    expect(run.prepared.v2Migration()).toBeUndefined()
    expect(await readdir(join(home, 'backups'))).toHaveLength(1)
    const inboxAfterRestart = await run.opened.harness.snapshot(
      Inbox,
      ROOT_CONVERSATION_ID,
      context,
    )
    expect(inboxAfterRestart?.items).toHaveLength(2)
  })

  it('retires chapters/ cleanly and keeps root state.sqlite when the-beginning is active', async () => {
    const home = await temp('ultimate-ch1-active-')
    await createMinimalUltimateDb(join(home, 'state.sqlite'), 'root-ch1')
    const ch2 = join(home, CHAPTERS_DIR, 'later-chapter')
    await mkdir(ch2, { recursive: true })
    await createMinimalUltimateDb(join(ch2, 'state.sqlite'), 'ch2-parked')
    await writeFile(
      join(home, CHAPTERS_FILE),
      JSON.stringify({
        active: 'the-beginning',
        chapters: [{ name: 'the-beginning' }, { name: 'later-chapter' }],
      }),
    )

    const info = await migrateChaptersBeforeOpen(home)
    expect(info?.activeChapter).toBe('the-beginning')
    expect(existsSync(join(home, CHAPTERS_FILE))).toBe(false)
    expect(existsSync(join(home, CHAPTERS_DIR))).toBe(false)
    expect(
      existsSync(
        join(home, 'backups', info!.backup, CHAPTERS_DIR, 'later-chapter', 'state.sqlite'),
      ),
    ).toBe(true)

    // Verify root DB still has chapter 1 data.
    const run = await openWithExtensions(home)
    const markers = (await run.opened.root.context(context)).entries.filter(
      (entry) => entry.kind === 'test.marker',
    )
    expect(markers.map((entry) => entry.data)).toEqual([{ note: 'root-ch1' }])
    const inbox = await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(1)
    expect(inbox?.items[0].text).toContain('chapters retired')
    expect(inbox?.items[0].text).toContain('migrate-to-v2')
  })

  it('leaves no staging files behind when it promotes a cleanly checkpointed chapter', async () => {
    const home = await temp('ultimate-checkpointed-chapter-')
    await createMinimalUltimateDb(join(home, 'state.sqlite'), 'root-ch1')
    const ch2 = join(home, CHAPTERS_DIR, 'later-chapter')
    await mkdir(ch2, { recursive: true })
    await createMinimalUltimateDb(join(ch2, 'state.sqlite'), 'ch2-active')
    await createMinimalUltimateDb(join(ch2, 'trace.sqlite'), 'ch2-trace')
    await writeFile(
      join(home, CHAPTERS_FILE),
      JSON.stringify({
        active: 'later-chapter',
        chapters: [{ name: 'the-beginning' }, { name: 'later-chapter' }],
      }),
    )

    await migrateChaptersBeforeOpen(home)
    expect((await readdir(home)).filter((name) => name.includes('.v2-migrating'))).toEqual([])
    const run = await openWithExtensions(home)
    const markers = (await run.opened.root.context(context)).entries.filter(
      (entry) => entry.kind === 'test.marker',
    )
    expect(markers.map((entry) => entry.data)).toEqual([{ note: 'ch2-active' }])
  })

  it('fails loudly and leaves original files untouched on corrupt or incomplete chapter layouts', async () => {
    // 1. Missing active chapter target DB
    const missingTarget = await temp('ultimate-missing-target-')
    await createMinimalUltimateDb(join(missingTarget, 'state.sqlite'), 'ch1')
    const chaptersJson = JSON.stringify({
      active: 'missing-chapter',
      chapters: [{ name: 'the-beginning' }, { name: 'missing-chapter' }],
    })
    await writeFile(join(missingTarget, CHAPTERS_FILE), chaptersJson)
    await expect(migrateChaptersBeforeOpen(missingTarget)).rejects.toThrow(
      /missing.*Refusing to fall back to chapter 1/,
    )
    expect(await readFile(join(missingTarget, CHAPTERS_FILE), 'utf8')).toBe(chaptersJson)
    expect(existsSync(join(missingTarget, 'backups'))).toBe(false)

    // 2. Corrupt (non-SQLite) active chapter DB
    const corrupt = await temp('ultimate-corrupt-target-')
    await createMinimalUltimateDb(join(corrupt, 'state.sqlite'), 'ch1')
    await mkdir(join(corrupt, CHAPTERS_DIR, 'bad'), { recursive: true })
    await writeFile(join(corrupt, CHAPTERS_DIR, 'bad', 'state.sqlite'), 'not a sqlite db')
    await writeFile(
      join(corrupt, CHAPTERS_FILE),
      JSON.stringify({ active: 'bad', chapters: [{ name: 'the-beginning' }, { name: 'bad' }] }),
    )
    await expect(migrateChaptersBeforeOpen(corrupt)).rejects.toThrow(/not readable as SQLite/)
    expect(existsSync(join(corrupt, CHAPTERS_FILE))).toBe(true)
    expect(existsSync(join(corrupt, 'backups'))).toBe(false)

    // 3. Empty 0-byte active chapter DB
    const emptyDb = await temp('ultimate-empty-target-')
    await mkdir(join(emptyDb, CHAPTERS_DIR, 'zero'), { recursive: true })
    await writeFile(join(emptyDb, CHAPTERS_DIR, 'zero', 'state.sqlite'), '')
    await writeFile(
      join(emptyDb, CHAPTERS_FILE),
      JSON.stringify({ active: 'zero', chapters: [{ name: 'the-beginning' }, { name: 'zero' }] }),
    )
    await expect(migrateChaptersBeforeOpen(emptyDb)).rejects.toThrow(/is empty/)
    expect(existsSync(join(emptyDb, 'backups'))).toBe(false)

    // 4. Invalid chapter name / path traversal in chapters.json
    const traversal = await temp('ultimate-traversal-')
    await writeFile(
      join(traversal, CHAPTERS_FILE),
      JSON.stringify({ active: '../escape', chapters: [{ name: '../escape' }] }),
    )
    await expect(migrateChaptersBeforeOpen(traversal)).rejects.toThrow(
      /invalid active chapter name/,
    )

    // 5. chapters/ directory without chapters.json
    const orphanDir = await temp('ultimate-orphan-dir-')
    await mkdir(join(orphanDir, CHAPTERS_DIR, 'mystery'), { recursive: true })
    await expect(migrateChaptersBeforeOpen(orphanDir)).rejects.toThrow(/without .*chapters\.json/)
    expect(existsSync(join(orphanDir, CHAPTERS_DIR, 'mystery'))).toBe(true)

    // 6. pending-chapter.json present
    const pending = await temp('ultimate-pending-chapter-')
    await writeFile(join(pending, PENDING_CHAPTER_FILE), JSON.stringify({ to: 'next' }))
    await expect(migrateChaptersBeforeOpen(pending)).rejects.toThrow(/pending-chapter\.json/)
    expect(existsSync(join(pending, PENDING_CHAPTER_FILE))).toBe(true)

    // 7. Interior SQLite corruption (schema page intact, data page damaged, active === the-beginning)
    const damagedPage = await temp('ultimate-damaged-page-')
    const damagedDb = join(damagedPage, 'state.sqlite')
    await createMinimalUltimateDb(damagedDb, 'x'.repeat(20_000))
    const bytes = await readFile(damagedDb)
    expect(bytes.length).toBeGreaterThan(8192)
    // Corrupt the last data page while keeping page 1 (SQLite header + sqlite_master schema) intact.
    bytes.fill(0xff, bytes.length - 4096)
    await writeFile(damagedDb, bytes)
    await mkdir(join(damagedPage, CHAPTERS_DIR, 'other'), { recursive: true })
    await writeFile(
      join(damagedPage, CHAPTERS_FILE),
      JSON.stringify({
        active: 'the-beginning',
        chapters: [{ name: 'the-beginning' }, { name: 'other' }],
      }),
    )
    await expect(migrateChaptersBeforeOpen(damagedPage)).rejects.toThrow(
      /failed SQLite integrity check|not readable as SQLite/,
    )
    expect(existsSync(join(damagedPage, CHAPTERS_FILE))).toBe(true)
    expect(existsSync(join(damagedPage, CHAPTERS_DIR, 'other'))).toBe(true)
    expect(existsSync(join(damagedPage, 'backups'))).toBe(false)

    // 8. Crash recovery: chapters.json already deleted after backup+marker completed, leftover chapters/ is cleaned up.
    const crashed = await temp('ultimate-crashed-cleanup-')
    await mkdir(join(crashed, CHAPTERS_DIR, 'old-chapter'), { recursive: true })
    await mkdir(join(crashed, 'backups', 'pre-v2-done'), { recursive: true })
    await writeFile(
      join(crashed, 'backups', 'pre-v2-done', 'manifest.json'),
      JSON.stringify({ activeChapter: 'old-chapter' }),
    )
    await writeFile(
      join(crashed, V2_MIGRATION_MARKER),
      JSON.stringify({
        chapters: {
          activeChapter: 'old-chapter',
          chapters: ['the-beginning', 'old-chapter'],
          backup: 'pre-v2-done',
          migratedAt: '2026-12-11T00:00:00.000Z',
        },
      }),
    )
    const recovered = await migrateChaptersBeforeOpen(crashed)
    expect(recovered?.activeChapter).toBe('old-chapter')
    expect(existsSync(join(crashed, CHAPTERS_DIR))).toBe(false)
  })

  it('migrates a single-chapter main home: upgrades todos v1, cleans legacy automations, migrates Deliver v1, aborts only deleted-kind tasks, and writes one Inbox to-do', async () => {
    const home = await temp('ultimate-single-chapter-')
    const scratchRoot = await temp('ultimate-single-seed-')
    const seeder = await prepareHarness({
      ultimateRoot: scratchRoot,
      userHome: scratchRoot,
      home,
      faux: fauxProvider(),
    })
    const seeded = await seeder.open(false)
    let keepWarmId!: TaskId
    let acpAnchorId!: TaskId
    let acpTurnId!: TaskId
    let mixedDeletedOwnerId!: TaskId
    let survivingOwnedChildId!: TaskId
    let customTaskId!: TaskId
    let firedDeliveryId!: TaskId
    let retiredDeliveryId!: TaskId
    let scriptDeliveryId!: TaskId
    let targetConversation!: ConversationId

    await seeded.harness.commit(async (tx) => {
      // Todos v1
      const todos = await tx.doc(LegacyTodosV1, ROOT_CONVERSATION_ID)
      todos.items.push({ id: todos.next++, text: 'Finish release notes', owner: 'user', at: 10 })

      // Branch with an open ultimate.plan doc
      const branch = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, branch.id, {})
      targetConversation = branch.id
      const plan = await tx.doc(LegacyPlanDoc, branch.id)
      plan.epics.E1 = {
        key: 'E1',
        title: 'Unfinished epic',
        status: 'in_progress',
        tasks: { T1: { status: 'todo' } },
      }

      // Legacy automations ledger
      const ledger = (await tx.doc(Automations)).automations
      const base = (id: string, name: string, extra: JsonObject) =>
        ({
          id,
          name,
          enabled: true,
          createdAt: 1,
          updatedAt: 1,
          subscribers: ['@ultimate'],
          fires: 0,
          runs: [],
          ...extra,
        }) as unknown as (typeof ledger)[string]
      ledger.A1 = base('A1', 'Watcher script', {
        script: { ask: 'Watch CI', once: true, state: 'running' },
      })
      ledger.A2 = base('A2', 'Prompt summary', {
        prompt: 'Summarize',
        schedule: { kind: 'every', ms: 60_000 },
      })
      ledger.A3 = base('A3', 'Dream context', {
        key: 'dream:context',
        condition: {
          metric: 'context',
          of: '@ultimate',
          above: 70,
          idleFor: 3_600_000,
          armed: true,
        },
      })
      ledger.A4 = base('A4', 'Health watcher', {
        event: { name: 'health.changed', sinceEvent: 0 },
      })
      ledger.A5 = base('A5', 'Kept schedule', {
        key: 'user:1',
        schedule: { kind: 'every', ms: 3_600_000 },
        recentFires: [1],
      })
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
      ledger.A6 = {
        ...base('A6', 'Cleanup', { schedule: { kind: 'every', ms: 14 * 86_400_000 } }),
        enabled: false,
        subscribers: [ROOT_CONVERSATION_ID],
      }

      // Deleted-kind tasks (including nested parent -> child) + a non-deleted custom task
      keepWarmId = await tx.createTask(
        legacyTask('keep-warm.ping'),
        {},
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
      acpAnchorId = await tx.createTask(
        legacyTask('acp.anchor'),
        {},
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
      acpTurnId = await tx.createTask(
        legacyTask('acp.turn'),
        {},
        { ownership: { kind: 'task', taskId: acpAnchorId }, conversationId: ROOT_CONVERSATION_ID },
      )
      mixedDeletedOwnerId = await tx.createTask(
        legacyTask('acp.anchor'),
        {},
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
      survivingOwnedChildId = await tx.createTask(
        legacyTask('custom.surviving-child'),
        {},
        {
          ownership: { kind: 'task', taskId: mixedDeletedOwnerId },
          conversationId: ROOT_CONVERSATION_ID,
        },
      )
      customTaskId = await tx.createTask(
        legacyTask('custom.user-extension-task'),
        {},
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )

      // In-flight v1 automation delivery tasks: 'fired' schedule delivers; 'escalated' and script-only fire retire cleanly.
      firedDeliveryId = await tx.createTask(
        LegacyDeliveryV1,
        {
          kind: 'fired',
          sub: {
            id: 'A5',
            name: 'Kept schedule',
            fires: 1,
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            schedule: { kind: 'every', ms: 3_600_000 },
            subscribers: [targetConversation],
          },
          event: 1,
          text: 'Hello from v1',
          targets: [targetConversation],
        },
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
      retiredDeliveryId = await tx.createTask(
        LegacyDeliveryV1,
        {
          kind: 'escalated',
          sub: {
            id: 'A1',
            name: 'Watcher script',
            fires: 1,
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            schedule: { kind: 'every', ms: 3_600_000 },
            subscribers: [targetConversation],
          },
          event: 2,
          text: 'Old escalation',
          targets: [targetConversation],
        },
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
      scriptDeliveryId = await tx.createTask(
        LegacyDeliveryV1,
        {
          kind: 'fired',
          sub: {
            id: 'A1',
            name: 'Watcher script',
            fires: 1,
            enabled: true,
            createdAt: 1,
            updatedAt: 1,
            script: { ask: 'Watch CI', once: true, state: 'running' },
            subscribers: [targetConversation],
          },
          event: 3,
          text: 'Old script output',
          targets: [targetConversation],
        },
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
    }, context)
    await seeded.close()

    // Open on v2!
    const run = await openWithExtensions(home)

    // No backups created for single-chapter home.
    expect(existsSync(join(home, 'backups'))).toBe(false)

    // Deleted-kind tasks orphaned; custom task AND mixed-kind deleted owner with surviving child stay untouched!
    const states = await run.opened.harness.commit(
      async (tx) => ({
        keepWarm: (await tx.task(keepWarmId))?.state,
        acpAnchor: (await tx.task(acpAnchorId))?.state,
        acpTurn: (await tx.task(acpTurnId))?.state,
        mixedOwner: (await tx.task(mixedDeletedOwnerId))?.state,
        survivingChild: (await tx.task(survivingOwnedChildId))?.state,
        custom: (await tx.task(customTaskId))?.state,
      }),
      context,
    )
    expect(states.keepWarm).toEqual({
      status: 'terminal',
      outcome: { status: 'orphaned', reason: 'missing_task' },
    })
    expect(states.acpTurn).toEqual({
      status: 'terminal',
      outcome: { status: 'orphaned', reason: 'missing_task' },
    })
    expect(states.acpAnchor).toEqual({
      status: 'terminal',
      outcome: { status: 'orphaned', reason: 'missing_task' },
    })
    expect(states.mixedOwner?.status).not.toBe('terminal')
    expect(states.survivingChild?.status).not.toBe('terminal')
    expect(states.custom?.status).not.toBe('terminal')

    // Deliver v1 tasks migrated and completed without faulting: 'fired' schedule delivers; 'escalated' and script retire.
    await until(async () => {
      const delivery = await run.opened.harness.commit(
        async (tx) => ({
          fired: (await tx.task(firedDeliveryId))?.state.status,
          retired: (await tx.task(retiredDeliveryId))?.state.status,
          script: (await tx.task(scriptDeliveryId))?.state.status,
        }),
        context,
      )
      return (
        delivery.fired === 'terminal' &&
        delivery.retired === 'terminal' &&
        delivery.script === 'terminal'
      )
    })
    const deliveryStates = await run.opened.harness.commit(
      async (tx) => ({
        fired: (await tx.task(firedDeliveryId))?.state,
        retired: (await tx.task(retiredDeliveryId))?.state,
        script: (await tx.task(scriptDeliveryId))?.state,
      }),
      context,
    )
    expect(deliveryStates.fired).toEqual({
      status: 'terminal',
      outcome: { status: 'completed', result: null },
    })
    expect(deliveryStates.retired).toEqual({
      status: 'terminal',
      outcome: { status: 'completed', result: null },
    })
    expect(deliveryStates.script).toEqual({
      status: 'terminal',
      outcome: { status: 'completed', result: null },
    })
    const firedEntries = async () =>
      (
        await (await run.opened.harness.conversation(targetConversation, context))!.context(context)
      ).entries.filter((entry) => entry.kind === 'automations.fired')
    await until(async () => (await firedEntries()).length === 1)
    const targetEntries = await firedEntries()
    expect(targetEntries).toHaveLength(1)
    expect(targetEntries[0].data).toMatchObject({ id: 'A5', text: 'Hello from v1' })

    // Automations cleaned up with one notice listing every dropped automation.
    const automations = (await run.opened.harness.snapshot(Automations, context))!.automations
    expect(Object.keys(automations).toSorted()).toEqual([
      'A5',
      'cleanup',
      'compaction-nudge',
      'night-watch',
    ])
    expect(automations.cleanup.enabled).toBe(false)
    expect(automations.A5).not.toHaveProperty('recentFires')
    expect(automations.A5).not.toHaveProperty('key')
    expect(run.notices).toHaveLength(1)
    expect(run.notices[0]).toContain('A1 Watcher script')
    expect(run.notices[0]).toContain('A2 Prompt summary')
    expect(run.notices[0]).toContain('A3 Dream context')
    expect(run.notices[0]).toContain('A4 Health watcher')

    // Inbox upgraded to v2 and has exactly one migration to-do for @ultimate.
    const inbox = await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(2)
    expect(inbox?.items[0]).toMatchObject({
      id: 1,
      kind: 'todo',
      text: 'Finish release notes',
      owner: 'user',
    })
    expect(inbox?.items[1]).toMatchObject({
      id: 2,
      kind: 'todo',
      owner: 'ultimate',
    })
    expect(inbox?.items[1].text).toContain('Inbox upgraded')
    expect(inbox?.items[1].text).toContain('4 automations dropped')
    expect(inbox?.items[1].text).toContain('3 orphan tasks aborted')
    expect(inbox?.items[1].text).toContain('1 open plan')
    expect(inbox?.items[1].text).toContain('migrate-to-v2')

    const recorded = await run.opened.harness.snapshot(
      V2MigrationRecorded,
      ROOT_CONVERSATION_ID,
      context,
    )
    expect(recorded?.summary?.openPlanConversations).toEqual([targetConversation])

    // Restart is a pure no-op: no second notice, no duplicate to-do.
    await run.stop()
    await run.start()
    expect(run.prepared.v2Migration()).toBeUndefined()
    expect(run.notices).toHaveLength(1)
    expect(
      (await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context))?.items,
    ).toHaveLength(2)
  })

  it('is a pure no-op on fresh v2 homes and already-v2 homes with leftover dead docs', async () => {
    const home = await temp('ultimate-fresh-v2-')
    const run = await openWithExtensions(home)
    expect(run.prepared.v2Migration()).toBeUndefined()
    expect(existsSync(join(home, 'backups'))).toBe(false)
    expect(existsSync(join(home, V2_MIGRATION_MARKER))).toBe(false)
    expect(run.notices).toEqual([])
    expect(await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)).toBeUndefined()

    // Seed v2 todos + dead ultimate.plan and dream.next docs (mirroring an already-v2 self-hosted store).
    await run.opened.harness.commit(async (tx) => {
      const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
      inbox.items.push({
        id: inbox.next++,
        kind: 'todo',
        text: 'Normal v2 item',
        owner: 'user',
        at: 1,
      })
      const plan = await tx.doc(LegacyPlanDoc, ROOT_CONVERSATION_ID)
      plan.epics.E1 = { key: 'E1', title: 'Old closed plan', status: 'done', tasks: {} }
      const dream = await tx.doc(LegacyDreamDoc, ROOT_CONVERSATION_ID)
      dream.next = 1
    }, context)

    await run.stop()
    await run.start()
    expect(run.prepared.v2Migration()).toBeUndefined()
    expect(existsSync(join(home, 'backups'))).toBe(false)
    expect(existsSync(join(home, V2_MIGRATION_MARKER))).toBe(false)
    expect(run.notices).toEqual([])
    expect(
      (await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context))?.items,
    ).toHaveLength(1)
  })

  it('persists the migration marker before aborting orphan tasks so a crash before inbox opens still records the to-do', async () => {
    const home = await temp('ultimate-crash-before-inbox-')
    const scratch = await temp('ultimate-crash-seed-')
    const seeder = await prepareHarness({
      ultimateRoot: scratch,
      userHome: scratch,
      home,
      faux: fauxProvider(),
    })
    const seeded = await seeder.open(false)
    let keepWarmId!: TaskId
    await seeded.harness.commit(async (tx) => {
      keepWarmId = await tx.createTask(
        legacyTask('keep-warm.ping'),
        {},
        {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        },
      )
    }, context)
    await seeded.close()

    // First boot opens the harness (aborting the orphan task) and closes BEFORE inbox.onOpen runs (simulating crash).
    const firstBoot = await prepareHarness({
      ultimateRoot: scratch,
      userHome: scratch,
      home,
      faux: fauxProvider(),
    })
    const crashed = await firstBoot.open(false)
    expect(existsSync(join(home, V2_MIGRATION_MARKER))).toBe(true)
    const orphanAfterFirst = await crashed.harness.commit((tx) => tx.task(keepWarmId), context)
    expect(orphanAfterFirst?.state).toEqual({
      status: 'terminal',
      outcome: { status: 'orphaned', reason: 'missing_task' },
    })
    await crashed.close()

    // Next boot with inbox loaded recovers the marker and writes the single migration to-do even though 0 orphans remain.
    const run = await openWithExtensions(home)
    const inbox = await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(1)
    expect(inbox?.items[0].text).toContain('1 orphan task aborted')
    expect(inbox?.items[0].text).toContain('migrate-to-v2')
    expect(existsSync(join(home, V2_MIGRATION_MARKER))).toBe(false)
  })

  it('excludes concluded conversations from openPlans and openPlanConversations', async () => {
    // 1. An open ultimate.plan on a concluded conversation alone does not trigger a migration to-do.
    const concludedOnlyHome = await temp('ultimate-concluded-plan-only-')
    const concludedOnlyScratch = await temp('ultimate-concluded-plan-seed-')
    const seeder1 = await prepareHarness({
      ultimateRoot: concludedOnlyScratch,
      userHome: concludedOnlyScratch,
      home: concludedOnlyHome,
      faux: fauxProvider(),
    })
    const seeded1 = await seeder1.open(false)
    await seeded1.harness.commit(async (tx) => {
      const concluded = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, concluded.id, {})
      const plan = await tx.doc(LegacyPlanDoc, concluded.id)
      plan.epics.E1 = {
        key: 'E1',
        title: 'Landed branch plan left open',
        status: 'in_progress',
        tasks: { T1: { status: 'todo' } },
      }
      ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [concluded.id]
    }, context)
    await seeded1.close()

    const noOpRun = await openWithExtensions(concludedOnlyHome)
    expect(noOpRun.prepared.v2Migration()).toBeUndefined()
    expect(
      await noOpRun.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context),
    ).toBeUndefined()

    // 2. During a real migration, concluded branches with open plans are skipped while active branches are counted.
    const migratingHome = await temp('ultimate-concluded-plan-migrating-')
    const migratingScratch = await temp('ultimate-concluded-plan-migrating-seed-')
    const seeder2 = await prepareHarness({
      ultimateRoot: migratingScratch,
      userHome: migratingScratch,
      home: migratingHome,
      faux: fauxProvider(),
    })
    const seeded2 = await seeder2.open(false)
    let activeConversation!: ConversationId
    await seeded2.harness.commit(async (tx) => {
      const todos = await tx.doc(LegacyTodosV1, ROOT_CONVERSATION_ID)
      todos.items.push({
        id: todos.next++,
        text: 'Trigger v1 todos migration',
        owner: 'user',
        at: 1,
      })

      const concluded = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, concluded.id, {})
      const concludedPlan = await tx.doc(LegacyPlanDoc, concluded.id)
      concludedPlan.epics.E1 = {
        key: 'E1',
        title: 'Already concluded branch',
        status: 'in_progress',
        tasks: { T1: { status: 'in_progress' } },
      }
      ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [concluded.id]

      const active = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, active.id, {})
      activeConversation = active.id
      const activePlan = await tx.doc(LegacyPlanDoc, active.id)
      activePlan.epics.E1 = {
        key: 'E1',
        title: 'Still active branch',
        status: 'in_progress',
        tasks: { T1: { status: 'todo' } },
      }
    }, context)
    await seeded2.close()

    const migratedRun = await openWithExtensions(migratingHome)
    const recorded = await migratedRun.opened.harness.snapshot(
      V2MigrationRecorded,
      ROOT_CONVERSATION_ID,
      context,
    )
    expect(recorded?.summary?.openPlans).toBe(1)
    expect(recorded?.summary?.openPlanConversations).toEqual([activeConversation])
    const inbox = await migratedRun.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(2)
    expect(inbox?.items[1].text).toContain('1 open plan')
    expect(inbox?.items[1].text).not.toContain('2 open plans')
  })

  it('drops legacy key-less Dream context automations while preserving user-created context automations', async () => {
    const legacyDreamBeforeCompaction = {
      id: 'A1',
      name: 'Dream before compaction',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
      condition: { metric: 'context', of: '@ultimate', above: 70, armed: true },
      subscribers: ['@ultimate'],
      fires: 0,
    }
    const legacyDreamAfterPause = {
      id: 'A2',
      name: 'Dream after a pause',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
      condition: { metric: 'context', of: '@ultimate', above: 50, armed: true },
      subscribers: ['@ultimate'],
      fires: 0,
    }
    const userContextAlert = {
      id: 'A3',
      name: 'Context alert',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
      condition: { metric: 'context', of: '@ultimate', above: 75, armed: true },
      subscribers: ['@ultimate'],
      fires: 0,
    }

    expect(isRemovedLegacyAutomation(legacyDreamBeforeCompaction)).toBe(true)
    expect(isRemovedLegacyAutomation(legacyDreamAfterPause)).toBe(true)
    expect(isRemovedLegacyAutomation(userContextAlert)).toBe(false)
    expect(
      isRemovedLegacyAutomation({
        id: 'A4',
        name: 'Dream before compaction',
        enabled: true,
        schedule: { kind: 'every', ms: 3_600_000 },
        subscribers: ['@ultimate'],
      }),
    ).toBe(false)

    const home = await temp('ultimate-legacy-dream-')
    const scratch = await temp('ultimate-legacy-dream-seed-')
    const seeder = await prepareHarness({
      ultimateRoot: scratch,
      userHome: scratch,
      home,
      faux: fauxProvider(),
    })
    const seeded = await seeder.open(false)
    await seeded.harness.commit(async (tx) => {
      const ledger = (await tx.doc(Automations)).automations
      ledger.A1 = legacyDreamBeforeCompaction as unknown as (typeof ledger)[string]
      ledger.A2 = legacyDreamAfterPause as unknown as (typeof ledger)[string]
      ledger.A3 = userContextAlert as unknown as (typeof ledger)[string]
    }, context)
    await seeded.close()

    const run = await openWithExtensions(home)

    const recorded = await run.opened.harness.snapshot(
      V2MigrationRecorded,
      ROOT_CONVERSATION_ID,
      context,
    )
    expect(recorded?.summary?.droppedAutomations).toEqual([
      'A1 Dream before compaction',
      'A2 Dream after a pause',
    ])

    const inbox = await run.opened.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    expect(inbox?.items).toHaveLength(1)
    expect(inbox?.items[0].text).toContain('2 automations dropped')

    const automations = (await run.opened.harness.snapshot(Automations, context))!.automations
    expect(automations.A1).toBeUndefined()
    expect(automations.A2).toBeUndefined()
    expect(automations.A3).toMatchObject({
      id: 'A3',
      name: 'Context alert',
      enabled: true,
      condition: { metric: 'context', of: '@ultimate', above: 75 },
    })

    expect(run.notices).toHaveLength(1)
    expect(run.notices[0]).toContain('A1 Dream before compaction')
    expect(run.notices[0]).toContain('A2 Dream after a pause')
    expect(run.notices[0]).not.toContain('A3')
    expect(run.notices[0]).not.toContain('Context alert')
  })
})
