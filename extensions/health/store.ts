import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJson } from '../../lib/json-file.ts'
import { settled } from '../../lib/errors.shared.ts'
import { expiredCredential, httpsOrigin } from '../../lib/expired-credential.ts'
import type { ProviderHealth } from './refs.ts'

type EpochMilliseconds = number

export interface HealthEntry {
  lastOk?: EpochMilliseconds
  lastFail?: EpochMilliseconds
  error?: string
  renew?: string
  lastUsed?: EpochMilliseconds
  lastAuth?: EpochMilliseconds
  billing?: EpochMilliseconds[]
  transient?: EpochMilliseconds[]
}

export type HealthFile = { providers: Record<string, HealthEntry> }

export const healthPath = (userHome: string) => join(userHome, '.ultimate/health.json')

const MAX_TIMESTAMP_FIELDS = ['lastOk', 'lastFail', 'lastUsed', 'lastAuth'] as const

export const STREAK = 3
export const STREAK_WINDOW = 5 * 60_000
export const STALE = 24 * 60 * 60_000

const SAFE_ERROR_WORDS = new Set([
  'invalid_grant',
  'invalid_token',
  'invalid_client',
  'invalid_request',
  'invalid_api_key',
  'unauthorized_client',
  'access_denied',
  'authentication_error',
  'permission_error',
  'insufficient_quota',
  'rate_limit_error',
  'rate_limit_exceeded',
  'usage_limit_reached',
  'overloaded_error',
  'api_error',
  'server_error',
  'not_found_error',
  'model_not_found',
  'invalid_request_error',
  'context_length_exceeded',
  'request_too_large',
  'unauthorized',
  'forbidden',
  'expired',
  'revoked',
  'token_expired',
  'overloaded',
  'timeout',
  'aborted',
  'quota',
  'unavailable',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
])

export function sanitize(error: string, stalledModel?: string) {
  if (
    stalledModel &&
    (error === `stalled ${stalledModel}` ||
      error.startsWith(`Model stream stalled: ${stalledModel} `))
  )
    return `stalled ${stalledModel}`
  const parts: string[] = []
  const status =
    /^\s*([45]\d\d)\b|\b(?:status|http)[\s:=]*([45]\d\d)\b|\berror \(([45]\d\d)\)/i.exec(error)
  if (status) parts.push(status[1] ?? status[2] ?? status[3])
  for (const word of error.split(/[^A-Za-z_]+/)) {
    const known = SAFE_ERROR_WORDS.has(word)
      ? word
      : SAFE_ERROR_WORDS.has(word.toLowerCase())
        ? word.toLowerCase()
        : ''
    if (known && !parts.includes(known)) parts.push(known)
    if (parts.length >= 5) break
  }
  return parts.length ? parts.join(' ') : 'request failed'
}

const AUTH = new Set([
  '401',
  '403',
  'invalid_grant',
  'invalid_token',
  'invalid_client',
  'invalid_api_key',
  'unauthorized_client',
  'access_denied',
  'authentication_error',
  'permission_error',
  'unauthorized',
  'forbidden',
  'expired',
  'revoked',
  'token_expired',
])
const CAPACITY = new Set([
  '429',
  '529',
  'overloaded_error',
  'overloaded',
  'rate_limit_error',
  'rate_limit_exceeded',
  'usage_limit_reached',
  'insufficient_quota',
  'quota',
])

const REFUSED_REQUEST = new Set([
  '400',
  '413',
  '422',
  'invalid_request_error',
  'context_length_exceeded',
  'request_too_large',
])

export function failureKind(
  error: string,
): 'auth' | 'billing' | 'capacity' | 'request' | 'transient' {
  const parts = sanitize(error).split(' ')
  if (parts.some((part) => AUTH.has(part))) return 'auth'
  if (parts.includes('402')) return 'billing'
  if (parts.some((part) => CAPACITY.has(part))) return 'capacity'
  if (parts.some((part) => REFUSED_REQUEST.has(part))) return 'request'
  return 'transient'
}

const spansFailureWindow = (failures: number[]) =>
  failures.length > 0 && failures.at(-1)! - failures[0] >= STREAK_WINDOW

const streakReached = (failures: number[] | undefined, lastSuccess: number, since: number) => {
  const recent = (failures ?? []).filter((at) => at > lastSuccess && at > since)
  return recent.length >= STREAK || spansFailureWindow(recent)
}

export function failingCause(
  entry: HealthEntry,
  since = -Infinity,
): ProviderHealth['cause'] | undefined {
  const lastSuccess = entry.lastOk ?? -Infinity
  if (entry.lastAuth !== undefined && entry.lastAuth > lastSuccess) return 'auth'
  if (streakReached(entry.billing, lastSuccess, since)) return 'billing'
  if (streakReached(entry.transient, lastSuccess, since)) return 'transient'
  return undefined
}

export function state(entry: HealthEntry, since?: number): ProviderHealth['state'] {
  if (failingCause(entry, since)) return 'failing'
  return entry.lastOk !== undefined ? 'ok' : 'unknown'
}

export function apply(before: HealthEntry, update: HealthEntry): HealthEntry {
  const newestFailure = update.lastFail
  if (newestFailure === undefined) return merge(before, update)
  const kind = failureKind(update.error ?? '')
  return merge(before, {
    ...update,
    ...(kind === 'auth' ? { lastAuth: newestFailure } : {}),
    ...(kind === 'billing' ? { billing: [newestFailure] } : {}),
    ...(kind === 'transient' ? { transient: [newestFailure] } : {}),
  })
}

const mergeStreak = (a?: EpochMilliseconds[], b?: EpochMilliseconds[]) => {
  const latest = [...new Set([...(a ?? []), ...(b ?? [])])].toSorted((x, y) => x - y).slice(-STREAK)
  return latest.length ? latest : undefined
}

export function merge(a: HealthEntry, b: HealthEntry): HealthEntry {
  const merged: HealthEntry = {}
  for (const key of MAX_TIMESTAMP_FIELDS) {
    const value = Math.max(a[key] ?? -Infinity, b[key] ?? -Infinity)
    if (Number.isFinite(value)) merged[key] = value
  }
  const billing = mergeStreak(a.billing, b.billing)
  if (billing) merged.billing = billing
  const transient = mergeStreak(a.transient, b.transient)
  if (transient) merged.transient = transient
  const newestFailure = (b.lastFail ?? -Infinity) >= (a.lastFail ?? -Infinity) ? b : a
  const error = newestFailure.error ?? (newestFailure === b ? a.error : b.error)
  if (merged.lastFail !== undefined && error !== undefined) merged.error = error
  if (merged.lastFail !== undefined && newestFailure.renew !== undefined)
    merged.renew = newestFailure.renew
  return merged
}

const stamp = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

function parseOrEmptyHealthFile(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

const readStreak = (value: unknown) => {
  if (!Array.isArray(value)) return undefined
  const times = value.filter((at): at is number => stamp(at) !== undefined)
  return times.length ? times.toSorted((x, y) => x - y).slice(-STREAK) : undefined
}

export async function readFileHealth(userHome: string): Promise<HealthFile> {
  const text = await readFile(healthPath(userHome), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return '{}'
    },
  )
  const parsed = parseOrEmptyHealthFile(text)
  const providers: Record<string, HealthEntry> = {}
  const raw =
    parsed && typeof parsed === 'object' && 'providers' in parsed ? parsed.providers : undefined
  if (raw && typeof raw === 'object')
    for (const [provider, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const fields = value as Record<string, unknown>
      const entry: HealthEntry = {}
      for (const key of MAX_TIMESTAMP_FIELDS) {
        const at = stamp(fields[key])
        if (at !== undefined) entry[key] = at
      }
      if (typeof fields.error === 'string')
        entry.error = sanitize(fields.error, /^stalled (\S+)$/.exec(fields.error)?.[1])
      const renew = typeof fields.renew === 'string' ? httpsOrigin(fields.renew) : undefined
      if (renew) entry.renew = renew
      const billing = readStreak(fields.billing)
      if (billing) entry.billing = billing
      const transient = readStreak(fields.transient)
      if (transient) entry.transient = transient
      providers[provider] = entry
    }
  return { providers }
}

export const toHealth = (file: HealthFile, now: number): ProviderHealth[] =>
  Object.entries(file.providers)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([provider, entry]) => {
      const { lastAuth: _auth, billing: _billing, transient: _transient, ...publicHealth } = entry
      const streakExpiryCutoff = now - STALE
      const cause = failingCause(entry, streakExpiryCutoff)
      return {
        provider,
        state: state(entry, streakExpiryCutoff),
        ...(cause ? { cause } : {}),
        ...publicHealth,
      }
    })

export async function readHealth(userHome: string, now = Date.now()): Promise<ProviderHealth[]> {
  return toHealth(await readFileHealth(userHome), now)
}

const processWriteQueue = new Map<string, Promise<unknown>>()

export async function record(
  userHome: string,
  provider: string,
  update: HealthEntry,
  model?: string,
): Promise<Flip> {
  const renew = update.error === undefined ? undefined : expiredCredential(update.error)?.renewAt
  const clean =
    update.error === undefined
      ? update
      : {
          ...update,
          error: sanitize(update.error, model && `${provider}/${model}`),
          ...(renew ? { renew } : {}),
        }
  let flip: Flip = { provider, from: 'unknown', to: 'unknown' }
  await serializeHealthWrite(userHome, (file) => {
    const before = file.providers[provider] ?? {}
    const after = apply(before, clean)
    file.providers[provider] = after
    const to = state(after)
    flip = {
      provider,
      from: state(before),
      to,
      ...(to === 'failing' && after.error ? { error: after.error } : {}),
    }
  })
  return flip
}

export type Flip = {
  provider: string
  from: ProviderHealth['state']
  to: ProviderHealth['state']
  error?: string
}

export async function reset(userHome: string, providers: string[]): Promise<Flip[]> {
  const flips: Flip[] = []
  await serializeHealthWrite(userHome, (file) => {
    for (const provider of providers) {
      flips.push({ provider, from: state(file.providers[provider] ?? {}), to: 'unknown' })
      delete file.providers[provider]
    }
  })
  return flips
}

function serializeHealthWrite(userHome: string, change: (file: HealthFile) => void) {
  const path = healthPath(userHome)
  const operation = settled(processWriteQueue.get(path) ?? Promise.resolve()).then(async () => {
    const file = await readFileHealth(userHome)
    change(file)
    await writeJson(path, file)
    return file
  })
  processWriteQueue.set(path, operation)
  return operation
}
