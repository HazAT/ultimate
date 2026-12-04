import { expect, it } from 'vitest'
import {
  deletePasteAt,
  expandPastes,
  insertPaste,
  overLimit,
} from '../../web/src/app/text-paste.ts'

const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}`).join('\n')

it('keeps a paste inline up to 10 lines and 1,000 characters, as Pi does', () => {
  expect(overLimit(lines(10))).toBe(false)
  expect(overLimit('x'.repeat(1000))).toBe(false)
  expect(overLimit(lines(11))).toBe(true)
  expect(overLimit('x'.repeat(1001))).toBe(true)
})

it('stands a marker in for each paste at the selection and sends the blocks in their place', () => {
  const first = insertPaste('see  please', 4, 4, lines(120), [])
  expect(first.text).toBe('see \u200b[paste\u00a0#1\u00a0+120\u00a0lines] please')
  expect(first.caret).toBe('see \u200b[paste\u00a0#1\u00a0+120\u00a0lines]'.length)
  const second = insertPaste(
    first.text,
    first.text.length,
    first.text.length,
    'y'.repeat(1500),
    first.pastes,
  )
  expect(second.text).toBe(
    'see \u200b[paste\u00a0#1\u00a0+120\u00a0lines] please\u200b[paste\u00a0#2\u00a01500\u00a0chars]',
  )
  expect(expandPastes(second.text, second.pastes)).toBe(
    `see ${lines(120)} please${'y'.repeat(1500)}`,
  )
  expect(
    expandPastes('typed \u200b[paste\u00a0#3\u00a0+12\u00a0lines] by hand', second.pastes),
  ).toBe('typed \u200b[paste\u00a0#3\u00a0+12\u00a0lines] by hand')
})

it('expands only the exact marker it wrote, and numbers a new paste after the ones left', () => {
  const long = insertPaste('', 0, 0, 'y'.repeat(1500), [])
  const typed = `\u200b[paste\u00a0#1\u00a0+22\u00a0lines] ${long.text}`
  expect(expandPastes(typed, long.pastes)).toBe(
    `\u200b[paste\u00a0#1\u00a0+22\u00a0lines] ${'y'.repeat(1500)}`,
  )
  const two = insertPaste(long.text, 0, 0, lines(20), long.pastes)
  const gone = deletePasteAt(
    two.text,
    '\u200b[paste\u00a0#2\u00a0+20\u00a0lines]'.length,
    'backward',
    two.pastes,
  )!
  expect(gone).toEqual({ text: long.text, pastes: long.pastes, caret: 0 })
  expect(insertPaste('', 0, 0, lines(12), two.pastes.slice(1)).text).toBe(
    '\u200b[paste\u00a0#3\u00a0+12\u00a0lines]',
  )
  const quoting = { id: 2, text: `quotes ${long.text}\n${lines(11)}` }
  expect(expandPastes('\u200b[paste\u00a0#2\u00a0+12\u00a0lines]', [...long.pastes, quoting])).toBe(
    quoting.text,
  )
})

it('deletes a marker whole from either side, and not from inside it', () => {
  const both = insertPaste('\u200b[paste\u00a0#1\u00a0+20\u00a0lines] and ', 26, 26, lines(30), [
    { id: 1, text: lines(20) },
  ])
  expect(both.text).toBe(
    '\u200b[paste\u00a0#1\u00a0+20\u00a0lines] and \u200b[paste\u00a0#2\u00a0+30\u00a0lines]',
  )
  const backward = deletePasteAt(
    both.text,
    '\u200b[paste\u00a0#1\u00a0+20\u00a0lines]'.length,
    'backward',
    both.pastes,
  )!
  expect(backward).toMatchObject({
    text: ' and \u200b[paste\u00a0#2\u00a0+30\u00a0lines]',
    caret: 0,
  })
  expect(expandPastes(backward.text, backward.pastes)).toBe(` and ${lines(30)}`)
  const forward = deletePasteAt(
    both.text,
    '\u200b[paste\u00a0#1\u00a0+20\u00a0lines] and '.length,
    'forward',
    both.pastes,
  )!
  expect(forward.text).toBe('\u200b[paste\u00a0#1\u00a0+20\u00a0lines] and ')
  expect(deletePasteAt(both.text, 3, 'backward', both.pastes)).toBeUndefined()
})
