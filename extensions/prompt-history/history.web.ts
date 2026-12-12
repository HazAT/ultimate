import { meansNone } from '../../lib/errors.shared.ts'

export type Prompt = { text: string; conversationId: number; at: number }

export const LIMIT = 500

export type UserEntry = {
  kind: string
  conversationId: number
  data?: unknown
  model?: readonly { role?: string; content?: unknown; timestamp?: number }[]
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      const block = record(part)
      return block?.type === 'text' && typeof block.text === 'string' ? block.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

export function promptOf(entry: UserEntry): Prompt | undefined {
  if (entry.kind !== 'pi.user') return undefined
  const data = record(entry.data)
  if (typeof data?.device !== 'string' || !data.device) return undefined
  const message = entry.model?.[0]
  const text = (typeof data.typed === 'string' ? data.typed : textOf(message?.content)).trim()
  if (!text || typeof message?.timestamp !== 'number') return undefined
  return { text, conversationId: entry.conversationId, at: message.timestamp }
}

export function promptsIn(entries: readonly UserEntry[]): Prompt[] {
  const found: Prompt[] = []
  for (const entry of entries) {
    const prompt = entry.kind === 'pi.user' ? promptOf(entry) : undefined
    if (prompt) found.push(prompt)
  }
  return found
}

export function merge(
  history: readonly Prompt[],
  added: readonly Prompt[],
  limit = LIMIT,
): Prompt[] {
  const byText = new Map<string, Prompt>()
  for (const prompt of [...history, ...added]) {
    const text = prompt.text.trim()
    if (!text) continue
    const kept = byText.get(text)
    if (!kept || prompt.at > kept.at) byText.set(text, { ...prompt, text })
  }
  return [...byText.values()].toSorted((a, b) => b.at - a.at).slice(0, limit)
}

export const sameHistory = (a: readonly Prompt[], b: readonly Prompt[]) =>
  a.length === b.length &&
  a.every((prompt, index) => {
    const other = b[index]
    return (
      prompt.at === other.at &&
      prompt.text === other.text &&
      prompt.conversationId === other.conversationId
    )
  })

export function parse(stored: string | null): Prompt[] {
  const kept: Prompt[] = []
  for (const item of storedList(stored) ?? []) {
    const prompt = record(item)
    if (
      typeof prompt?.text === 'string' &&
      typeof prompt.conversationId === 'number' &&
      typeof prompt.at === 'number' &&
      Number.isFinite(prompt.at)
    )
      kept.push({ text: prompt.text, conversationId: prompt.conversationId, at: prompt.at })
  }
  return merge([], kept)
}

export type Forgotten = { hash: string; at: number }

export const FORGOTTEN_LIMIT = 1000

export function hashOf(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function without(history: readonly Prompt[], forgotten: readonly Forgotten[]): Prompt[] {
  if (!forgotten.length) return [...history]
  const upTo = new Map<string, number>()
  for (const { hash, at } of forgotten) upTo.set(hash, Math.max(upTo.get(hash) ?? at, at))
  return history.filter((prompt) => {
    const deleted = upTo.get(hashOf(prompt.text))
    return deleted === undefined || prompt.at > deleted
  })
}

export function parseForgotten(stored: string | null): Forgotten[] {
  const kept: Forgotten[] = []
  for (const item of storedList(stored) ?? []) {
    const entry = record(item)
    if (
      typeof entry?.hash === 'string' &&
      typeof entry.at === 'number' &&
      Number.isFinite(entry.at)
    )
      kept.push({ hash: entry.hash, at: entry.at })
  }
  return kept
}

function storedList(stored: string | null): unknown[] | undefined {
  if (!stored) return undefined
  try {
    const value: unknown = JSON.parse(stored)
    return Array.isArray(value) ? value : undefined
  } catch (error) {
    return meansNone(error)
  }
}
