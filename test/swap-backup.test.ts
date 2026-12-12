import { readFileSync, symlinkSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { backUpBeforeSwap } from '../server/swap-backup.ts'
import { temp } from './helpers.ts'

function storage(database: string) {
  const db = new DatabaseSync(database)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n INTEGER)')
  for (let n = 1; n <= 3; n++) db.prepare('INSERT INTO t VALUES (?)').run(n)
  return db
}

async function backUp(home: string) {
  await backUpBeforeSwap(home, join(home, 'state.sqlite'))
  const [name] = await readdir(join(home, 'backups'))
  const copy = join(home, 'backups', name)
  using db = new DatabaseSync(copy, { readOnly: true })
  return {
    copy,
    rows: db
      .prepare('SELECT n FROM t ORDER BY n')
      .all()
      .map((row) => row.n),
  }
}

it('backs up the database as a copy of its database file', async () => {
  const home = await temp('ultimate-swap-backup-')
  const database = join(home, 'state.sqlite')
  storage(database).close()

  const { copy, rows } = await backUp(home)
  expect(rows).toEqual([1, 2, 3])
  expect(readFileSync(copy).equals(readFileSync(database))).toBe(true)
})

it('backs up commits that are still in the write-ahead log', async () => {
  const home = await temp('ultimate-swap-backup-')
  const open = storage(join(home, 'state.sqlite'))
  try {
    const { rows } = await backUp(home)
    expect(rows).toEqual([1, 2, 3])
  } finally {
    open.close()
  }
})

it('backs up write-ahead commits of a database reached through a symlink', async () => {
  const home = await temp('ultimate-swap-backup-')
  const open = storage(join(home, 'target.sqlite'))
  symlinkSync(join(home, 'target.sqlite'), join(home, 'state.sqlite'))
  try {
    const { rows } = await backUp(home)
    expect(rows).toEqual([1, 2, 3])
  } finally {
    open.close()
  }
})
