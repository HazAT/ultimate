import type { ConversationId } from '@earendil-works/pi-durable'
import { describe, expect, it } from 'vitest'
import { EMPTY_CARD, forgetSettled, keyCard, newestAsked } from '../../card-state.web.ts'

const question = { text: 'Keep the preview?', kind: 'confirm' as const }
const open = {
  id: 5,
  from: 2,
  to: 'user' as const,
  reply: true,
  state: 'delivered' as const,
  questions: [question],
}

describe('message answer cards', () => {
  it('finds the newest message with an open card', () => {
    const later = { ...open, id: 6 }
    expect(newestAsked([open, later, { ...open, id: 7, questions: [] }])).toBe(6)
    expect(newestAsked([open, { ...later, state: 'answered' }])).toBe(5)
    expect(newestAsked([{ ...open, state: 'answered' }])).toBeUndefined()
  })
  it('gives the keys to the newest open message the shown conversation sent', () => {
    const messages = [open, { ...open, id: 6 }, { ...open, id: 7, from: 3 }]
    expect(keyCard(2 as ConversationId, messages)).toBe('message:6')
    expect(keyCard(3 as ConversationId, messages)).toBe('message:7')
    expect(keyCard(4 as ConversationId, messages)).toBeUndefined()
    expect(keyCard(2 as ConversationId, [{ ...open, state: 'answered' }])).toBeUndefined()
  })
})

describe('what the user did on a card', () => {
  const cards = { 'message:5': EMPTY_CARD, 'message:6': EMPTY_CARD }

  it('keeps drafts for reopening but drops them on answer or conclusion', () => {
    const dismissed = { ...open, id: 6, state: 'dismissed' as const }
    expect(forgetSettled(cards, [open, dismissed])).toBe(cards)
    expect(forgetSettled(cards, [open, { ...dismissed, closed: { concluded: true } }])).toEqual({
      'message:5': EMPTY_CARD,
    })
    expect(forgetSettled(cards, [open, { ...dismissed, state: 'answered' }])).toEqual({
      'message:5': EMPTY_CARD,
    })
  })

  it('keeps an extension card, whose negative id the log never holds', () => {
    const shared = { 'message:-7': EMPTY_CARD }
    expect(forgetSettled(shared, [open])).toBe(shared)
  })

  it('stays, as the same object, while every message still waits on the user', () => {
    expect(forgetSettled(cards, [open, { ...open, id: 6 }])).toBe(cards)
  })
})
