import { beforeEach, expect, it, vi } from 'vitest'
import { messageMentionHref } from '../../../../web/src/components/ai/mentions.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { CardLink } from '../../card-link.solid.tsx'

const sdk = vi.hoisted(() => ({
  emit: vi.fn<(event: string, data: unknown) => void>(),
  switchConversation: vi.fn<(id: number) => void>(),
  showSurface: vi.fn<(surface: string) => void>(),
}))
vi.mock('@/sdk/solid', () => ({
  ROOT: 1,
  events: { emit: sdk.emit },
  showSurface: sdk.showSurface,
  switchConversation: sdk.switchConversation,
  useConversations: () => () => [{ id: 4321, title: 'Recon PR' }],
  useDocOf: () => () => ({
    next: 5,
    messages: [
      message({ id: 1, state: 'delivered', text: '**Pick a backtest end**\nWhy…' }),
      message({ id: 2, state: 'answered', text: 'Ship it?', call: 'call_7' }),
      message({ id: 3, state: 'delivered', to: 4321, from: 'user' }),
    ],
  }),
}))

function message(fields: Record<string, unknown>) {
  return { from: 4321, to: 'user', reply: true, at: 0, text: '', ...fields }
}

const render = (id: number, text: string) =>
  renderSolid(() => (
    <CardLink core={text} href={messageMentionHref(String(id))}>
      {text}
    </CardLink>
  ))

beforeEach(() => vi.clearAllMocks())

it('opens a waiting card in the Inbox', () => {
  const link = render(1, 'card 1').querySelector<HTMLAnchorElement>('a[data-message-mention="1"]')!
  expect(link.dataset.state).toBe('waiting')
  expect(link.title).toBe('Card 1 from #4321 Recon PR · waits on you\nPick a backtest end')
  link.click()
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('inbox:open', { message: 1 })
  expect(sdk.switchConversation).not.toHaveBeenCalled()
})

it('opens an answered card in the branch that asked it', () => {
  const link = render(2, 'card 2').querySelector<HTMLAnchorElement>('a[data-message-mention="2"]')!
  expect(link.dataset.state).toBe('answered')
  link.click()
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('messages:open', {
    conversation: 4321,
    call: 'call_7',
  })
  expect(sdk.showSurface).toHaveBeenCalledExactlyOnceWith('agent')
  expect(sdk.switchConversation).toHaveBeenCalledExactlyOnceWith(4321)
})

it('leaves a message not sent to the user, or not in the log, as text', () => {
  for (const id of [3, 99]) {
    const text = render(id, `message ${id}`)
    expect(text.querySelector('a')).toBeNull()
    expect(text.textContent).toBe(`message ${id}`)
  }
})
