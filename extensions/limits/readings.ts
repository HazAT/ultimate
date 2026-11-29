import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { Reading, Window } from './refs.ts'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const seconds = (value: unknown) => {
  const at = number(value)
  return at === undefined ? undefined : at * 1000
}

export function claudeReading(message: AssistantMessage, at: number): Reading | undefined {
  // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/stream.ts — the `claude-code.rate-limit` diagnostic carries Claude Code's rate_limit_info, whose unifiedWindows hold each window's utilization (0–1), resetsAt (s) and status. Drop when pi-claude-code exports a typed rate-limit reading.
  const details = message.diagnostics?.find((item) => item.type === 'claude-code.rate-limit')
    ?.details as Record<string, unknown> | undefined
  const unified = details?.unifiedWindows
  if (!isObject(unified)) return undefined
  const windows: Window[] = []
  for (const [name, value] of Object.entries(unified)) {
    if (!isObject(value)) continue
    const utilization = number(value.utilization)
    if (utilization === undefined) continue
    windows.push({
      name,
      used: utilization * 100,
      resetsAt: seconds(value.resetsAt),
      ...(value.status === 'rejected' ? { limited: true as const } : {}),
    })
  }
  return windows.length ? { at, windows } : undefined
}

const windowName = (length: number | undefined) => {
  if (length === undefined) return 'window'
  if (length === 7 * 86400) return 'seven_day'
  if (length === 5 * 3600) return 'five_hour'
  return length % 86400 === 0 ? `${length / 86400}d` : `${Math.round(length / 3600)}h`
}

export function codexReading(body: unknown, at: number): Reading {
  if (!isObject(body)) throw new Error('Codex usage: unexpected response')
  const limit = isObject(body.rate_limit) ? body.rate_limit : {}
  const windows: Window[] = []
  for (const value of [limit.primary_window, limit.secondary_window]) {
    if (!isObject(value)) continue
    const used = number(value.used_percent)
    if (used === undefined) continue
    windows.push({
      name: windowName(number(value.limit_window_seconds)),
      used,
      resetsAt: seconds(value.reset_at),
      ...(used >= 100 ? { limited: true as const } : {}),
    })
  }
  return {
    at,
    windows,
    ...(typeof body.plan_type === 'string' ? { plan: body.plan_type } : {}),
  }
}
