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
import { store } from '../../web/src/sdk/client.ts'
import { ConversationScope } from '../../web/src/sdk/solid.ts'
import { renderSolid } from './solid-dom-setup.ts'

const view = (provider: string, modelId: string, thinkingLevel: string) =>
  ({
    conversation: { id: 7 },
    entries: [],
    docs: { 'pi.agent': { model: { provider, modelId }, thinkingLevel } },
  }) as unknown as StreamedView

it("follows the conversation's model when Get ready changes it", () => {
  // Pre-release first-run preview, 2026-12-11: after Continue the header showed Opus 5.5 high while this line kept
  // the earlier fallback model until a reload.
  const listeners: (() => void)[] = []
  vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
    listeners.push(listener)
    return () => {}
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
  expect(container.textContent).toContain('openai-codex/fallback · off')

  state.mockReturnValue({ ...base, viewsOf: { 7: view('claude-code', 'chosen', 'high') } })
  for (const listener of listeners) listener()
  flush()
  expect(container.textContent).toContain('claude-code/chosen · high')
})
