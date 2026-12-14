import type { EntryRecord } from '@earendil-works/pi-durable'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { familiesCache } from '../../../models/family-state.web.ts'
import type { FamiliesView } from '../../../models/refs.ts'
import { Speaker } from '../../speaker.solid.tsx'

const state = vi.hoisted(() => ({
  family: null as string | null,
  label: 'coordinator' as string | undefined,
  standing: {} as Record<string, number> | undefined,
}))
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  api: { action: () => new Promise(() => {}) },
  useDocOf: (_id: unknown, ref: { kind: string }) => () =>
    ref.kind === 'models.family' ? { name: state.family } : state.standing,
  useConversationSummary: () => () => ({ label: state.label }),
}))

const entry = {
  id: 171,
  conversationId: parseConversationId(120),
  kind: 'pi.assistant',
} as EntryRecord

beforeEach(() => {
  familiesCache.set({
    families: [
      { name: 'default', color: 'violet', builtin: true },
      { name: 'lead', color: 'orange', builtin: false },
    ],
  } as FamiliesView)
})

it('names a pinned worker by its role, never as the default family', () => {
  Object.assign(state, { family: null, label: 'worker' })
  const view = renderSolid(() => <Speaker core="Final answer" entry={entry} />)
  flush()
  expect(view.querySelector('[data-speaker]')!.textContent).toBe('WWorker')
  expect(view.querySelector('[data-speaker="default"]')).toBeNull()
})

// A cold load at phone speed showed "✓ Final answer" for about 0.5 s before the standing agent's name arrived.
it('shows no heading until it knows whether a standing agent speaks', () => {
  Object.assign(state, { family: null, label: undefined, standing: undefined })
  const view = renderSolid(() => <Speaker core="Final answer" entry={entry} />)
  flush()
  expect(view.textContent).not.toContain('Final answer')
  state.standing = { ultimate: 120 }
  view.remove()
  const loaded = renderSolid(() => <Speaker core="Final answer" entry={entry} />)
  flush()
  expect(loaded.querySelector('[data-speaker="ultimate"]')).not.toBeNull()
})
