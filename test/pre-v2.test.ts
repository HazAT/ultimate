import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { defineExtension, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { TaskId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { EventLog } from '../server/events.ts'
import { context, prepareHarness } from '../server/harness.ts'
import { parseEntryId } from '../lib/ids.shared.ts'
import { temp } from './helpers.ts'

const waiting = (name: string) =>
  defineTask<null, { phase: 'wait' }, null>({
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

async function project() {
  const root = await temp('ultimate-pre-v2-')
  const home = join(root, 'home')
  const prepare = () =>
    prepareHarness({ ultimateRoot: root, userHome: root, home, faux: fauxProvider() })
  const open = async () => (await prepare()).open(false)
  const create = async (kind: string) => {
    const opened = await open()
    const id = await opened.harness.commit(
      (tx) =>
        tx.createTask(waiting(kind), null, {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        }),
      context,
    )
    await opened.close()
    return id
  }
  return { root, home, prepare, open, create }
}

/** Store task and document kinds as Pi did before schema version 3: as JSON string literals. */
function asSchema2(home: string) {
  using db = new DatabaseSync(join(home, 'state.sqlite'))
  db.exec(`UPDATE tasks SET kind = json_quote(kind);
    UPDATE submissions SET request_id = json_quote(request_id) WHERE request_id IS NOT NULL;
    UPDATE documents SET kind = json_quote(kind), key_value = json_quote(key_value);
    UPDATE durable_schema SET version = 2`)
}

it('refuses a home with chapters before it touches the database, naming the bridge command', async () => {
  const { root, home, open } = await project()
  await (await open()).close()
  const before = await readFile(join(home, 'state.sqlite'))
  await writeFile(join(home, 'chapters.json'), '{}')
  await writeFile(join(home, 'project.json'), 'untouched')
  await expect(open()).rejects.toThrow(
    `ULTIMATE_HOME='${home}' ULTIMATE_CLONE=~/.ultimate/clone-v2026.12.2 npx ultimate@1 --ref v2026.12.2 '${root}'`,
  )
  expect(await readFile(join(home, 'state.sqlite'))).toEqual(before)
  expect(await readFile(join(home, 'project.json'), 'utf8')).toBe('untouched')
  expect(await readdir(home)).not.toContain('backups')
})

it('refuses interrupted chapter switches and upgrades, naming what to do about each', async () => {
  const { home, open } = await project()
  await mkdir(join(home, 'chapters'), { recursive: true })
  await expect(open()).rejects.toThrow('no chapters.json to say which chapter is active')
  await writeFile(join(home, 'v2-migration.json'), '{}')
  await expect(open()).rejects.toThrow('v2-migration.json there is from before v2')
  await writeFile(join(home, 'pending-chapter.json'), '{}')
  await expect(open()).rejects.toThrow(join(home, 'pending-chapter.json'))
})

it('refuses unfinished work of a removed kind in the old and the new schema, and opens once it ended', async () => {
  const { home, prepare, open, create } = await project()
  const id: TaskId = await create('ultimate.automation-run')
  await expect(open()).rejects.toThrow(`ultimate.automation-run (task ${id})`)
  asSchema2(home)
  await expect(open()).rejects.toThrow(`ultimate.automation-run (task ${id})`)

  const owned = await prepare()
  owned.registry.install(
    defineExtension({ name: 'mine', tasks: [waiting('ultimate.automation-run')] }),
  )
  const opened = await owned.open(false)
  await opened.harness.abortTask(id, context)
  opened.harness.resume()
  await opened.harness.waitForTask(id, context)
  await opened.close()
  await (await open()).close()
})

it('opens a home v2 already converted, and one whose unfinished work is not from a removed feature', async () => {
  const converted = await project()
  await converted.create('goal.reminder')
  await expect(converted.open()).rejects.toThrow('goal.reminder')
  using db = new DatabaseSync(join(converted.home, 'state.sqlite'))
  const hidden = db.prepare('UPDATE tasks SET status = ?, record = json_set(record, ?, ?)')
  hidden.run('terminal', '$.state.status', 'terminal')
  const opened = await converted.open()
  await opened.harness.commit(async (tx) => {
    const { cursors } = await tx.doc(EventLog, ROOT_CONVERSATION_ID)
    cursors['inbox/notices'] = parseEntryId(1)
  }, context)
  await opened.close()
  hidden.run('sleeping', '$.state.status', 'sleeping')
  await (await converted.open()).close()

  const custom = await project()
  await custom.create('my-app.watch')
  await (await custom.open()).close()
})
