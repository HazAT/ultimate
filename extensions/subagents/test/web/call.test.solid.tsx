import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('@/sdk/solid', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/sdk/solid')>()
  return {
    ...original,
    useConversationSummary: () => () => ({ id: 34, label: 'scout', busy: false }),
    useDocOf: (_conversation: unknown, ref: { kind: string }) => () =>
      ref.kind === 'subagents.runs'
        ? { '34': { model: 'openai-codex/gpt-6-sol', thinking: 'low', agent: 'scout' } }
        : null,
  }
})

import type { ToolCallView } from '@/sdk/solid'
import { SubagentCall } from '../../call.solid.tsx'

it('shows who a start went to, what it runs on and where it stands', () => {
  const call: ToolCallView = {
    id: 'call-start1',
    name: 'subagent',
    args: { agent: 'scout', task: 'Count the files', background: true },
    status: 'done',
    output: 'Started subagent 34. Its report wakes you when it answers; no need to call notify.',
    images: [],
    diagnostics: [],
    details: { conversationId: 34 as ConversationId, background: true },
  }
  const container = renderSolid(() => <SubagentCall call={call} core={null} />)
  const text = container.textContent ?? ''
  expect(container.querySelector('[aria-label^="Open the scout definition"]')?.textContent).toBe(
    'scout',
  )
  expect(text).toContain('#34')
  expect(text).toContain('openai-codex/gpt-6-sol · low')
  expect(text).toContain('sent')
  expect(text).toContain('Count the files')
  expect(text).not.toContain('Its report wakes you')
})
