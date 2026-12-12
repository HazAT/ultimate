import { expect, it } from 'vitest'
import { checkReply } from '../lib/question-answers.ts'

it('refuses a reply whose text or note is not a string', () => {
  expect(() => checkReply({ text: null, note: 'Go ahead' })).toThrow('Invalid answers')
  expect(() => checkReply({ text: 'yes', note: 42 })).toThrow('Invalid answers')
  expect(() => checkReply({ text: 'yes' })).not.toThrow()
})
