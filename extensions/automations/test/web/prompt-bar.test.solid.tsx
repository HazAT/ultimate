import { settle } from '@ui-sdk/core/testing'
import type { ConversationId } from '@earendil-works/pi-durable'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { PromptBar } from '../../prompt-bar.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  calls: [] as { path: string; body: unknown; source: string | null }[],
  refuse: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (!path.endsWith('/submit') && !path.startsWith('/api/extensions/'))
      return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    const source = new Headers(init?.headers).get(SOURCE_HEADER)
    harness.calls.push({ path, body: JSON.parse(init!.body as string), source })
    if (harness.refuse && path.endsWith('/submit'))
      return Response.json({ error: 'Conversation is concluded' }, { status: 409 })
    return Response.json(path.endsWith('/submit') ? {} : { result: null })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return { store, api, registry: createRegistry(), uiState: createUiState(api.updateUi) }
})

const prompt = {
  id: 'compaction-nudge',
  name: 'Compaction nudge',
  at: 1,
  title: 'Context at 41%',
  body: 'Compacting is normal.',
  actions: [
    { label: 'Self-improve, then compact', text: 'Run a self-improvement pass, then compact.' },
    { label: 'Compact now', text: 'Compact now.' },
  ],
}

it('sends the pressed action as the person, then closes the prompt; a refused send keeps it with the error', async () => {
  const container = renderSolid(() => (
    <PromptBar conversation={12 as ConversationId} prompt={prompt} />
  ))
  const press = async (label: string) => {
    ;[...container.querySelectorAll('button')].find((b) => b.textContent === label)!.click()
    await settle()
    flush()
  }
  await press('Self-improve, then compact')
  expect(harness.calls).toEqual([
    {
      path: '/api/conversations/12/submit',
      body: { text: 'Run a self-improvement pass, then compact.', whenBusy: 'followUp' },
      source: 'person',
    },
    {
      path: '/api/extensions/automations/actions/dismiss',
      body: { args: { id: 'compaction-nudge' }, conversationId: 12 },
      source: 'person',
    },
  ])

  harness.calls.length = 0
  harness.refuse = true
  await press('Compact now')
  expect(harness.calls.map(({ path }) => path)).toEqual(['/api/conversations/12/submit'])
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Conversation is concluded',
  )
  expect([...container.querySelectorAll('button')].every((b) => !b.disabled)).toBe(true)
})
