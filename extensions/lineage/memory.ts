import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { Standing } from '../subagents/api.ts'
import { Memory } from './api.ts'
import type { MemoryItem } from './refs.ts'

export const MEMORY_LIMIT = 150
export const MEMORY_SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/
const KINDS = ['decision', 'fact', 'lesson', 'archive'] as const
export const LINE_CHARS = 120
export const BODY_CHARS = 2000
export const ARCHIVE_BODY_CHARS = 10000
const bodyLimit = (kind: MemoryItem['kind']) =>
  kind === 'archive' ? ARCHIVE_BODY_CHARS : BODY_CHARS

export const MEMORY_RULES = `slug kebab-case, matching ${MEMORY_SLUG.source} (at most 48 characters); line a single line of at most ${LINE_CHARS} characters; body at most ${BODY_CHARS} characters, ${ARCHIVE_BODY_CHARS} for kind archive; at most ${MEMORY_LIMIT} memories`

export type MemoryOp =
  | {
      op: 'add'
      slug: string
      kind: MemoryItem['kind']
      line: string
      body: string
      source?: string
    }
  | {
      op: 'update'
      slug: string
      kind?: MemoryItem['kind']
      line?: string
      body?: string
      source?: string
    }
  | { op: 'delete'; slug: string }

function parseOp(value: unknown, index: number): MemoryOp {
  const fail = (why: string): never => {
    throw new Error(`Op ${index + 1}: ${why}`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('expected an object')
  const { op, slug, kind, line, body, source } = value as Record<string, unknown>
  if (op !== 'add' && op !== 'update' && op !== 'delete')
    return fail('op must be add, update or delete')
  if (typeof slug !== 'string' || !MEMORY_SLUG.test(slug))
    return fail(`slug must match ${MEMORY_SLUG.source}, got ${JSON.stringify(slug)}`)
  if (op === 'delete') return { op, slug }
  const fields: { kind?: MemoryItem['kind']; line?: string; body?: string; source?: string } = {}
  if (kind !== undefined) {
    if (!KINDS.includes(kind as MemoryItem['kind']))
      return fail('kind must be decision, fact, lesson or archive')
    fields.kind = kind as MemoryItem['kind']
  }
  if (line !== undefined) {
    if (typeof line !== 'string' || !line.trim() || /\n/.test(line.trim()))
      return fail('line must be one non-empty line')
    if (line.trim().length > LINE_CHARS)
      return fail(
        `line is ${line.trim().length} characters; it must be at most ${LINE_CHARS}: shorten it and move detail into the body`,
      )
    fields.line = line.trim()
  }
  if (body !== undefined) {
    if (typeof body !== 'string' || !body.trim()) return fail('body must be non-empty text')
    fields.body = body.trim()
  }
  if (source !== undefined) {
    if (typeof source !== 'string' || !/^#\d+(\/\d+)?$/.test(source))
      return fail('source must be #<conversation>/<entry>')
    fields.source = source
  }
  if (op === 'update') {
    if (!Object.keys(fields).length) return fail('update changes nothing')
    return { op, slug, ...fields }
  }
  if (!fields.kind || !fields.line || !fields.body) return fail('add needs kind, line and body')
  return { op, slug, kind: fields.kind, line: fields.line, body: fields.body, ...fields }
}

export async function applyMemoryOps(
  tx: Tx,
  owner: ConversationId,
  ops: readonly unknown[],
  now = Date.now(),
) {
  if (!Array.isArray(ops)) throw new Error('ops must be a list')
  const parsed = ops.map(parseOp)
  const doc = await tx.doc(Memory, owner)
  const validatedBatchBeforeAnyWrite = new Map(Object.entries(doc.memories))
  const done: Record<MemoryOp['op'], string[]> = { add: [], update: [], delete: [] }
  for (const [index, op] of parsed.entries()) {
    const current = validatedBatchBeforeAnyWrite.get(op.slug)
    if (op.op === 'add') {
      if (current) throw new Error(`Op ${index + 1}: ${op.slug} exists; update it instead`)
      const { slug: _, op: __, ...item } = op
      validatedBatchBeforeAnyWrite.set(op.slug, { ...item, updated: now })
    } else if (!current) throw new Error(`Op ${index + 1}: no memory ${op.slug}`)
    else if (op.op === 'delete') validatedBatchBeforeAnyWrite.delete(op.slug)
    else {
      const { slug: _, op: __, ...fields } = op
      validatedBatchBeforeAnyWrite.set(op.slug, { ...current, ...fields, updated: now })
    }
    const item = validatedBatchBeforeAnyWrite.get(op.slug)
    const characters = item ? (item.body.match(/./gsu)?.length ?? 0) : 0
    if (item && characters > bodyLimit(item.kind))
      throw new Error(
        item.kind === 'archive'
          ? `Op ${index + 1}: body is ${characters} characters; an archive body must be at most ${ARCHIVE_BODY_CHARS}: shorten the entry so it stays whole under one slug`
          : `Op ${index + 1}: body is ${characters} characters; a ${item.kind} body must be at most ${BODY_CHARS}: shorten it or split it across memories`,
      )
    done[op.op].push(op.slug)
  }
  if (validatedBatchBeforeAnyWrite.size > MEMORY_LIMIT)
    throw new Error(
      `${validatedBatchBeforeAnyWrite.size} memories exceed the limit of ${MEMORY_LIMIT}; merge or delete some instead of adding`,
    )
  if (!parsed.length) return 'No changes.'
  for (const slug of Object.keys(doc.memories))
    if (!validatedBatchBeforeAnyWrite.has(slug)) delete doc.memories[slug]
  for (const [slug, item] of validatedBatchBeforeAnyWrite)
    if (JSON.stringify(doc.memories[slug]) !== JSON.stringify(item)) doc.memories[slug] = item
  return `${[...said('Added', done.add), ...said('updated', done.update), ...said('deleted', done.delete)].join('; ')} in the project memory.`
}

const said = (verb: string, slugs: string[]) =>
  slugs.length ? [`${verb} ${[...new Set(slugs)].join(', ')}`] : []

const day = (at: number) => new Date(at).toISOString().slice(0, 10)

export function memoryIndex(memories: Record<string, MemoryItem>) {
  return Object.keys(memories)
    .toSorted()
    .map((slug) => {
      const { kind, line, updated } = memories[slug]
      return `${slug} [${kind}] — ${line} (updated ${day(updated)})`
    })
}

export function memoryText(slug: string, item: MemoryItem) {
  return [
    `${slug} [${item.kind}] — ${item.line} (updated ${day(item.updated)})`,
    ...(item.source ? [`Source: ${item.source}`] : []),
    '',
    item.body,
  ].join('\n')
}

export async function migrateRootMemory(tx: Tx) {
  const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  if (ultimate === undefined || ultimate === ROOT_CONVERSATION_ID) return
  const root = await tx.doc(Memory, ROOT_CONVERSATION_ID)
  const slugs = Object.keys(root.memories)
  if (!slugs.length) return
  const target = await tx.doc(Memory, ultimate)
  const clash = slugs.filter(
    (slug) =>
      Object.hasOwn(target.memories, slug) &&
      JSON.stringify(target.memories[slug]) !== JSON.stringify(root.memories[slug]),
  )
  if (clash.length)
    throw new Error(
      `Memory migration stopped: #${ROOT_CONVERSATION_ID} and @ultimate (#${ultimate}) both hold ${clash.join(', ')} with different content; delete one with remember, then restart`,
    )
  const merged = new Set([...Object.keys(target.memories), ...slugs]).size
  if (merged > MEMORY_LIMIT)
    throw new Error(
      `Memory migration stopped: ${merged} memories exceed the limit of ${MEMORY_LIMIT}; delete some with remember, then restart`,
    )
  for (const slug of slugs) target.memories[slug] = root.memories[slug]
  root.memories = {}
}
