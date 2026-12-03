import { once } from 'node:events'
import { constants, existsSync, statSync } from 'node:fs'
import { copyFile, rename, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'

const databaseSuffixes = ['', '-wal', '-shm']

export async function moveDatabase(from: string, to: string) {
  for (const suffix of databaseSuffixes) {
    if (existsSync(from + suffix)) await rename(from + suffix, to + suffix)
    else if (suffix) await rm(to + suffix, { force: true })
  }
}

export async function vacuum(database: string, copy: string) {
  const worker = new Worker(new URL('./database-vacuum-worker.ts', import.meta.url), {
    workerData: { database, copy },
  })
  const [code] = await once(worker, 'exit')
  if (code !== 0) throw new Error(`Database vacuum worker exited with code ${code}`)
}

export async function copyCheckpointed(database: string, copy: string) {
  using db = new DatabaseSync(database, { readOnly: true })
  db.exec('BEGIN')
  db.prepare('SELECT 1 FROM sqlite_master').get()
  if (existsSync(database + '-wal') && statSync(database + '-wal').size > 0) return false
  await copyFile(database, copy, constants.COPYFILE_FICLONE)
  return true
}
