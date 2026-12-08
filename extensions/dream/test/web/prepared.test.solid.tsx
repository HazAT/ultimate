import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { formatTime } from '@/sdk/solid'
import { createRoot, createSignal, flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { AwakeSection } from '../../awake.solid.tsx'
import { DreamStatus, NextDialog } from '../../pinned.solid.tsx'
import { DismissAction } from '../../refs.ts'
import type { DreamDoc } from '../../refs.ts'
import { PreparedCard } from '../../sleep.solid.tsx'

const { act } = vi.hoisted(() => ({
  act: vi.fn<(ref: typeof DismissAction, args: null) => Promise<unknown>>(),
}))
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  api: { action: act },
  useDocOf: (_id: unknown, ref: { kind: string }) =>
    ref.kind === 'dream.next' ? dream : () => undefined,
  useAction: () => ({ data: () => ({ chapters: [{ name: 'the-beginning' }] }) }),
}))

const at = Date.UTC(2026, 10, 25, 12)
const handover = { chapter: 'receipts-first', learned: ['Keep receipts.'], handoff: 'Open work.' }
const [dream, setDream] = createRoot(() => createSignal<NonNullable<(typeof DreamDoc)['value']>>())
const entry = (timestamp?: number, id = 8) =>
  ({ id, kind: 'dream.prepared', data: { at: timestamp } }) as unknown as EntryRecord
const agent = createAgent()

beforeEach(({ onTestFinished }) => {
  act.mockReset()
  setDream({ prepared: { ...handover, at } })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at + 13 * 86_400_000)
  onTestFinished(() => clock.mockRestore())
})

async function press(label: string) {
  const button = agent.snapshot().find((item) => !item.offPage && item.label === label)
  expect(button).toBeDefined()
  expect(await agent.act({ steps: [{ ref: button!.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  flush()
}

it('keeps dismissal errors inline and retains the unused handover in the transcript', async () => {
  act.mockRejectedValueOnce(new Error('Please try again')).mockImplementationOnce(async () => {
    setDream({})
  })
  const view = renderSolid(() => (
    <>
      <DreamStatus />
      <PreparedCard entry={entry(at)} />
    </>
  ))
  const time = view.querySelector('time')
  const date = new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  expect(time?.textContent).toBe(`Prepared ${date} · 13 days ago`)
  expect(
    agent.snapshot().find((item) => item.label === 'Fall asleep from the prepared card #8'),
  ).toBeDefined()
  expect(view.querySelector('[data-dream-status="receipts-first"]')).toBeTruthy()

  await press('Stay in this chapter from the prepared card #8')
  expect(act).toHaveBeenLastCalledWith(DismissAction, null)
  expect(view.querySelector('[role="alert"]')?.textContent).toBe('Please try again')
  await press('Stay in this chapter from the prepared card #8')
  expect(view.querySelector('[data-dream-prepared="unused"] span')?.textContent).toBe(
    `Next chapter prepared ${formatTime(at)} · not used`,
  )
  expect(view.querySelector('[data-dream-prepared="receipts-first"]')).toBeNull()
  expect(view.querySelector('[data-dream-status]')).toBeNull()
})

it.each([
  ['sidebar', '[data-dream-awake-dismiss]', '[data-dream-awake-asleep]'],
  ['prepared card', '[data-dream-stay]', '[data-dream-asleep]'],
])('shows the dismissal spinner only on Stay in the %s', async (_place, stayHook, sleepHook) => {
  const dismissal = Promise.withResolvers<void>()
  act.mockReturnValueOnce(dismissal.promise)
  const view = renderSolid(() => (
    <>
      <AwakeSection />
      <PreparedCard entry={entry(at)} />
    </>
  ))
  const stay = view.querySelector<HTMLButtonElement>(stayHook)!
  const sleep = view.querySelector<HTMLButtonElement>(sleepHook)!
  stay.click()
  flush()
  expect(act).toHaveBeenLastCalledWith(DismissAction, null)
  expect(stay.getAttribute('aria-busy')).toBe('true')
  expect(stay.querySelector('svg')).toBeTruthy()
  expect(sleep.disabled).toBe(true)
  expect(sleep.getAttribute('aria-busy')).toBeNull()
  expect(sleep.querySelector('svg')?.classList.contains('motion-safe:animate-spin')).toBe(false)
  dismissal.resolve()
  await dismissal.promise
})

it.each([
  ['today', new Date(2026, 10, 25, 14, 32), new Date(2026, 10, 25, 17, 32)],
  ['yesterday', new Date(2026, 10, 25, 23), new Date(2026, 10, 26, 2)],
])('formats a handover prepared %s', (day, prepared, now) => {
  vi.mocked(Date.now).mockReturnValue(now.getTime())
  setDream({ prepared: { ...handover, at: prepared.getTime() } })
  const view = renderSolid(() => <PreparedCard entry={entry(prepared.getTime())} />)
  const expected =
    day === 'today'
      ? `${formatTime(prepared.getTime())} · 3h ago`
      : `${prepared.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · yesterday`
  expect(view.querySelector('time')?.textContent).toBe(`Prepared ${expected}`)
})

it('offers Stay from the sidebar and the status-line dialog, even without a prepared date', async () => {
  setDream({
    dream: { branch: 9 as ConversationId, requested: 1 as EntryId, at },
    prepared: handover,
  })
  act.mockImplementationOnce(async () => {
    setDream({})
  })
  const view = renderSolid(() => (
    <>
      <AwakeSection />
      <NextDialog />
      <PreparedCard entry={entry()} />
      <PreparedCard entry={entry(undefined, 9)} />
    </>
  ))
  expect(view.querySelector('[data-dream-prepared="receipts-first"]')).toBeNull()
  const history = () =>
    Array.from(view.querySelectorAll('[data-dream-prepared] span'), (line) => line.textContent)
  expect(history()).toEqual(Array(2).fill('Next chapter prepared · replaced by a later one'))
  expect(view.querySelector('time')).toBeNull()
  expect(
    agent.snapshot().find((item) => item.label === 'Stay in this chapter from the dream sidebar'),
  ).toBeDefined()
  await press('Continue to fall asleep in the dream sidebar')
  expect(document.querySelector('[data-dream-next-dialog] time')).toBeNull()
  await press('Stay in this chapter from the chapter switch dialog')
  expect(act).toHaveBeenLastCalledWith(DismissAction, null)
  expect(document.querySelector('[data-dream-next-dialog]')).toBeNull()
  expect(history()).toEqual(Array(2).fill('Next chapter prepared · not used'))
  setDream({ prepared: { ...handover, at } })
  flush()
  expect(document.querySelector('[data-dream-next-dialog]')).toBeNull()
})
