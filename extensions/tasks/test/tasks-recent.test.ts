import type { JsonValue } from '@earendil-works/chord/json'
import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import type { CallRow } from '../../../server/trace.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

const call = (
  n: number,
  name: string,
  extra: Partial<CallRow> = {},
): CallRow & { seq: number } => ({
  seq: n,
  id: `c${n}`,
  trace: `t${n}`,
  at: new Date(Date.UTC(2026, 10, 30, 12, 0, n)).toISOString(),
  ms: 10,
  caller: 'ui',
  callee: name.split('/')[0],
  kind: 'action',
  name,
  ok: true,
  ...extra,
})
const recent = (rows: (CallRow & { seq: number })[]) =>
  actions.recent(
    null as JsonValue,
    {
      host: createTestExtensionHost({ trace: { page: () => ({ rows, last: rows.length }) } }),
    } as unknown as ActionContext,
  )

it('lists the newest top-level calls, one row per repeated success, every failure on its own', () => {
  const rows = recent([
    call(9, 'instance/list'),
    call(8, 'tasks/started'),
    call(7, 'read-aloud/speak', { ms: 2400, conversation: 1 as never }),
    call(6, 'workspaces.get', { parent: 'c5', kind: 'service' }),
    call(5, 'instance/list'),
    call(4, 'read-aloud/speak', { ok: false, error: 'Gemini voice: HTTP 429' }),
    call(3, 'read-aloud/speak'),
  ])
  expect(rows.map(({ id, name, ok, times }) => ({ id, name, ok, times }))).toEqual([
    { id: 'c9', name: 'instance/list', ok: true, times: 2 },
    { id: 'c7', name: 'read-aloud/speak', ok: true, times: 2 },
    { id: 'c4', name: 'read-aloud/speak', ok: false, times: undefined },
  ])
  expect(rows[2].error).toBe('Gemini voice: HTTP 429')
})

it('stops at 20 rows', () => {
  const rows = recent(Array.from({ length: 30 }, (_, n) => call(30 - n, `x/a${n}`)))
  expect(rows.map((row) => row.name)).toEqual(Array.from({ length: 20 }, (_, n) => `x/a${n}`))
})
