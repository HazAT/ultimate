import type { AssistantMessage } from '@earendil-works/pi-ai'
import { expect, it } from 'vitest'
import { claudeReading, codexReading } from '../readings.ts'
import { CODEX_EVERY, codexDue } from '../server.ts'

const now = Date.parse('2026-11-29T12:00:00Z')

it('keeps the windows of a Claude Code rate-limit diagnostic', () => {
  const message = {
    diagnostics: [
      { type: 'claude-code.turn-relay', timestamp: now, details: {} },
      {
        type: 'claude-code.rate-limit',
        timestamp: now,
        details: {
          status: 'allowed',
          resetsAt: 1796310000,
          rateLimitType: 'seven_day',
          unifiedWindows: {
            seven_day: { utilization: 0.49, resetsAt: 1796310000, status: 'allowed' },
            five_hour: { utilization: 1, resetsAt: 1795960000, status: 'rejected' },
          },
        },
      },
    ],
  } as unknown as AssistantMessage
  expect(claudeReading(message, now)).toEqual({
    at: now,
    windows: [
      { name: 'seven_day', used: 49, resetsAt: 1796310000_000 },
      { name: 'five_hour', used: 100, resetsAt: 1795960000_000, limited: true },
    ],
  })
  expect(claudeReading({ diagnostics: [] } as unknown as AssistantMessage, now)).toBeUndefined()
})

it('reads the Codex usage response', () => {
  const body = {
    plan_type: 'pro',
    rate_limit: {
      primary_window: {
        used_percent: 65,
        limit_window_seconds: 604800,
        reset_at: 1796194809,
      },
      secondary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: 1795960000 },
    },
  }
  expect(codexReading(body, now)).toEqual({
    at: now,
    plan: 'pro',
    windows: [
      { name: 'seven_day', used: 65, resetsAt: 1796194809_000 },
      { name: 'five_hour', used: 12, resetsAt: 1795960000_000 },
    ],
  })
  expect(() => codexReading('<html>', now)).toThrow('unexpected response')
})

it('asks Codex at most once every 10 minutes, failed asks included', () => {
  expect(codexDue(undefined, undefined, now)).toBe(true)
  expect(codexDue({ at: now - CODEX_EVERY + 1, windows: [] }, undefined, now)).toBe(false)
  expect(codexDue({ at: now - CODEX_EVERY, windows: [] }, undefined, now)).toBe(true)
  expect(codexDue({ at: now - CODEX_EVERY, windows: [] }, now - 1, now)).toBe(false)
})
