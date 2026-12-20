import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('@/sdk/solid', async (original) => {
  const { createSignal } = await import('solid-js')
  return {
    ...(await original<typeof import('@/sdk/solid')>()),
    api: { action: () => new Promise(() => undefined) },
    useAction: () => ({
      data: () => [
        {
          id: 'openai',
          label: 'OpenAI',
          voices: ['cedar', 'marin'].map((id) => ({ id, label: id })),
          ready: true,
        },
        { id: 'local-demo', label: 'Local demo', voices: [{ id: 'a', label: 'a' }], ready: true },
      ],
      refetch: async () => undefined,
    }),
    useEvent: () => undefined,
    useSystem: () => () => undefined,
    useUiState: (key: string, initial: unknown) =>
      createSignal<unknown>(
        key === 'ext.speech.voice' ? { provider: 'openai', id: 'cedar' } : initial,
      ),
  }
})
vi.stubGlobal('speechSynthesis', {
  cancel() {},
  speak() {},
  getVoices: () => [{ name: 'Test voice' }],
  addEventListener() {},
})
vi.stubGlobal('SpeechSynthesisUtterance', EventTarget)

const { PlaybackBar } = await import('../../bar.solid.tsx')
const { voices } = await import('../../../speech/ui.solid.tsx')
const agent = createAgent()

it("the playback bar's speed opens the voice of every speech provider and the speed", async () => {
  const view = renderSolid(() => (
    <>
      <PlaybackBar name="Composer" status="Reading" toggle={() => undefined} />
      <PlaybackBar name="Voice dock" status="Speaking" toggle={() => undefined} />
    </>
  ))
  await settle()
  const trigger = view.querySelector<HTMLElement>('[aria-label="Speech settings in Composer"]')!
  expect(trigger.textContent).toBe('1.1×')
  trigger.click()
  flush()
  expect(
    document.querySelector('[aria-label="Speech settings options in Composer"]'),
  ).not.toBeNull()
  await expectDistinctAgentNames(agent)
  await agent.act({
    steps: [{ ref: 'OpenAI voice in Composer', action: 'setValue', args: ['marin'] }],
  })
  expect(voices.chosen()).toEqual({ provider: 'openai', id: 'marin' })
  await agent.act({ steps: [{ ref: 'Speech speed in Composer', action: 'setValue', args: [1.5] }] })
  flush()
  expect(trigger.textContent).toBe('1.5×')
  await agent.act({
    steps: [{ ref: 'Speech voice in Composer', action: 'setValue', args: ['local-demo'] }],
  })
  flush()
  expect(voices.chosen()).toEqual({ provider: 'local-demo', id: 'a' })
  expect(document.querySelector('[aria-label="Local demo voice in Composer"]')).not.toBeNull()
  await agent.act({
    steps: [{ ref: 'Speech voice in Composer', action: 'setValue', args: ['system'] }],
  })
  flush()
  expect(voices.chosen()).toEqual({ provider: 'system', id: 'default' })
  expect(document.querySelector('[aria-label="OpenAI voice in Composer"]')).toBeNull()
})
