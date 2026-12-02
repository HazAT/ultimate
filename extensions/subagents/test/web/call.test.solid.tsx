import type { ConversationId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('@/sdk/solid', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/sdk/solid')>()
  return {
    ...original,
    useConversationSummary: () => () => ({ id: 34, label: 'scout', busy: false }),
    useDocOf: (_conversation: unknown, ref: { kind: string }) => () =>
      ref.kind === 'subagents.runs'
        ? {
            '34': { model: 'gpt-6-sol', provider: 'openai-codex', thinking: 'low', agent: 'scout' },
          }
        : null,
  }
})

import type { ToolCallView } from '@/sdk/solid'
import { SubagentCall } from '../../call.solid.tsx'

it('shows who a start went to, what it runs on and where it stands, keeping its warning', async () => {
  const extra =
    'Isolate: /work/34\nBranch: scout-34\nWarning: parent has uncommitted changes; they are not in the worktree.'
  const call: ToolCallView = {
    id: 'call-start1',
    name: 'subagent',
    args: { agent: 'scout', task: 'Count the files', background: true },
    status: 'done',
    output: `Started subagent 34. Its report wakes you when it answers; no need to call notify.\n${extra}`,
    images: [],
    diagnostics: [],
    details: { conversationId: 34 as ConversationId, background: true, extra },
  }
  const container = renderSolid(() => <SubagentCall call={call} core={null} />)
  expect(container.querySelector('[aria-label^="Open the scout definition"]')?.textContent).toBe(
    'scout',
  )
  const header = container.textContent ?? ''
  expect(header).toContain('#34')
  expect(header).toContain('openai-codex/gpt-6-sol · low')
  expect(header).toContain('sent')
  expect(header).toContain('Count the files')

  container
    .querySelector('[data-slot="collapsible-trigger"]')
    ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  flush()
  await settle()
  const body = container.querySelector('[data-ui="tool"][data-open]')?.textContent ?? ''
  expect(body).toContain('parent has uncommitted changes; they are not in the worktree.')
  expect(body).not.toContain('Its report wakes you')
})
