import { expect, it } from 'vitest'
import { quoted } from '../quote.web.ts'

const reference =
  'Ultimate conversation #116604, message #129028. Read it in codemode with ultimate.entries(116604, { before: 129029, limit: 1 }).'

it('reads the replied message and the typed text from a sent reply', () => {
  expect(quoted(`${reference}\n\nlinking like that\nworks`)).toEqual({
    conversation: 116604,
    entry: 129028,
    rest: 'linking like that\nworks',
  })
})

it('leaves a message alone that mentions a reference without replying', () => {
  expect(quoted(`see ${reference}`)).toBeUndefined()
  expect(quoted(`${reference} - pasted inline`)).toBeUndefined()
})
