import { expect, it } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import {
  isReferenceClick,
  mentionTrigger,
  rankReferenceCandidates,
  referenceToken,
} from '../../reference.web.ts'
import type { ReferenceCandidate } from '../../reference.web.ts'

const id = (n: number) => parseConversationId(n)

it('detects # mention triggers at word boundaries and ignores headings, URLs and words', () => {
  expect(mentionTrigger('#', 1)).toEqual({ start: 0, end: 1, query: '' })
  expect(mentionTrigger('check #lan', 10)).toEqual({ start: 6, end: 10, query: 'lan' })
  expect(mentionTrigger('(see #486', 9)).toEqual({ start: 5, end: 9, query: '486' })
  expect(mentionTrigger('first #123 and more', 10)).toEqual({ start: 6, end: 10, query: '123' })

  expect(mentionTrigger('# Heading', 9)).toBeUndefined()
  expect(mentionTrigger('##', 2)).toBeUndefined()
  expect(mentionTrigger('foo#bar', 7)).toBeUndefined()
  expect(mentionTrigger('https://example.com/#sec', 24)).toBeUndefined()
  expect(mentionTrigger('&#160', 5)).toBeUndefined()
  expect(mentionTrigger('#lan', 1, 4)).toBeUndefined()
})

it('ranks working conversations first, then in-flight, standing, earlier and concluded', () => {
  const candidates: ReferenceCandidate[] = [
    {
      id: id(10),
      token: '#10',
      title: 'Concluded old task',
      working: false,
      inFlight: false,
      concluded: true,
      subagent: false,
      latestAt: 500,
    },
    {
      id: id(20),
      token: '@ultimate',
      title: '@ultimate',
      standing: 'ultimate',
      working: false,
      inFlight: false,
      concluded: false,
      subagent: false,
      latestAt: 400,
    },
    {
      id: id(30),
      token: '#30',
      title: 'Open branch',
      feature: 'Sidebar',
      working: false,
      inFlight: true,
      concluded: false,
      subagent: false,
      latestAt: 300,
    },
    {
      id: id(40),
      token: '#40',
      title: 'Lander Integration',
      feature: 'Lander',
      working: true,
      inFlight: true,
      concluded: false,
      subagent: false,
      latestAt: 200,
    },
    {
      id: id(50),
      token: '#50',
      title: 'Current chat',
      working: true,
      inFlight: true,
      concluded: false,
      subagent: false,
      latestAt: 600,
    },
  ]

  expect(rankReferenceCandidates(candidates, '', id(50)).map((c) => c.id)).toEqual([
    id(40),
    id(30),
    id(20),
    id(10),
  ])

  expect(rankReferenceCandidates(candidates, 'lander', id(50)).map((c) => c.id)).toEqual([id(40)])
  expect(rankReferenceCandidates(candidates, 'ult', id(50)).map((c) => c.token)).toEqual([
    '@ultimate',
  ])
  expect(rankReferenceCandidates(candidates, '50', id(50)).map((c) => c.id)).toEqual([id(50)])
  expect(rankReferenceCandidates(candidates, '0', id(50))).toEqual([])
  expect(
    rankReferenceCandidates([{ ...candidates[0], title: 'scout #1530806' }], '806', id(50)),
  ).toEqual([])
})

it('formats standing tokens as @name and other conversations as #id', () => {
  expect(referenceToken(id(2), 'ultimate')).toBe('@ultimate')
  expect(referenceToken(id(48652))).toBe('#48652')
})

it('detects platform-appropriate reference modifier clicks', () => {
  const click = (
    init: Partial<Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>>,
  ) => ({
    button: 0,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  })
  expect(isReferenceClick(click({ metaKey: true }), true)).toBe(true)
  expect(isReferenceClick(click({ ctrlKey: true }), true)).toBe(false)
  expect(isReferenceClick(click({ metaKey: true, shiftKey: true }), true)).toBe(false)
  expect(isReferenceClick(click({ ctrlKey: true }), false)).toBe(true)
  expect(isReferenceClick(click({ metaKey: true }), false)).toBe(false)
})
