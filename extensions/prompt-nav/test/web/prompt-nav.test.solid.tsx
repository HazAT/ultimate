import type { EntryRecord } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import { createRoot, createSignal, flush, For, Show } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import { createTranscriptFrame, events, Transcript } from '@/sdk/solid'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { outlineDialogId } from '../../prompts.web.ts'
import extension, { hasMountedPrompts, PromptNav, STEP_EVENT } from '../../web.solid.tsx'

const conversation = parseConversationId(14)
const otherConversation = parseConversationId(99)

const dialogs = createRoot(() => {
  const [state, setState] = createSignal<Record<string, boolean>>({})
  return {
    read: (id: string) => state()[id] === true,
    write: (id: string, open: boolean) => setState((prev) => ({ ...prev, [id]: open })),
    reset: () => setState({}),
  }
})

vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useConversationId: () => () => conversation,
  useCommands: () => () => [
    { id: 'prompt-nav.previous', title: 'Previous human prompt', keys: 'alt+arrowup' },
    { id: 'prompt-nav.next', title: 'Next human prompt', keys: 'alt+arrowdown' },
  ],
  useDialog: (id: string) => [() => dialogs.read(id), (open: boolean) => dialogs.write(id, open)],
}))

const agent = createAgent()

afterEach(() => {
  dialogs.reset()
  vi.restoreAllMocks()
})

const rect = (top: number, left: number, width: number, height: number) =>
  ({ top, left, right: left + width, bottom: top + height, width, height }) as DOMRect

const userEntry = (id: number, text: string, timestamp = Date.now() - 60_000) =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.user',
    model: [{ role: 'user', content: text, timestamp }],
  }) as unknown as EntryRecord

const assistantEntry = (id: number, text: string) =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.assistant',
    model: [
      { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop', timestamp: id },
    ],
  }) as unknown as EntryRecord

const boardWakeEntry = (id: number) =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'board.message',
    data: { id: 500 + id, from: 7, text: 'Message from #7: done' },
    model: [{ role: 'user', content: 'Message from #7: done', timestamp: id }],
  }) as unknown as EntryRecord

function mountTranscript(
  initial: EntryRecord[],
  opts: {
    clientWidth?: number
    clientHeight?: number
    scrollHeight?: number
    stripRight?: number
    stripTopAtZero?: number
    rowStep?: number
    clampScroll?: boolean
  } = {},
) {
  const clientWidth = opts.clientWidth ?? 1100
  const clientHeight = opts.clientHeight ?? 500
  const scrollHeight = opts.scrollHeight ?? 2400
  const stripRight = opts.stripRight ?? 860
  const stripTopAtZero = opts.stripTopAtZero ?? 24
  const rowStep = opts.rowStep ?? 300

  const [entries, setEntries] = createSignal<readonly EntryRecord[]>(initial)
  const [mounted, setMounted] = createSignal(true)
  const transcript = createTranscriptFrame(entries)
  let scroll!: HTMLDivElement
  let content!: HTMLDivElement

  const stubStripRect = () => {
    const strip = scroll?.querySelector('[data-ui="prompt-nav"]')
    if (strip)
      strip.getBoundingClientRect = () =>
        rect(Math.max(0, stripTopAtZero - scroll.scrollTop), 120, stripRight - 120, 0)
  }

  const scrollTo = vi.fn<(o?: ScrollToOptions) => void>((o) => {
    if (o && typeof o.top === 'number') {
      const max = Math.max(0, scrollHeight - clientHeight)
      scroll.scrollTop = opts.clampScroll ? Math.min(o.top, max) : o.top
    }
  })
  const makeAnimate = () =>
    vi.fn<() => { cancel: () => void; finished: Promise<void> }>(() => ({
      cancel: vi.fn<() => void>(),
      finished: Promise.resolve(),
    }))
  const bubbleAnimate = makeAnimate()
  const rowAnimate = makeAnimate()

  const view = renderSolid(() => (
    <Show when={mounted()}>
      <Transcript value={transcript.frame}>
        <div
          ref={(el: HTMLDivElement) => {
            scroll = el
            Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
            Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
            Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
            el.scrollTo = scrollTo as unknown as typeof el.scrollTo
            el.getBoundingClientRect = () => rect(0, 0, clientWidth, clientHeight)
          }}
        >
          <div>
            <PromptNav />
          </div>
          <div
            ref={(el: HTMLDivElement) => {
              content = el
              stubStripRect()
              transcript.mount({ scroll, content: el })
            }}
          >
            <For each={entries()} keyed={(entry) => entry.id}>
              {(entry) => (
                <div
                  data-entry-id={entry().id}
                  ref={(row: HTMLDivElement) => {
                    row.animate = rowAnimate as unknown as typeof row.animate
                    row.getBoundingClientRect = () =>
                      rect(
                        [...content.children].indexOf(row) * rowStep - scroll.scrollTop,
                        120,
                        stripRight - 120,
                        80,
                      )
                  }}
                >
                  <div class="group is-user" data-from="user">
                    <div
                      class="group-[.is-user]:rounded-lg"
                      ref={(bubble: HTMLDivElement) => {
                        bubble.animate = bubbleAnimate as unknown as typeof bubble.animate
                      }}
                    >
                      row {entry().id}
                    </div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </Transcript>
    </Show>
  ))
  stubStripRect()
  scroll.dispatchEvent(new Event('scroll'))
  flush()
  return { view, scroll, setEntries, setMounted, scrollTo, bubbleAnimate, rowAnimate }
}

const pillText = (view: HTMLElement) => view.querySelector('[data-ui="prompt-nav"]')?.textContent

it('stays hidden when a conversation has fewer than two human prompts', () => {
  const { view } = mountTranscript([
    userEntry(1, 'Only human prompt'),
    assistantEntry(2, 'Reply'),
    boardWakeEntry(3),
  ])
  expect(view.querySelector('[data-ui="prompt-nav"]')).toBeNull()
  expect(hasMountedPrompts(conversation)).toBe(false)
})

it('navigates previous and next prompts, updates the counter, and pulses the rounded UserView bubble', async () => {
  const { view, scroll, scrollTo, bubbleAnimate, rowAnimate } = mountTranscript([
    userEntry(10, 'First human prompt'),
    assistantEntry(11, 'First reply'),
    userEntry(12, 'Second human prompt'),
    assistantEntry(13, 'Second reply'),
    userEntry(14, 'Third human prompt'),
  ])

  expect(hasMountedPrompts(conversation)).toBe(true)
  scroll.scrollTop = 1200
  scroll.dispatchEvent(new Event('scroll'))
  flush()
  expect(pillText(view)).toContain('3/3')

  const prev = () => agent.snapshot().find((entry) => entry.label === 'Previous human prompt')!
  const next = () => agent.snapshot().find((entry) => entry.label === 'Next human prompt')!

  expect((await agent.act({ steps: [{ ref: prev().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(pillText(view)).toContain('2/3')
  expect(scrollTo).toHaveBeenCalled()
  expect(bubbleAnimate).toHaveBeenCalled()
  expect(rowAnimate).not.toHaveBeenCalled()

  expect((await agent.act({ steps: [{ ref: prev().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(pillText(view)).toContain('1/3')
  expect(
    view.querySelector('button[aria-label="Previous human prompt"]')?.getAttribute('aria-disabled'),
  ).toBe('true')

  expect((await agent.act({ steps: [{ ref: next().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(pillText(view)).toContain('2/3')
})

it('accounts for sticky top offset at scrollTop 0 and switches between right gutter and narrow placement', () => {
  const wide = mountTranscript([userEntry(1, 'Prompt 1'), userEntry(2, 'Prompt 2')], {
    clientWidth: 1100,
    clientHeight: 500,
    stripRight: 860,
    stripTopAtZero: 24,
  })
  const wideNav = wide.view.querySelector<HTMLElement>('[data-ui="prompt-nav"] nav')!
  expect(wideNav.style.top).toBe('436px')
  expect(wideNav.className).toContain('left-full')
  wide.setMounted(false)
  flush()

  const narrow = mountTranscript([userEntry(3, 'Prompt 1'), userEntry(4, 'Prompt 2')], {
    clientWidth: 390,
    clientHeight: 600,
    stripRight: 378,
    stripTopAtZero: 24,
  })
  const narrowNav = narrow.view.querySelector<HTMLElement>('[data-ui="prompt-nav"] nav')!
  expect(narrowNav.className).toContain('right-0')
  expect(narrowNav.className).not.toContain('left-full')
})

it('does not snap back after scrollend when stepping through a short non-scrollable transcript', async () => {
  const { view, scroll } = mountTranscript(
    [userEntry(30, 'First'), userEntry(31, 'Second'), userEntry(32, 'Third')],
    { clientHeight: 600, scrollHeight: 400, rowStep: 100, clampScroll: true },
  )
  const press = async (label: string) => {
    const ref = agent.snapshot().find((entry) => entry.label === label)!.ref
    expect((await agent.act({ steps: [{ ref, action: 'press' }] })).ok).toBe(true)
    scroll.dispatchEvent(new Event('scrollend'))
    scroll.dispatchEvent(new Event('scroll'))
    flush()
  }

  expect(pillText(view)).toContain('2/3')
  await press('Next human prompt')
  expect(pillText(view)).toContain('3/3')
  await press('Previous human prompt')
  expect(pillText(view)).toContain('2/3')
  await press('Previous human prompt')
  expect(pillText(view)).toContain('1/3')
})

it('opens the Prompt Outline popover, filters, jumps to a selected prompt, supports step events, and cleans up on unmount', async () => {
  const { view, scroll, setEntries, setMounted, scrollTo } = mountTranscript([
    userEntry(20, 'Design floating pill'),
    assistantEntry(21, 'Sure'),
    userEntry(22, 'Add keyboard shortcuts'),
    assistantEntry(23, 'Done'),
    userEntry(24, 'Verify dark mode contrast'),
  ])

  scroll.scrollTop = 1200
  scroll.dispatchEvent(new Event('scroll'))
  flush()

  const trigger = agent
    .snapshot()
    .find((entry) => entry.label.startsWith('Prompt outline (3 of 3)'))!
  expect((await agent.act({ steps: [{ ref: trigger.ref, action: 'press' }] })).ok).toBe(true)
  await settle()
  flush()

  expect(document.querySelector('[aria-current="location"]')?.textContent).toContain(
    'Verify dark mode contrast',
  )

  const filterInput = agent.snapshot().find((entry) => entry.label === 'Filter human prompts')!
  expect(
    (await agent.act({ steps: [{ ref: filterInput.ref, action: 'setQuery', args: ['floating'] }] }))
      .ok,
  ).toBe(true)
  flush()
  expect(document.querySelectorAll('[data-prompt-entry]')).toHaveLength(1)

  expect(
    (await agent.act({ steps: [{ ref: filterInput.ref, action: 'run', args: ['20'] }] })).ok,
  ).toBe(true)
  await settle()
  flush()

  expect(dialogs.read(outlineDialogId(conversation))).toBe(false)
  expect(pillText(view)).toContain('1/3')
  expect(scrollTo).toHaveBeenCalled()

  events.emit(STEP_EVENT, { conversationId: otherConversation, direction: 1 })
  flush()
  expect(pillText(view)).toContain('1/3')

  events.emit(STEP_EVENT, { conversationId: conversation, direction: 1 })
  flush()
  expect(pillText(view)).toContain('2/3')

  setEntries([
    userEntry(18, 'Earlier paged-in prompt'),
    userEntry(20, 'Design floating pill'),
    assistantEntry(21, 'Sure'),
    userEntry(22, 'Add keyboard shortcuts'),
    assistantEntry(23, 'Done'),
    userEntry(24, 'Verify dark mode contrast'),
  ])
  flush()
  expect(pillText(view)).toContain('3/4')

  setMounted(false)
  flush()
  expect(hasMountedPrompts(conversation)).toBe(false)
  const ctx = { conversationId: conversation } as Parameters<
    NonNullable<NonNullable<typeof extension.commands>[number]['when']>
  >[0]
  for (const command of extension.commands ?? []) expect(command.when?.(ctx)).toBe(false)
})

it('declares remappable commands with alt+arrowup, alt+arrowdown, and outline dialog trigger', () => {
  const byId = new Map((extension.commands ?? []).map((command) => [command.id, command]))
  expect(byId.get('prompt-nav.previous')?.keys).toBe('alt+arrowup')
  expect(byId.get('prompt-nav.next')?.keys).toBe('alt+arrowdown')
  expect(byId.get('prompt-nav.outline')?.title).toBe('Jump to human prompt…')
  expect(byId.get('prompt-nav.outline')?.opens).toBe(true)

  const opened: string[] = []
  byId.get('prompt-nav.outline')?.run({
    conversationId: conversation,
    open: (id: string) => opened.push(id),
  } as Parameters<NonNullable<typeof extension.commands>[number]['run']>[0])
  expect(opened).toEqual([outlineDialogId(conversation)])
})
