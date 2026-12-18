import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Transcript } from '../../../../web/src/sdk/solid.ts'
import type { EntryRecord } from '../../../../web/src/sdk/solid.ts'
import { createTranscriptFrame } from '../../../../web/src/sdk/transcript-frame.ts'
import { MessageUsage } from '../../message-usage.solid.tsx'

const entry = {
  id: 91,
  kind: 'pi.assistant',
  model: [
    {
      role: 'assistant',
      provider: 'openai-codex',
      model: 'gpt-6.2-sol',
      stopReason: 'stop',
      timestamp: 0,
      content: [],
      usage: {
        input: 17000,
        output: 16,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 17016,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.002 },
      },
    },
  ],
} as unknown as EntryRecord

it('closes the usage tip as soon as the pointer leaves the text, even towards the tip', async () => {
  const { frame } = createTranscriptFrame(() => [entry])
  const container = renderSolid(() => (
    <Transcript value={frame}>
      <MessageUsage entry={entry} />
    </Transcript>
  ))
  flush()
  const trigger = container.querySelector('[aria-label="Usage for message #91"]')!
  const tip = () => container.querySelector('[role="tooltip"][data-open]')
  const pointer = (type: string) =>
    trigger.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', clientX: 0, clientY: 0 }))

  pointer('pointerenter')
  await settle()
  flush()
  expect(tip()?.textContent).toContain('openai-codex/gpt-6.2-sol')

  pointer('pointerleave')
  await settle()
  flush()
  expect(tip()).toBeNull()

  pointer('pointerenter')
  await settle()
  flush()
  expect(tip()).not.toBeNull()
})
