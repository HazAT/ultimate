import type { EntryRecord } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import { createRoot, createSignal, flush, For } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import { createTranscriptFrame, events, Transcript } from '@/sdk/solid'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { hasMountedPrompts, PromptNav, STEP_EVENT } from '../../nav.solid.tsx'
import { outlineDialogId } from '../../prompts.web.ts'
import extension from '../../web.solid.tsx'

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

const userEntry = (id: number, text: string, timestamp = Date.now() - 60_000): EntryRecord =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.user',
    model: [{ role: 'user', content: text, timestamp }],
  }) as unknown as EntryRecord

const assistantEntry = (id: number, text: string): EntryRecord =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.assistant',
    model: [
      {
        role: 'assistant',
        content: [{ type: 'text', text }],
        stopReason: 'stop',
        timestamp: id,
      },
    ],
  }) as unknown as EntryRecord

const boardWakeEntry = (id: number): EntryRecord =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'board.message',
    data: { id: 500 + id, from: 7, text: 'Message from #7: done' },
    model: [{ role: 'user', content: 'Message from #7: done', timestamp: id }],
  }) as unknown as EntryRecord

function mountTranscript(initial: EntryRecord[]) {
  const [entries, setEntries] = createSignal<readonly EntryRecord[]>(initial)
  const transcript = createTranscriptFrame(entries)
  let scroll!: HTMLDivElement
  let content!: HTMLDivElement
  const scrollTo = vi.fn<(options?: ScrollToOptions) => void>((options) => {
    if (options && typeof options.top === 'number') scroll.scrollTop = options.top
  })
  const animate = vi.fn<() => { cancel: () => void; finished: Promise<void> }>(() => ({
    cancel: vi.fn<() => void>(),
    finished: Promise.resolve(),
  }))

  const view = renderSolid(() => (
    <Transcript value={transcript.frame}>
      <div
        ref={(el: HTMLDivElement) => {
          scroll = el
          Object.defineProperty(el, 'clientHeight', { configurable: true, value: 500 })
          Object.defineProperty(el, 'clientWidth', { configurable: true, value: 900 })
          Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2400 })
          el.scrollTo = scrollTo as unknown as typeof el.scrollTo
          el.getBoundingClientRect = () =>
            ({ top: 0, left: 0, right: 900, bottom: 500, width: 900, height: 500 }) as DOMRect
        }}
      >
        <div>
          <PromptNav />
        </div>
        <div
          ref={(el: HTMLDivElement) => {
            content = el
            transcript.mount({ scroll, content: el })
          }}
        >
          <For each={entries()} keyed={(entry) => entry.id}>
            {(entry) => (
              <div
                data-entry-id={entry().id}
                ref={(row: HTMLDivElement) => {
                  row.getBoundingClientRect = () => {
                    const position = [...content.children].indexOf(row)
                    const top = position * 300 - scroll.scrollTop
                    return {
                      top,
                      bottom: top + 80,
                      left: 100,
                      right: 700,
                      width: 600,
                      height: 80,
                    } as DOMRect
                  }
                }}
              >
                <div data-from="user">
                  <div
                    class="rounded-lg"
                    ref={(bubble: HTMLDivElement) => {
                      bubble.animate = animate as unknown as typeof bubble.animate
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
  ))
  flush()
  return { view, scroll, content, setEntries, scrollTo, animate }
}

it('stays hidden when a conversation has fewer than two human prompts', () => {
  const { view } = mountTranscript([
    userEntry(1, 'Only human prompt'),
    assistantEntry(2, 'Reply'),
    boardWakeEntry(3),
  ])
  expect(view.querySelector('[data-ui="prompt-nav"]')).toBeNull()
  expect(hasMountedPrompts(conversation)).toBe(false)
})

it('navigates previous and next prompts, updates the counter, and pulses the target bubble', async () => {
  const { view, scroll, scrollTo, animate } = mountTranscript([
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

  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('3/3')

  const prev = () => agent.snapshot().find((entry) => entry.label === 'Previous human prompt')!
  const next = () => agent.snapshot().find((entry) => entry.label === 'Next human prompt')!

  expect((await agent.act({ steps: [{ ref: prev().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('2/3')
  expect(scrollTo).toHaveBeenCalled()
  expect(animate).toHaveBeenCalled()

  expect((await agent.act({ steps: [{ ref: prev().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('1/3')
  expect(
    view.querySelector('button[aria-label="Previous human prompt"]')?.getAttribute('aria-disabled'),
  ).toBe('true')

  expect((await agent.act({ steps: [{ ref: next().ref, action: 'press' }] })).ok).toBe(true)
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('2/3')
})

it('opens the Prompt Outline popover, jumps to a selected prompt, and supports command step events', async () => {
  const { view, scroll, setEntries, scrollTo } = mountTranscript([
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
  expect(trigger).toBeDefined()

  expect((await agent.act({ steps: [{ ref: trigger.ref, action: 'press' }] })).ok).toBe(true)
  await settle()
  flush()

  const currentItem = document.querySelector('[aria-current="location"]')
  expect(currentItem?.textContent).toContain('Verify dark mode contrast')

  const filterInput = agent.snapshot().find((entry) => entry.label === 'Filter human prompts')!
  expect(filterInput).toBeDefined()

  expect(
    (await agent.act({ steps: [{ ref: filterInput.ref, action: 'run', args: ['20'] }] })).ok,
  ).toBe(true)
  await settle()
  flush()

  expect(dialogs.read(outlineDialogId(conversation))).toBe(false)
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('1/3')
  expect(scrollTo).toHaveBeenCalled()

  events.emit(STEP_EVENT, { conversationId: otherConversation, direction: 1 })
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('1/3')

  events.emit(STEP_EVENT, { conversationId: conversation, direction: 1 })
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('2/3')

  setEntries([
    userEntry(18, 'Earlier paged-in prompt'),
    userEntry(20, 'Design floating pill'),
    assistantEntry(21, 'Sure'),
    userEntry(22, 'Add keyboard shortcuts'),
    assistantEntry(23, 'Done'),
    userEntry(24, 'Verify dark mode contrast'),
  ])
  flush()
  expect(view.querySelector('[data-ui="prompt-nav"]')?.textContent).toContain('/4')
})

it('declares remappable commands with alt+arrowup, alt+arrowdown, and outline dialog trigger', () => {
  const commands = extension.commands ?? []
  const byId = new Map(commands.map((command) => [command.id, command]))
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
