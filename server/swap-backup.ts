import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { copyCheckpointed, vacuum } from '../lib/database-files.ts'

const kept = 2

export async function backUpBeforeSwap(home: string, database: string) {
  if (!existsSync(database)) return
  const folder = join(home, 'backups')
  await mkdir(folder, { recursive: true })
  const prefix = 'pre-swap-'
  const copy = join(folder, `${prefix}${Date.now()}.sqlite`)
  const unfinished = join(folder, `${prefix}unfinished.sqlite`)
  await rm(unfinished, { force: true })
  if (!(await copyCheckpointed(database, unfinished))) await vacuum(database, unfinished)
  await rename(unfinished, copy)
  const finished = new RegExp(`^${prefix}\\d+\\.sqlite$`)
  const copies = (await readdir(folder)).filter((name) => finished.test(name)).toSorted()
  for (const old of copies.slice(0, -kept)) await rm(join(folder, old), { force: true })
}
