// Copy a closed Ultimate database into a scratch home that opens paused. run.sh is the way to open the result.
// Usage: node copy-paused.ts <pre-swap-*.sqlite> <scratch home>
// The source is only read as a file, never opened: SQLite would leave -shm and -wal files beside it.
import { constants, copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function copyPaused(source: string, home: string) {
  if (statSync(`${source}-wal`, { throwIfNoEntry: false })?.size)
    throw new Error(
      `${source} is in use (it has a write-ahead log); copy a backups/pre-swap-*.sqlite`,
    )
  const target = join(home, 'state.sqlite')
  if (existsSync(target)) throw new Error(`${target} exists; use a fresh scratch home`)
  mkdirSync(home, { recursive: true })
  try {
    copyFileSync(source, target, constants.COPYFILE_FICLONE)
    pause(target)
  } catch (error) {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(target + suffix, { force: true })
    throw error
  }
}

// Pi upstream: @earendil-works/pi-durable@1.11.0 src/storage/sqlite/migrations.ts — a document is a `record_ids` and a
// `documents` row plus `document_revisions` (a base, then deltas); ids and revisions are numbered from durable_metadata.
function pause(database: string) {
  using db = new DatabaseSync(database)
  db.exec('BEGIN')
  const { id: nextId, seq } = db
    .prepare('SELECT CAST(next_id AS INTEGER) AS id, next_seq AS seq FROM durable_metadata')
    .get() as { id: number; seq: number }
  const { version } = db.prepare('SELECT max(version) AS version FROM durable_schema').get() as {
    version: number
  }
  // Schema 3 stores indexed strings as plain text, older ones as JSON.
  const indexed = (text: string) => (version >= 3 ? text : JSON.stringify(text))
  const kind = 'pause.state'
  const existing = db
    .prepare(
      `SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation' AND owner_id = 1 AND retired_at IS NULL`,
    )
    .get(indexed(kind)) as { id: number } | undefined
  const id = existing?.id ?? nextId
  if (!existing) {
    const scope = { kind: 'conversation', conversationId: 1 }
    const record = { id, kind, scope, history: 'latest', fork: 'initial', createdAt: seq }
    db.prepare(`INSERT INTO record_ids (id, record_type) VALUES (?, 'document')`).run(id)
    db.prepare(
      `INSERT INTO documents (id, kind, family, key_value, scope_kind, owner_id, created_at, record)
       VALUES (?, ?, 0, ?, 'conversation', 1, ?, ?)`,
    ).run(id, indexed(kind), indexed(''), seq, JSON.stringify(record))
  }
  const paused = { paused: true, since: Date.now(), runs: {}, manual: true }
  db.prepare(
    `INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, 'base', 1, ?)`,
  ).run(id, seq, JSON.stringify(paused))
  db.prepare('UPDATE durable_metadata SET next_id = ?, next_seq = ?').run(
    String(Math.max(nextId, id + 1)),
    seq + 1,
  )
  db.exec('COMMIT')
}

if (import.meta.main) {
  const [source, home] = process.argv.slice(2)
  if (!source || !home)
    throw new Error('Usage: node copy-paused.ts <pre-swap.sqlite> <scratch home>')
  copyPaused(resolve(source), resolve(home))
}
