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

const subagentCall = (call: Partial<ToolCallView>): ToolCallView => ({
  id: 'call-start1',
  name: 'subagent',
  args: {},
  status: 'done',
  output: '',
  images: [],
  diagnostics: [],
  ...call,
})

async function open(container: HTMLElement) {
  container
    .querySelector('[data-slot="collapsible-trigger"]')
    ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  flush()
  await settle()
  return container.querySelector('[data-ui="tool"][data-open]')?.textContent ?? ''
}

it('shows who a start went to, what it runs on and where it stands, keeping its warning', async () => {
  const call = subagentCall({
    args: { agent: 'scout', task: 'Count the files', background: true },
    output:
      'Started subagent 34. Its report wakes you when it answers.\nIsolate: /work/34\nBranch: scout-34\nWarning: parent has uncommitted changes; they are not in the worktree.',
    details: { conversationId: 34 as ConversationId, background: true },
  })
  const container = renderSolid(() => <SubagentCall call={call} core={null} />)
  expect(container.querySelector('[aria-label^="Open the scout definition"]')?.textContent).toBe(
    'scout',
  )
  const header = container.textContent ?? ''
  expect(header).toContain('#34')
  expect(header).toContain('openai-codex/gpt-6-sol · low')
  expect(header).toContain('sent')
  expect(header).toContain('Count the files')

  const body = await open(container)
  expect(body).toContain('parent has uncommitted changes; they are not in the worktree.')
  expect(body).not.toContain('Its report wakes you')
  expect(container.querySelector('[data-ui="tool"][data-open] pre')?.textContent).toContain(
    'Isolate: /work/34\nBranch: scout-34',
  )
})

it('calls a wait recorded without an outcome done, not answered', async () => {
  const call = subagentCall({
    args: { action: 'wait', id: 34 },
    output: 'Subagent 34 ended its turn without an answer. Message it to continue.',
    details: { conversationId: 34 as ConversationId },
  })
  const container = renderSolid(() => <SubagentCall call={call} core={null} />)
  expect(container.textContent).toContain('done')
  expect(container.textContent).not.toContain('answered')
  const body = await open(container)
  expect(body).toContain('Result')
  expect(body).toContain('ended its turn without an answer')
})

it('names every child a wait on ids covers, working until all answered', async () => {
  const running = subagentCall({
    id: 'call-wait1',
    args: { action: 'wait', ids: [34, 35] },
    status: 'running',
    details: { conversationIds: [34 as ConversationId, 35 as ConversationId] },
  })
  const header = renderSolid(() => <SubagentCall call={running} core={null} />).textContent
  expect(header).toContain('2 subagents')
  expect(header).toContain('wait for #34, #35')
  expect(header).toContain('working')
  expect(header).not.toContain('scout')

  const done = subagentCall({
    id: 'call-wait2',
    args: { action: 'wait', ids: [34, 35] },
    output:
      '[subagent 34 (scout) answered] Returned model: faux/faux-1\n71 files\n\n[subagent 35 (scout) answered] Returned model: faux/faux-1\n12 tests',
    details: { conversationIds: [34 as ConversationId, 35 as ConversationId] },
  })
  const container = renderSolid(() => <SubagentCall call={done} core={null} />)
  expect(container.textContent).toContain('done')
  const body = await open(container)
  expect(body).toContain('scout #3471 files')
  expect(body).toContain('scout #3512 tests')
  expect(body).not.toContain('Returned model')
})

it.each([
  [{ agent: 'scout', task: 'Count the files' }, 'Task', 'Count the files'],
  [{ action: 'message', id: 34, text: 'Check the tests too' }, 'Message', 'Check the tests too'],
])('keeps the failed instruction in the expanded card: %j', async (args, label, instruction) => {
  const call = subagentCall({
    args,
    status: 'error',
    output: 'Subagent 34 is not running.\nTry again later.',
  })
  const container = renderSolid(() => <SubagentCall call={call} core={null} />)
  expect(container.textContent).toContain('Subagent 34 is not running.')
  expect(container.textContent).not.toContain(instruction)
  const body = await open(container)
  expect(body).toContain(label)
  expect(body).toContain(instruction)
  expect(body).toContain('Try again later.')
})

it.each([
  [
    'answered',
    {
      status: 'done',
      output: 'Returned model: openai/gpt-6\n## Result\n- **71** files',
      details: { conversationId: 34, outcome: 'answered' },
    },
    'done',
    'Result 71 files',
  ],
  [
    'unanswered',
    {
      status: 'done',
      output: 'Subagent 34 ended its turn without an answer.',
      details: { conversationId: 34, outcome: 'unanswered' },
    },
    'failed',
    'Subagent 34 ended its turn without an answer.',
  ],
  [
    'refused',
    { status: 'error', output: 'Unknown agent "scoot".' },
    'failed',
    'Unknown agent "scoot".',
  ],
] as const)(
  'sums up a finished foreground start (%s) with its outcome',
  (_case, call, status, outcome) => {
    const container = renderSolid(() => (
      <SubagentCall
        call={subagentCall({
          args: { agent: 'scout', task: 'Count the files' },
          startedAt: 1000,
          endedAt: 4500,
          ...(call as Partial<ToolCallView>),
        })}
        core={null}
      />
    ))
    expect(container.querySelector('[data-subagent-outcome]')?.textContent).toBe(outcome)
    expect(container.textContent).toContain(status)
    expect(container.textContent).toContain('3.5s')
    expect(container.textContent).not.toContain('Count the files')
  },
)
