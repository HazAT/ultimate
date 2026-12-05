import { expect, it } from 'vitest'
import { stepOf } from '../lib/tool-steps.ts'

it('labels a step by the file it read or saved and by its last browser step', () => {
  expect(stepOf('read', { path: '/tmp/cuv50/after/pay-oos.png' })).toBe('after / pay oos')
  expect(stepOf('read', { path: 'shot.png' })).toBe('shot')
  expect(stepOf('screenshot', { path: 'after/sold-out modal.png', url: '/', width: 390 })).toBe(
    'after / sold out modal · / · 390 px',
  )
  expect(
    stepOf('browser', { steps: [{ ui: 'act', steps: [{ ref: 'Show Inbox', action: 'press' }] }] }),
  ).toBe('press "Show Inbox"')
  expect(stepOf('browser', { steps: [{ ui: 'query', text: 'side quests' }] })).toBe(
    'query "side quests"',
  )
  expect(stepOf('codemode', {})).toBe('codemode')
})
