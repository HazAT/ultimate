import { expect, it } from 'vitest'
import { waitsOn } from '../lib/waits.web.ts'
import type { WaitFacts } from '../lib/waits.web.ts'

it('derives the first wait from work, user, remote, timer, then idle', () => {
  const message = { from: 5, reply: true, state: 'delivered' }
  const facts: WaitFacts = {
    working: true,
    messages: [
      { ...message, to: 'remote', remote: { project: 'ultimate-eval' } },
      { ...message, to: 7, reply: false },
      { ...message, to: 'user' },
    ],
    automations: [{ name: 'Check result', nextAt: 200, subscribers: [5] }],
  }
  expect(waitsOn(5, facts)).toEqual({ on: 'work' })
  facts.working = false
  expect(waitsOn(5, facts)).toEqual({ on: 'user' })
  facts.messages = facts.messages.filter((m) => m.to !== 'user')
  expect(waitsOn(5, facts)).toEqual({ on: 'remote', project: 'ultimate-eval' })
  facts.messages = facts.messages.filter((m) => m.to !== 'remote')
  expect(waitsOn(5, facts)).toEqual({ on: 'timer', name: 'Check result', at: 200 })
  facts.automations = [{ name: 'No next fire', subscribers: [5] }]
  expect(waitsOn(5, facts)).toBeUndefined()
  expect(
    waitsOn(9, { messages: [{ ...message, to: 'remote', remote: { project: 'ultimate-eval' } }] }),
  ).toBeUndefined()
})
