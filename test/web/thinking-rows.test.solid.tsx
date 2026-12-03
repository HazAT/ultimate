import type { AssistantMessage } from '@earendil-works/pi-ai'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportCompact: () => {},
  }
})

import { AssistantView } from '../../web/src/app/entry.solid.tsx'
import { renderSolid } from './solid-dom-setup.ts'

// Claude Code streams a long "thinking" block and then a short "narration" block back to back;
// both end together, so the second one is stamped 0 ms.
it('folds adjacent thinking blocks into one row with the summed duration', () => {
  const message = {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'Working out the design.', startedAt: 0, durationMs: 26_000 },
      { type: 'thinking', thinking: 'Then check the tests.', startedAt: 26_000, durationMs: 0 },
      { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } },
    ],
    stopReason: 'toolUse',
    timestamp: 0,
  } as unknown as AssistantMessage
  const container = renderSolid(() => (
    <AssistantView busy={false} message={message} results={new Map()} slots={new Map()} />
  ))
  flush()
  const rows = [...container.querySelectorAll('.group\\/reasoning')]
  expect(rows).toHaveLength(1)
  expect(rows[0].textContent).toBe('Thought· 26sWorking out the design.')
  rows[0].querySelector('button')!.click()
  flush()
  expect(rows[0].textContent).toContain('Then check the tests.')
})

it('renders each text block of a final answer on its own when no extension wraps it', () => {
  const message = {
    role: 'assistant',
    content: [
      { type: 'text', text: '```ts\nconst open = 1' },
      { type: 'text', text: 'Plain prose after.' },
    ],
    stopReason: 'stop',
    timestamp: 0,
  } as unknown as AssistantMessage
  const entry = { id: 30, conversationId: 7, kind: 'pi.assistant', model: [message] }
  const container = renderSolid(() => (
    <AssistantView
      busy={false}
      entry={entry as never}
      message={message}
      results={new Map()}
      slots={new Map()}
    />
  ))
  flush()
  expect([...container.querySelectorAll('pre')].map((pre) => pre.textContent)).toEqual([
    'const open = 1',
  ])
  expect(container.querySelector('p')?.textContent).toBe('Plain prose after.')
})
