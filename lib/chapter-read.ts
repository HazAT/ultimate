import { DatabaseSync } from 'node:sqlite'
import { apply } from '@earendil-works/chord/delta'
import type {
  ConversationId,
  ConversationRecord,
  EntryId,
  EntryRecord,
  JsonObject,
} from '@earendil-works/pi-durable'

// Pi upstream: @earendil-works/pi-durable@1.8.0 src/storage/sqlite/migrations.ts — conversation/entry JSON records and document revisions; fork cutoffs follow src/storage/sqlite/storage.ts. Drop when Pi's SQLite storage opens over a read-only connection: 1.7.0's readOnly Harness still sets WAL mode, runs migrations and checkpoints the file on close.
export function openChapter(database: string) {
  const db = new DatabaseSync(database, { readOnly: true })
  const schema = Number(
    db.prepare('SELECT max(version) AS version FROM durable_schema').get()?.version,
  )
  const indexed = (value: string) => (schema >= 3 ? value : JSON.stringify(value))
  const conversations = () =>
    db
      .prepare('SELECT record FROM conversations ORDER BY id')
      .all()
      .map((row) => JSON.parse(String(row.record)) as ConversationRecord)
  const conversation = (id: ConversationId) => {
    const row = db.prepare('SELECT record FROM conversations WHERE id = ?').get(id)
    return row && (JSON.parse(String(row.record)) as ConversationRecord)
  }
  function* entries(
    id: ConversationId,
    before?: EntryId,
    containing?: string,
  ): Generator<EntryRecord> {
    let record = conversation(id)
    let upper = before === undefined ? Number.MAX_SAFE_INTEGER : before - 1
    while (true) {
      if (!record) throw new Error('Unknown conversation')
      for (const row of db
        .prepare(
          'SELECT record FROM entries WHERE conversation_id = ? AND id <= ? AND instr(record, ?) > 0 ORDER BY id DESC',
        )
        .iterate(record.id, upper, containing ?? ''))
        yield JSON.parse(String(row.record)) as EntryRecord
      if (!record.parent) return
      upper = Math.min(upper, record.parent.at)
      record = conversation(record.parent.conversationId)
    }
  }
  const document = (kind: string, owner: number) => {
    const row = db
      .prepare(
        "SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation' AND owner_id = ? AND family = 0 AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1",
      )
      .get(indexed(kind), owner)
    if (!row) return undefined
    const base = db
      .prepare(
        "SELECT seq, content FROM document_revisions WHERE document_id = ? AND kind = 'base' ORDER BY seq DESC LIMIT 1",
      )
      .get(row.id)
    if (!base) throw new Error(`Document ${String(row.id)} is missing a required base`)
    let value = JSON.parse(String(base.content)) as JsonObject
    for (const revision of db
      .prepare(
        'SELECT content FROM document_revisions WHERE document_id = ? AND seq > ? ORDER BY seq',
      )
      .iterate(row.id, base.seq))
      value = apply(value, JSON.parse(String(revision.content)))
    return value
  }
  const busyConversations = () =>
    new Set(
      db
        .prepare(
          "SELECT DISTINCT conversation_id AS id FROM tasks WHERE status != 'terminal' AND background = 0",
        )
        .all()
        .map((row) => Number(row.id)),
    )
  return {
    conversations,
    conversation,
    entries,
    document,
    busyConversations,
    [Symbol.dispose]: () => db.close(),
  }
}
