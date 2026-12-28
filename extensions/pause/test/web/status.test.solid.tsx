import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import {
  act,
  actions,
  agent,
  approval,
  pause,
  rateLimit,
  refetchState,
  server,
  tick,
} from './status-harness.ts'
import { Limit } from '../../entries.solid.tsx'
import { PauseDoc } from '../../refs.ts'
import { Item, Play } from '../../status.solid.tsx'
import type { EntryRecord } from '@/sdk/solid'

async function mountStatus() {
  await refetchState()
  const container = renderSolid(() => (
    <>
      <Item />
      <Play />
    </>
  ))
  await tick()
  return container
}

async function openPause() {
  await act('Pause or continue all work', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
}

it('lets an agent open Pause, set auto-play minutes, and pause the host', async () => {
  const container = await mountStatus()
  expect(
    agent
      .snapshot()
      .filter((entry) => !entry.offPage)
      .map((entry) => entry.component),
  ).toEqual(['popover'])
  await openPause()
  expect(container.querySelector('[data-pause-autoplay]')).not.toBeNull()
  approval.given = false
  await act('Auto-play delay in minutes', 'setValue', [45], false)
  expect(actions.filter((call) => call.name === 'autoPlay')).toEqual([])
  approval.given = true
  await act('Auto-play delay in minutes', 'setValue', [45])
  expect(actions).toContainEqual({ name: 'autoPlay', args: { minutes: 45 }, source: 'agent' })
  approval.given = false
  await act('Play by itself', 'setChecked', [false], false)
  expect(actions.filter((call) => call.name === 'autoPlay')).toHaveLength(1)
  approval.given = true
  await act('Play by itself', 'setChecked', [false])
  expect(actions).toContainEqual({ name: 'autoPlay', args: { minutes: null }, source: 'agent' })
  await act('Pause: stop starting new work', 'press')
  expect(actions).toContainEqual({ name: 'pause', args: null, source: 'agent' })
  expect(container.querySelector('[data-pause="paused"]')).not.toBeNull()
})

it('lets an agent continue all work from the Play chip only with a person’s approval', async () => {
  const container = await mountStatus()
  pause()
  await tick()
  expect(container.querySelector('[data-pause-play]')).not.toBeNull()
  await openPause()
  approval.given = false
  await act('Play paused work', 'press', undefined, false)
  expect(actions.filter((call) => call.name === 'play')).toEqual([])
  approval.given = true
  await act('Play paused work', 'press')
  expect(actions).toContainEqual({ name: 'play', args: null, source: 'agent' })
  expect(container.querySelector('[data-pause-play]')).toBeNull()
})

it('names the provider, model, conversation and fallback deadline in the rate-limit popover', async () => {
  const since = new Date(2026, 0, 5, 11, 31)
  vi.setSystemTime(since)
  const container = await mountStatus()
  rateLimit(
    {
      provider: 'test',
      model: 'test-model',
      error: 'Rate limited',
      at: since.getTime(),
      conversationId: parseConversationId(42),
    },
    new Date(2026, 0, 5, 12, 1).getTime(),
  )
  await refetchState()
  await tick()
  const trigger = container.querySelector('[data-pause="paused"]')!
  expect(trigger.textContent).toContain('Rate limited · test · test-model · #42')
  expect(trigger.getAttribute('title')).toContain('test rate limited test-model, first in #42')
  await openPause()
  const detail = document.querySelector('[data-pause-limit-detail]')!
  expect(detail.textContent).toContain('first hit in')
  expect(detail.querySelector('[aria-label="Open rate-limited conversation #42"]')).not.toBeNull()
  expect(detail.textContent).toContain('Play at 12:01 (retry delay), or press Play now.')
})

it('shows when active rate-limited work will play until an agent is approved to Play', async () => {
  const since = new Date(2026, 0, 5, 11)
  vi.setSystemTime(since)
  const next = new Date(2026, 0, 6, 12, 1)
  const nextDay = next.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
  const limit = {
    provider: 'claude-code',
    model: 'test-model',
    error: 'Rate limited',
    at: since.getTime(),
    conversationId: parseConversationId(42),
  }
  const entry = {
    kind: 'pause.limit',
    id: 12,
    conversationId: 1,
    data: limit,
  } as unknown as EntryRecord
  const container = renderSolid(() => (
    <>
      <Limit entry={entry} />
      <Play />
    </>
  ))
  await tick()
  pause()
  server()
    .of(1)!
    .send('doc', {
      kind: PauseDoc.kind,
      value: {
        paused: true,
        limit,
        since: limit.at,
        nextPlay: { at: next.getTime(), window: 'seven_day' },
      },
    })
  await tick()
  const card = container.querySelector('[data-pause-limit]')!
  const expectedLine = `Play at 12:01 · ${nextDay} (Claude weekly reset), or press Play now.`
  expect(card.hasAttribute('data-attention')).toBe(true)
  expect(card.querySelector('time')?.getAttribute('datetime')).toBe(next.toISOString())
  expect(card.textContent).toContain(expectedLine)
  await expectDistinctAgentNames(agent)
  const play = agent
    .snapshot()
    .find((control) => !control.offPage && control.label === 'Play after rate limit')!
  approval.given = false
  await act(play.ref, 'press', undefined, false)
  expect(actions).toEqual([])
  expect(card.hasAttribute('data-attention')).toBe(true)
  expect(card.textContent).toContain(expectedLine)
  approval.given = true
  await act(play.ref, 'press')
  expect(actions).toEqual([{ name: 'play', args: null, source: 'agent' }])
  expect(card.hasAttribute('data-attention')).toBe(false)
  expect(card.textContent).toContain('continued after Play')
  expect(card.querySelector('time')).toBeNull()
  expect(card.textContent).not.toContain('Nothing retries')
})
