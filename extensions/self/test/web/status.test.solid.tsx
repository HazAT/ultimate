import { expect, it, onTestFinished, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { allowAgentNameCollisions, renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { act, agent, approval, restart, system, tick } from './status-harness.ts'
import { CoreStale } from '../../status.solid.tsx'
import { uiState } from '../../../../web/src/sdk/client.ts'
import { shellKeys } from '../../../../web/src/sdk/actions.ts'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { DrainingInfo } from '../../../../shared/protocol.ts'

const draining = (): DrainingInfo => ({
  since: Date.now() - 65_000,
  reason: 'Core landing',
  tasks: [
    {
      task: 1,
      conversationId: parseConversationId(42),
      title: 'Fix the login flow',
      what: 'bash',
      startedAt: Date.now() - 12_000,
    },
    { task: 2, conversationId: parseConversationId(43), what: 'model turn' },
  ],
})

it('lets an agent restart, check the failure, and retry', async () => {
  restart.mockImplementationOnce(() =>
    Response.json({ error: 'core did not boot' }, { status: 500 }),
  )
  restart.mockImplementationOnce(() => Response.json({ generation: 4 }))
  system({ coreStale: true })
  const container = renderSolid(() => <CoreStale />)
  await tick()
  approval.given = false
  await act('core changed · restart', 'press', undefined, false)
  expect(restart).not.toHaveBeenCalled()
  approval.given = true
  await act('core changed · restart', 'press')
  await act('restart failed', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
  expect(container.textContent).toContain('core did not boot')
  approval.given = false
  await act('Try again', 'press', undefined, false)
  expect(restart).toHaveBeenCalledTimes(1)
  approval.given = true
  await act('Try again', 'press')
  expect(restart.mock.calls).toEqual([
    ['agent', {}],
    ['agent', {}],
  ])
  expect(container.textContent).toContain('swapping to gen 4…')
  allowAgentNameCollisions(
    'ui-sdk registers both TooltipTrigger and its Button',
    'swapping to gen 4…',
  )
})

it('shows a drain, opens its tasks, and restarts anyway only once a person approves', async () => {
  restart.mockImplementationOnce(() =>
    Response.json({ error: 'supervisor refused the swap' }, { status: 500 }),
  )
  restart.mockImplementationOnce(() => Response.json({ generation: 4 }))
  system({ coreStale: true, draining: draining() })
  const container = renderSolid(() => <CoreStale />)
  await tick()
  const trigger = container.querySelector<HTMLElement>('[data-draining]')!
  expect(trigger.getAttribute('data-draining')).toBe('2')
  expect(trigger.textContent).toBe('Draining… 2 tasks')
  expect(container.textContent).not.toContain('core changed')

  await act('Restart waiting for running tasks', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
  const popup = document.body.textContent
  expect(popup).toContain('Core landing: waiting for 2 running tasks')
  expect(popup).toContain('Fix the login flow')
  expect(popup).toContain('bash')
  expect(popup).toContain('model turn')

  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  onTestFinished(() => void vi.unstubAllGlobals())
  await act('#43', 'press')
  expect(uiState.get(shellKeys.conversation)).toBe(43)

  approval.given = false
  await act('Restart anyway', 'press', undefined, false)
  expect(restart).not.toHaveBeenCalled()
  approval.given = true
  await act('Restart anyway', 'press')
  expect(restart.mock.calls).toEqual([['agent', { force: true }]])
  expect(document.body.textContent).toContain('supervisor refused the swap')
  expect(document.body.textContent).toContain('Draining… 2 tasks')

  const anyway = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Restart anyway',
  )!
  expect(anyway.disabled).toBe(false)
  anyway.click()
  await tick(100)
  expect(restart.mock.calls.at(-1)).toEqual(['person', { force: true }])
  system({ coreStale: true })
  await tick()
  expect(container.textContent).toContain('swapping to gen 4…')
  expect(container.querySelector('[data-draining]')).toBeNull()
  allowAgentNameCollisions(
    'ui-sdk registers both TooltipTrigger and its Button',
    'swapping to gen 4…',
  )
})

it('falls back to the failure once a drain ends without a restart', async () => {
  restart.mockImplementationOnce(() =>
    Response.json({ error: 'drain was cancelled' }, { status: 500 }),
  )
  system({ draining: { ...draining(), tasks: [draining().tasks[0]] } })
  const container = renderSolid(() => <CoreStale />)
  await tick()
  expect(container.querySelector('[data-draining]')!.textContent).toBe('Draining… 1 task')
  await act('Restart waiting for running tasks', 'setOpen', [true])
  await act('Restart anyway', 'press')
  system()
  await tick()
  expect(container.querySelector('[data-draining]')).toBeNull()
  expect(container.textContent).toContain('restart failed')
})
