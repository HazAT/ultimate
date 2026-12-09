import { expect, it, vi } from 'vitest'
import { MentionLink } from '../../extensions/conversations/mention.solid.tsx'
import {
  mentionHref,
  parseMention,
  parseMessageMention,
  remarkMentions,
  splitMentions,
} from '../../web/src/components/ai/mentions.ts'
import { renderSolid } from './solid-dom-setup.ts'

const { openEntry, switchConversation, showSurface } = vi.hoisted(() => ({
  openEntry: vi.fn<(event: string, data: unknown) => void>(),
  switchConversation: vi.fn<(id: number) => void>(),
  showSurface: vi.fn<(surface: string) => void>(),
}))
vi.mock('@/sdk/solid', () => ({
  ROOT: 1,
  cn: (...names: unknown[]) => names.filter(Boolean).join(' '),
  events: { emit: openEntry },
  useDocOf: () => () => ({ conversations: { 157029: { feature: 'Sidebar' } } }),
  useConversationSummary: (id: () => number | undefined) => () =>
    id() === 157029 ? { id: 157029, title: 'Sidebar polish landed' } : undefined,
  switchConversation,
  showSurface,
}))

const mentions = (text: string) =>
  splitMentions(text).flatMap((part) => (typeof part === 'string' ? [] : [part.text]))

it('finds conversation mentions and breadcrumbs in running text', () => {
  expect(mentions('I reopened #157029, then #157833/158003 (and #30726).')).toEqual([
    '#157029',
    '#157833/158003',
    '#30726',
  ])
})

it('leaves short numbers, words, paths, URLs and entities alone', () => {
  expect(
    mentions(
      '#1 priority, issue #12, a#157029, x/#157029, https://h.dev/p#157029, &#160;, #157029x, ##157029, #157/a',
    ),
  ).toEqual([])
})

it('finds card and message references, as written, with their message href', () => {
  const parts = splitMentions(
    'Where is card 125? See Message 209, (message 7), card #1234. Not scorecard 3.',
  )
  expect(parts.flatMap((part) => (typeof part === 'string' ? [] : [part]))).toEqual([
    { href: '#message-125', text: 'card 125' },
    { href: '#message-209', text: 'Message 209' },
    { href: '#message-7', text: 'message 7' },
    { href: '#message-1234', text: 'card #1234' },
  ])
  expect(
    mentions('card12, card 12x, cards 12, message 2.5, re-message 4, card 3/4, message #5'),
  ).toEqual([])
  expect(mentions('1. Update the card\n2. Fix the commit message\n3. Rebase')).toEqual([])
  expect(splitMentions('I will message #108130 with the fix')[1]).toEqual({
    href: mentionHref('108130'),
    text: '#108130',
  })
  expect(parseMessageMention('#message-125')).toBe(125)
  expect(parseMessageMention(mentionHref('125'))).toBeUndefined()
})

it('round-trips a mention through its href', () => {
  expect(parseMention(mentionHref('157029'))).toEqual({ conversation: 157029, entry: undefined })
  expect(parseMention(mentionHref('157029', '158003'))).toEqual({
    conversation: 157029,
    entry: 158003,
  })
  expect(parseMention('https://example.com/?conversation=1')).toBeUndefined()
})

type Node = { type: string; value?: string; url?: string; children?: Node[] }
const text = (value: string): Node => ({ type: 'text', value })

it('turns text mentions into links but never inside code or existing links', () => {
  const tree: Node = {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [text('see #157029 and '), { type: 'inlineCode', value: '#157833' }],
      },
      { type: 'code', value: 'echo #157833' },
      { type: 'link', url: 'https://x.dev', children: [text('#157833')] },
    ],
  }
  remarkMentions()(tree)
  expect(tree.children?.[0]?.children).toEqual([
    text('see '),
    { type: 'link', url: '#conversation-157029', children: [text('#157029')] },
    text(' and '),
    { type: 'inlineCode', value: '#157833' },
  ])
  expect(tree.children?.[1]).toEqual({ type: 'code', value: 'echo #157833' })
  expect(tree.children?.[2]?.children).toEqual([text('#157833')])
})

it('keeps the text of an inline HTML link as that link', () => {
  const html = (value: string): Node => ({ type: 'html', value })
  const paragraph: Node = {
    type: 'paragraph',
    children: [
      html('<a href="https://example.org">'),
      text('card 7'),
      html('</a>'),
      html('<a href="https://example.org">'),
      { type: 'strong', children: [text('card 9')] },
      html('</a>'),
      text(' card 8'),
    ],
  }
  remarkMentions()({ type: 'root', children: [paragraph] })
  expect(paragraph.children).toEqual([
    html('<a href="https://example.org">'),
    text('card 7'),
    html('</a>'),
    html('<a href="https://example.org">'),
    { type: 'strong', children: [text('card 9')] },
    html('</a>'),
    text(' '),
    { type: 'link', url: '#message-8', children: [text('card 8')] },
  ])
})

it('renders a known mention as its chip and an unknown one as its text', () => {
  const known = renderSolid(() => (
    <MentionLink core="core" href={mentionHref('157029', '158003')}>
      #157029/158003
    </MentionLink>
  ))
  const chip = known.querySelector<HTMLAnchorElement>('a[data-conversation-mention="157029"]')!
  expect(chip.querySelector('[data-feature="Sidebar"]')).not.toBeNull()
  expect(chip.textContent).toContain('/158003')
  expect(chip.title).toBe('Open #157029 at entry 158003: Sidebar polish landed')
  chip.click()
  expect(openEntry).toHaveBeenCalledExactlyOnceWith('messages:open', {
    conversation: 157029,
    entry: 158003,
  })
  expect(showSurface).toHaveBeenCalledExactlyOnceWith('agent')
  expect(switchConversation).toHaveBeenCalledExactlyOnceWith(157029)

  const unknown = renderSolid(() => (
    <MentionLink core="#999999" href={mentionHref('999999')}>
      #999999
    </MentionLink>
  ))
  expect(unknown.textContent).toBe('#999999')
  expect(unknown.querySelector('a')).toBeNull()
})
