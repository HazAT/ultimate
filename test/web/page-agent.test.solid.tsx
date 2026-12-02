import { expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { createUiAgent } from '../../web/src/sdk/agent.ts'
import type { Api } from '../../web/src/sdk/api.ts'
import { createControlWaiter } from '../../web/src/sdk/controls.ts'
import { createStore } from '../../web/src/sdk/store.ts'
import { createTestHook } from '../../web/src/sdk/test-hook.ts'
import { allowAgentNameCollisions, renderSolid } from './solid-dom-setup.ts'

// Side chat's `ui` act on 'System' had no exact-label resolution: ui-sdk refuses the label as naming two
// components while a transcript row 'Read live-system.png' sits open beside the System button.
it('acts on the control a label names exactly, beside an open one holding it as a word', async () => {
  let pressed = 'none'
  renderSolid(() => (
    <>
      <Button aria-label="System" onClick={() => (pressed = 'system')}>
        System
      </Button>
      <Collapsible defaultOpen aria-label="Read live-system.png">
        <CollapsibleTrigger>read live-system.png</CollapsibleTrigger>
        <CollapsibleContent>image</CollapsibleContent>
      </Collapsible>
    </>
  ))
  const result = await createUiAgent().act({ steps: [{ ref: 'System', action: 'press' }] })
  expect(result).toMatchObject({ ok: true })
  expect(pressed).toBe('system')
})

// 73 of 113 browser-tool failures were waits on a control that was missing or named twice; the timeout said only
// "no component named …", so agents retried the same stale label.
it('a timed-out control wait lists the close labels, and says when a label names two controls', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    allowAgentNameCollisions('the duplicate is what this test waits on', 'Save')
    renderSolid(() => (
      <>
        <Button>Save</Button>
        <Button>Save</Button>
        <Button>Open dictation</Button>
        <Button>Archive</Button>
      </>
    ))
    const agent = createUiAgent()
    const hook = createTestHook(
      createStore(),
      {} as Api,
      agent,
      { flush: async () => undefined },
      createControlWaiter(agent.bridge, Promise.resolve(), () => Promise.resolve()),
    )
    const timedOut = async (label: string) => {
      const waiting = hook.until({ ui: label }, { timeoutMs: 1000 }).catch(String)
      await vi.advanceTimersByTimeAsync(1000)
      return waiting
    }
    expect(await timedOut('Open voice')).toMatch(
      /Timed out after 1s: none named Open voice; close: Open dictation \(c\d+\)$/,
    )
    expect(await timedOut('Save')).toMatch(
      /Timed out after 1s: duplicate: 2 controls are named Save \(c\d+, c\d+\); wait on one ref$/,
    )
  } finally {
    vi.useRealTimers()
  }
})
