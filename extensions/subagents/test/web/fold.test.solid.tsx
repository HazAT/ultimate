import type { EntryRecord } from '@earendil-works/pi-durable'
import type { ToolCall } from '@earendil-works/pi-ai'
import { expect, it } from 'vitest'
import { compactRows } from '@/app/compact.ts'
import subagents from '../../web.solid.tsx'

const keeps = (call: ToolCall) =>
  (subagents.compact?.tools ?? []).some((tool) =>
    typeof tool === 'string' ? tool === call.name : tool(call, {}),
  )

let nextId = 1
const assistant = (stopReason: string, ...calls: [string, object][]) =>
  ({
    id: nextId++,
    conversationId: 1,
    kind: 'pi.assistant',
    model: [
      {
        role: 'assistant',
        stopReason,
        content: calls.map(([name, args], index) => ({
          type: 'toolCall',
          id: `call-${nextId}-${index}`,
          name,
          arguments: args,
        })),
      },
    ],
  }) as unknown as EntryRecord

it('ends the work fold at a subagent start, which stands between folds, while waits and messages fold in', () => {
  const rows = compactRows(
    [
      assistant('toolUse', ['read', { path: 'a.ts' }]),
      assistant('toolUse', ['subagent', { agent: 'scout', task: 'Look' }]),
      assistant('toolUse', ['bash', { command: 'ls' }], ['subagent', { action: 'wait', id: 4 }]),
      assistant(
        'toolUse',
        ['subagent', { action: 'start', agent: 'worker', task: 'A' }],
        ['subagent', { action: 'start', agent: 'worker', task: 'B' }],
      ),
      assistant('toolUse', ['subagent', { action: 'message', id: 4, text: 'go' }]),
    ],
    keeps,
  )
  expect(
    rows.map((row) =>
      'work' in row
        ? `[${row.work.map((part) => part.entry.id).join(' ')}]`
        : `${row.entry.id}${row.blocks ? `:${row.blocks.join(',')}` : ''}`,
    ),
  ).toEqual(['[1]', '2', '[3]', '4', '[5]'])
})
