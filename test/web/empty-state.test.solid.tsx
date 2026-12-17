import type { ConversationId } from '@earendil-works/pi-durable'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import type { StreamedView } from '../../shared/protocol.ts'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportWhen: () => {},
  }
})

import { EmptyState } from '../../web/src/app/empty-state.solid.tsx'
import { registry, store } from '../../web/src/sdk/client.ts'
import { ConversationScope, FirstRunSetup } from '../../web/src/sdk/solid.ts'
import { provide } from '../../web/src/sdk/types.ts'
import { renderSolid } from './solid-dom-setup.ts'

const view = (provider: string, modelId: string, thinkingLevel: string) =>
  ({
    conversation: { id: 7 },
    entries: [],
    docs: { 'pi.agent': { model: { provider, modelId }, thinkingLevel } },
  }) as unknown as StreamedView

const listeners: (() => void)[] = []
vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
  listeners.push(listener)
  return () => {}
})

it("follows the conversation's model when Get ready changes it", () => {
  // Pre-release first-run preview, 2026-12-11: after Continue the header showed Opus 5.5 high while this line kept
  // the earlier fallback model until a reload.
  const state = vi.spyOn(store, 'getState')
  const base = store.getState()
  state.mockReturnValue({ ...base, viewsOf: { 7: view('openai-codex', 'fallback', 'off') } })
  const container = renderSolid(() => (
    <ConversationScope value={7 as ConversationId}>
      <EmptyState />
    </ConversationScope>
  ))
  flush()
  expect(container.textContent).toContain('openai-codex/fallback · off')

  state.mockReturnValue({ ...base, viewsOf: { 7: view('claude-code', 'chosen', 'high') } })
  for (const listener of listeners) listener()
  flush()
  expect(container.textContent).toContain('claude-code/chosen · high')
})

it('says the model is not chosen yet while first-run setup runs, and offers setup with no model at all', async () => {
  // Fresh first run, 2026-12-16: before Continue the card showed the fallback gpt-5.6-luna while Get ready offered Opus
  // 5.5; without a login it said "none configured" and nothing led back to setup once Get ready was closed.
  const choosing = true
  const open = vi.fn<() => void>()
  await registry.setLoaders({
    'extensions/onboarding/web.solid.tsx': async () => ({
      default: { provides: [provide(FirstRunSetup, () => () => ({ choosing, open }))] },
    }),
  })
  const state = vi.spyOn(store, 'getState')
  const base = store.getState()
  state.mockReturnValue({ ...base, viewsOf: { 7: view('openai-codex', 'fallback', 'off') } })
  const container = renderSolid(() => (
    <ConversationScope value={7 as ConversationId}>
      <EmptyState />
    </ConversationScope>
  ))
  flush()
  expect(container.textContent).toContain('not chosen yet')
  expect(container.textContent).not.toContain('fallback')

  state.mockReturnValue({
    ...base,
    viewsOf: { 7: { conversation: { id: 7 }, entries: [], docs: { 'pi.agent': {} } } as never },
  })
  for (const listener of listeners) listener()
  flush()
  const connect = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Connect a provider',
  )
  expect(container.textContent).toContain('Connect a provider')
  connect!.click()
  expect(open).toHaveBeenCalledOnce()
})
