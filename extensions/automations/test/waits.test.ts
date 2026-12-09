import { expect, it } from 'vitest'
import { waitsOn } from '../../../lib/waits.web.ts'
import type { AutomationListItem } from '../refs.ts'
import { timerWaits } from '../armed.web.ts'

it('waits only on a one-shot timer, never on a recurring schedule', () => {
  const base = {
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    fires: 0,
    nextAt: 200,
    trigger: '',
  }
  const cleanup: AutomationListItem = {
    ...base,
    id: 'cleanup',
    name: 'Cleanup',
    schedule: { kind: 'every', ms: 14 * 86_400_000 },
    subscribers: ['ultimate'],
  }
  const check: AutomationListItem = {
    ...base,
    id: 'check',
    name: 'Check result',
    schedule: { kind: 'at', time: new Date(200).toISOString() },
    subscribers: ['ultimate'],
  }
  const standing = { ultimate: 5 }
  expect(waitsOn(5, { messages: [], automations: timerWaits([cleanup], standing) })).toBeUndefined()
  expect(
    waitsOn(5, {
      messages: [],
      automations: timerWaits([cleanup, check], standing),
    }),
  ).toEqual({
    on: 'timer',
    name: 'Check result',
    at: 200,
  })
})
