import { createAgent } from '@ui-sdk/solid/agent'
import { createSignal, flush, Show } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Question } from '../../../messages/refs.ts'
import type { Message } from '../../open.web.ts'
import { CARDS_KEY } from '../../state.web.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  actions: [] as { name: string; args: unknown; source: string | null }[],
  writers: [] as string[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const [{ createStore }, { createApi }, { createUiState }, { createRegistry }] = await Promise.all(
    [
      import('../../../../web/src/sdk/store.ts'),
      import('../../../../web/src/sdk/api.ts'),
      import('../../../../web/src/sdk/ui-state.ts'),
      import('../../../../web/src/sdk/registry.ts'),
    ],
  )
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const name = /^\/api\/extensions\/questions\/actions\/(\w+)$/.exec(path)?.[1]
    if (!name) return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    const { args } = JSON.parse(init!.body as string) as { args: unknown }
    harness.actions.push({
      name,
      args,
      source: new Headers(init!.headers).get('x-ultimate-source'),
    })
    return Response.json({ result: { id: 100 } })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  return {
    store,
    api: createApi(store, { fetch }),
    uiState: createUiState(
      async (_change, who) => {
        harness.writers.push(who)
        return { ok: true, rev: harness.writers.length }
      },
      { delayMs: 0 },
    ),
    registry: createRegistry(),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { FileUpload, provide, writerNow } from '../../../../web/src/sdk/solid.ts'
import { installShortcuts } from '../../../../web/src/app/keyboard.ts'
import { MessageQuestions, QuestionForm } from '../../ui.solid.tsx'
import type { QuestionSubmission } from '../../ui.solid.tsx'

const agent = createAgent()
const message: Message = {
  id: 5,
  from: 2,
  to: 'user',
  reply: true,
  state: 'delivered',
  questions: [
    {
      text: 'Where should it sit?',
      kind: 'choice',
      options: [
        { label: 'Sidebar', key: 'a' },
        { label: 'Status line', key: 'b' },
      ],
    },
    { text: 'Land it?', kind: 'confirm' },
  ],
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  harness.sources.length = 0
  harness.actions.length = 0
  harness.writers.length = 0
  uiState.restarted()
  uiState.receive({})
  store.start()
  harness.sources[0].open()
  await vi.advanceTimersByTimeAsync(10)
})
afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function press(label: string) {
  const control = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)
  expect(control).toBeDefined()
  const result = agent.act({ steps: [{ ref: control!.ref, action: 'press' }] })
  await vi.advanceTimersByTimeAsync(100)
  flush()
  expect(await result).toMatchObject({ ok: true })
}

it('keeps standalone drafts separate and requires a person to send', async () => {
  const markup = '**plain** <img src="https://example.test/preview">'
  const questions: readonly Question[] = [
    {
      text: 'Which places?',
      kind: 'multi',
      options: [{ label: 'East', preview: markup }, { label: 'West' }],
    },
    { text: 'Skip this?', kind: 'confirm' },
  ]
  const onSubmit = vi.fn<(submission: QuestionSubmission, source: string) => void>()
  const form = (draftKey: string) => (
    <QuestionForm
      questions={questions}
      draftKey={draftKey}
      previewMode="plain"
      onSubmit={(value) => {
        onSubmit(value, writerNow())
      }}
    />
  )
  const card = renderSolid(() => form('review:one'))
  expect(card.querySelector('pre')?.textContent).toBe(markup)
  expect(card.querySelector('pre')?.firstChild?.nodeType).toBe(Node.TEXT_NODE)
  expect(card.querySelector('pre img, pre strong, [aria-label^="Dismiss"]')).toBeNull()
  for (const label of ['Option 2 · West', 'Option 1 · East', 'Option 3 · Something else…']) {
    card.querySelector<HTMLButtonElement>(`[aria-label^="${label}"]`)!.click()
    flush()
  }
  const field = card.querySelector<HTMLTextAreaElement>('[data-question="0"] textarea')!
  const note = card.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')!
  for (const [input, text] of [
    [field, '  North  '],
    [note, '  after Friday  '],
  ] as const) {
    input.value = text
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
    flush()
  }
  window.dispatchEvent(new Event('pagehide'))
  expect(onSubmit).not.toHaveBeenCalled()
  const other = renderSolid(() => form('review:two'))
  const otherNote = other.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')!
  expect(otherNote.value).toBe('')
  expect(otherNote.dataset.resume).not.toBe(note.dataset.resume)
  expect(other.querySelector('[data-agent-confirm]')).toHaveProperty('disabled', true)
  other.remove()
  expect(note.value).toBe('  after Friday  ')
  const final = agent.snapshot().find((entry) => entry.label === 'Send: answer to Which places?')!
  const result = agent.act({ steps: [{ ref: final.ref, action: 'press' }] })
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toMatchObject({
    ok: false,
    error: { message: expect.stringMatching(/needs a person/i) },
  })
  expect(onSubmit).not.toHaveBeenCalled()
  card.querySelector<HTMLButtonElement>('[data-agent-confirm]')!.click()
  expect(onSubmit.mock.calls).toEqual([
    [
      {
        answers: [{ question: 'Which places?', selected: ['East', 'West'], other: 'North' }],
        note: 'after Friday',
      },
      'person',
    ],
  ])
})

it('uses a readable standalone label and matching mobile targets for Dismiss and Send', () => {
  const card = renderSolid(() => (
    <QuestionForm
      questions={[{ kind: 'text', text: 'Where?' }]}
      draftKey="internal:37"
      label="Delivery details"
      previewMode="plain"
      onSubmit={() => undefined}
      onDismiss={() => undefined}
    />
  ))
  expect(
    card.querySelector('[aria-label="Your answer to question 1 · Delivery details"]'),
  ).toBeTruthy()
  expect(
    card.querySelector('[aria-label="A note to send with your answer to Delivery details"]'),
  ).toBeTruthy()
  for (const label of ['Dismiss Delivery details', 'Send: answer to Delivery details']) {
    const control = card.querySelector(`button[aria-label="${label}"]`)!
    expect([...control.classList]).toEqual(expect.arrayContaining(['max-md:h-11', 'max-md:px-4']))
  }
  expect(card.querySelector('[aria-label*="internal:37"]')).toBeNull()
})

it.each([
  {
    field: 'answer',
    selector: '[data-question="0"] textarea',
    payload: { answers: [{ question: 'Where?', selected: [], other: 'North' }] },
  },
  {
    field: 'note',
    selector: '[data-note-box] textarea',
    payload: { answers: [], note: 'North' },
  },
])('sends a standalone form on Enter in the $field field', async ({ selector, payload }) => {
  const onSubmit = vi.fn<(submission: QuestionSubmission) => void>()
  const card = renderSolid(() => (
    <QuestionForm
      questions={[{ kind: 'text', text: 'Where?' }]}
      draftKey="keyboard"
      previewMode="plain"
      onSubmit={onSubmit}
    />
  ))
  const input = card.querySelector<HTMLTextAreaElement>(selector)!
  input.value = 'North'
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  const enter = (shiftKey: boolean) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true, cancelable: true }),
    )
  expect(enter(true)).toBe(true)
  expect(onSubmit).not.toHaveBeenCalled()
  expect(enter(false)).toBe(false)
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(payload)
  await vi.advanceTimersByTimeAsync(0)
})

it('keeps failed drafts and shows sent answers read-only after remount', async () => {
  const sent = Promise.withResolvers<void>()
  const onSubmit = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('Try again'))
    .mockReturnValueOnce(sent.promise)
  const form = () => (
    <QuestionForm
      questions={[
        {
          kind: 'choice',
          text: 'Where?',
          options: [{ label: 'North', recommended: true }, { label: 'South' }],
        },
      ]}
      draftKey="submit-once"
      previewMode="plain"
      onSubmit={onSubmit}
    />
  )
  const [mounted, setMounted] = createSignal(true)
  const card = renderSolid(() => <Show when={mounted()}>{form()}</Show>)
  card.querySelector<HTMLButtonElement>('[aria-label^="Option 2 · South"]')!.click()
  flush()
  const button = card.querySelector<HTMLButtonElement>('[data-agent-confirm]')!
  const note = card.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')!
  note.value = 'After Friday'
  note.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  button.click()
  await vi.advanceTimersByTimeAsync(0)
  flush()
  expect(card.querySelector('[role="alert"]')?.textContent).toBe('Try again')
  expect(note.value).toBe('After Friday')
  expect(button.disabled).toBe(false)

  button.click()
  button.click()
  expect(onSubmit).toHaveBeenCalledTimes(2)
  sent.resolve()
  await vi.advanceTimersByTimeAsync(0)
  flush()

  const expectSent = () => {
    const sentButton = card.querySelector<HTMLButtonElement>('[data-agent-confirm]')!
    expect(sentButton).toMatchObject({ textContent: 'Sent', disabled: true })
    expect(card.querySelector('[aria-label^="Option 2 · South"]')).toMatchObject({
      disabled: true,
      ariaCurrent: 'true',
    })
    expect(card.querySelector('[data-note-box] textarea')).toMatchObject({
      value: 'After Friday',
      disabled: true,
    })
    sentButton.click()
  }
  expectSent()
  setMounted(false)
  flush()
  expect(card.querySelector('[data-agent-confirm]')).toBeNull()
  setMounted(true)
  flush()
  expectSent()
  expect(onSubmit).toHaveBeenCalledTimes(2)
})

it('shows the saved picks, note and open question on a fresh mount', () => {
  uiState.receive({
    [CARDS_KEY]: {
      'message:5': {
        drafts: { 0: { chosen: [1] }, 1: { chosen: [0] } },
        note: 'Peak colour on the phone too',
        current: 1,
        text: '',
      },
    },
  })
  const card = renderSolid(() => (
    <MessageQuestions message={message} keys={false} withActions={false} />
  ))
  expect(card.textContent).toContain('2/2')
  expect(card.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')?.value).toBe(
    'Peak colour on the phone too',
  )
  expect(card.querySelector('fieldset[data-current] button[data-selected]')?.textContent).toContain(
    'Yes',
  )
})

it('announces the current choice and rating, and clears picks without advancing', async () => {
  const withRating: Message = {
    ...message,
    id: 7,
    questions: [...message.questions!, { text: 'How sure are you?', kind: 'scale' }],
  }
  const card = renderSolid(() => (
    <MessageQuestions message={withRating} keys={true} withActions={false} />
  ))
  const field = (index: number) => card.querySelector(`[data-question="${index}"] fieldset`)
  const choice = (label: string) => card.querySelector(`[aria-label="${label}"]`)
  const sidebar = 'Option 1 · Sidebar · question 1 · message 7'
  const status = 'Option 2 · Status line · question 1 · message 7'
  await press(sidebar)
  expect(choice(sidebar)?.getAttribute('aria-current')).toBe('true')
  expect(choice(status)?.getAttribute('aria-current')).toBeNull()
  const key = (value: string) =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
    )
  key('Escape')
  await vi.advanceTimersByTimeAsync(350)
  flush()
  expect(choice(sidebar)?.getAttribute('aria-current')).toBeNull()
  expect(field(0)?.hasAttribute('data-current')).toBe(true)
  key('b')
  flush()
  expect(choice(status)?.hasAttribute('data-selected')).toBe(true)
  key('a')
  flush()
  expect(choice(sidebar)?.hasAttribute('data-selected')).toBe(true)
  expect(choice(status)?.hasAttribute('data-selected')).toBe(false)
  key('ArrowDown')
  flush()
  key('ArrowDown')
  flush()
  const rating = 'Rating 3 · question 3 · message 7'
  await press(rating)
  expect(choice(rating)?.getAttribute('aria-current')).toBe('true')
  expect(choice('Rating 2 · question 3 · message 7')?.getAttribute('aria-current')).toBeNull()
  await uiState.flush()
})

it('Escape undoes the answer, then clears the pick, and only then stops a busy run', async ({
  onTestFinished,
}) => {
  const stopRun = vi.fn<() => void>()
  await registry.setLoaders({
    '/extensions/agent/web.solid.tsx': async () => ({
      default: {
        commands: [
          {
            id: 'agent.stop',
            title: 'Stop the run',
            keys: 'escape',
            whileTyping: true,
            run: stopRun,
          },
        ],
      },
    }),
  })
  const uninstall = installShortcuts()
  onTestFinished(async () => {
    uninstall()
    await registry.setLoaders({})
  })
  const page = renderSolid(() => (
    <>
      <MessageQuestions message={message} keys={true} withActions={false} />
      <div data-composer-target="conversation">
        <textarea aria-label="Composer" />
      </div>
    </>
  ))
  await press('Option 2 · Status line · question 1 · message 5')
  await press('Send 1 of 2: answer to message 5')
  const composer = page.querySelector<HTMLTextAreaElement>('[aria-label="Composer"]')!
  composer.focus()
  const escape = () =>
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
  escape()
  composer.blur()
  flush()
  await vi.advanceTimersByTimeAsync(3000)
  expect(stopRun).not.toHaveBeenCalled()
  expect(harness.actions).toEqual([])
  const option = '[aria-label="Option 2 · Status line · question 1 · message 5"]'
  expect(document.querySelector(option)?.hasAttribute('data-selected')).toBe(true)
  escape()
  flush()
  expect(document.querySelector(option)?.hasAttribute('data-selected')).toBe(false)
  expect(stopRun).not.toHaveBeenCalled()
  escape()
  await vi.advanceTimersByTimeAsync(0)
  expect(stopRun).toHaveBeenCalledOnce()
})

it('in the undo window, Enter and Escape on another control are that control’s, not the card’s', async () => {
  const page = renderSolid(() => (
    <>
      <MessageQuestions message={{ ...message, id: 12 }} keys={true} withActions={false} />
      <button type="button">Elsewhere</button>
    </>
  ))
  await press('Option 2 · Status line · question 1 · message 12')
  await press('Send 1 of 2: answer to message 12')
  const elsewhere = page.querySelector<HTMLButtonElement>('button:not([aria-label])')!
  elsewhere.focus()
  for (const key of ['Enter', 'Escape']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    elsewhere.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }
  await vi.advanceTimersByTimeAsync(0)
  expect(harness.actions).toEqual([])
  expect(page.querySelector('[aria-label="Undo: answer to message 12"]')).not.toBeNull()
})

it('opens the next question on Enter when recommended picks answer every question', async () => {
  const recommended: Message = {
    ...message,
    id: 9,
    questions: [
      {
        text: 'Where should it sit?',
        kind: 'choice',
        options: [{ label: 'Sidebar', recommended: true }, { label: 'Status line' }],
      },
      {
        text: 'Which label?',
        kind: 'choice',
        options: [{ label: 'Resume' }, { label: 'Résumé', recommended: true }],
      },
    ],
  }
  const card = renderSolid(() => (
    <MessageQuestions message={recommended} keys={true} withActions={false} />
  ))
  const current = () => card.querySelector('[data-question] fieldset[data-current]')
  expect(current()?.closest('[data-question]')?.getAttribute('data-question')).toBe('0')
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  flush()
  expect(current()?.closest('[data-question]')?.getAttribute('data-question')).toBe('1')
  expect(card.querySelector('[aria-label="Undo: answer to message 9"]')).toBeNull()
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  await vi.advanceTimersByTimeAsync(3000)
  expect(harness.actions).toEqual([
    {
      name: 'answer',
      args: {
        messageId: 9,
        answers: [
          { question: 'Where should it sit?', answer: 'Sidebar' },
          { question: 'Which label?', answer: 'Résumé' },
        ],
      },
      source: 'person',
    },
  ])
})

it('keeps typed drafts without recording them, and records a person picking and sending', async () => {
  const typed: Message = { ...message, id: 8 }
  const card = renderSolid(() => (
    <MessageQuestions message={typed} keys={false} withActions={false} />
  ))
  const note = card.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')!
  for (const text of ['O', 'Ok', 'Ok!']) {
    note.value = text
    note.dispatchEvent(new InputEvent('input', { bubbles: true }))
    flush()
    await uiState.flush()
  }
  expect(uiState.get(CARDS_KEY)).toMatchObject({ 'message:8': { note: 'Ok!' } })
  expect(new Set(harness.writers)).toEqual(new Set(['app']))
  harness.writers.length = 0
  card
    .querySelector<HTMLButtonElement>('[aria-label="Option 1 · Sidebar · question 1 · message 8"]')!
    .click()
  flush()
  await uiState.flush()
  expect(harness.writers).toEqual(['person'])
  card.querySelector<HTMLButtonElement>('[aria-label="Send 1 of 2: answer to message 8"]')!.click()
  await vi.advanceTimersByTimeAsync(3000)
  expect(harness.actions).toEqual([
    {
      name: 'answer',
      args: {
        messageId: 8,
        answers: [{ question: 'Where should it sit?', answer: 'Sidebar' }],
        note: 'Ok!',
      },
      source: 'person',
    },
  ])
})

it('lets an agent choose, undo a send, send again, and dismiss another card', async () => {
  const folded: Message = {
    ...message,
    id: 6,
    questions: [
      {
        text: 'Which label should it use?',
        kind: 'choice',
        options: [{ label: 'Resume' }, { label: 'Résumé' }],
      },
    ],
  }
  const card = renderSolid(() => (
    <>
      <MessageQuestions message={message} keys={false} withActions={false} />
      <MessageQuestions message={folded} keys={false} withActions={false} />
    </>
  ))
  await vi.advanceTimersByTimeAsync(10)
  await expectDistinctAgentNames(agent)
  const labels = agent
    .snapshot()
    .filter((entry) => !entry.offPage)
    .map((entry) => entry.label)
  expect(labels).toEqual(
    expect.arrayContaining([
      'Option 1 · Resume · question 1 · message 6',
      'Option 2 · Résumé · question 1 · message 6',
    ]),
  )
  const option = 'Option 2 · Status line · question 1 · message 5'
  await press(option)
  expect(card.querySelector(`[aria-label="${option}"]`)?.hasAttribute('data-selected')).toBe(true)
  await uiState.flush()
  expect(harness.writers).toEqual(['agent'])
  await vi.advanceTimersByTimeAsync(320)
  expect(
    card
      .querySelector('[data-questions-card="message:5"] [data-question="1"] fieldset')
      ?.hasAttribute('data-current'),
  ).toBe(true)
  await press('Send 1 of 2: answer to message 5')
  await expectDistinctAgentNames(agent)
  expect(harness.actions).toEqual([])
  await press('Undo: answer to message 5')
  await vi.advanceTimersByTimeAsync(3000)
  expect(harness.actions).toEqual([])
  await press('Send 1 of 2: answer to message 5')
  await vi.advanceTimersByTimeAsync(3000)
  await press('Dismiss message 6')
  expect(harness.actions).toEqual([
    {
      name: 'answer',
      args: {
        messageId: 5,
        answers: [{ question: 'Where should it sit?', answer: 'Status line' }],
      },
      source: 'agent',
    },
    { name: 'dismiss', args: { messageId: 6 }, source: 'agent' },
  ])
})

it('holds Send while a note’s file uploads, then sends it to the asker as an attachment line', async () => {
  let finish!: () => void
  const uploaded = new Promise<void>((resolve) => {
    finish = resolve
  })
  await registry.setLoaders({
    '/extensions/uploads/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(FileUpload, () => () => ({
            upload: async (file: File) => {
              await uploaded
              return { path: `/tmp/attachments/${file.name}` }
            },
            maxBytes: 1024,
            keptMs: 1000,
          })),
        ],
      },
    }),
  })
  const card = renderSolid(() => (
    <MessageQuestions message={{ ...message, id: 11 }} keys={false} withActions={false} />
  ))
  await vi.advanceTimersByTimeAsync(10)
  flush()
  const note = card.querySelector<HTMLTextAreaElement>('[data-note-box] textarea')!
  note.value = 'See the log'
  note.dispatchEvent(new InputEvent('input', { bubbles: true }))
  const picker = card.querySelector<HTMLInputElement>(
    '[aria-label="Attach files to the note to message 11"] input',
  )!
  Object.defineProperty(picker, 'files', {
    value: [new File(['boom'], 'build.log', { type: 'text/plain' })],
  })
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(card.textContent).toContain('build.log')
  const send = () =>
    card.querySelector<HTMLButtonElement>('[aria-label="Send note: answer to message 11"]')!
  expect(send().disabled).toBe(true)
  note.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  await vi.advanceTimersByTimeAsync(3000)
  expect(harness.actions).toEqual([])
  finish()
  await vi.advanceTimersByTimeAsync(10)
  flush()
  await press('Send note: answer to message 11')
  await vi.advanceTimersByTimeAsync(3000)
  expect(harness.actions).toEqual([
    {
      name: 'answer',
      args: {
        messageId: 11,
        answers: [],
        note: 'See the log\n\nAttached file: `build.log` (4 B, text/plain) at `/tmp/attachments/build.log`',
      },
      source: 'agent',
    },
  ])
  await registry.setLoaders({})
})
