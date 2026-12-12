import { expect, test } from 'vitest'
import { dayKey, dayLabel, ranges, search } from '../../match.web.ts'

const items = [
  { text: 'Review the payments PR and list anything risky' },
  { text: 'address the review comments' },
  { text: 'draft release notes' },
]

test('every word must appear, in any order and case', () => {
  expect(search(items, 'PR review')).toEqual([items[0]])
  expect(search(items, 'REVIEW')).toEqual([items[0], items[1]])
  expect(search(items, '  review   comments ')).toEqual([items[1]])
  expect(search(items, 'review missing')).toEqual([])
})

test('an empty query keeps every item in its order', () => {
  expect(search(items, '')).toEqual(items)
  expect(search(items, '   ')).toEqual(items)
})

test('ranges mark each word wherever it appears, merged and in order', () => {
  expect(ranges('Review the review', 'review')).toEqual([
    [0, 6],
    [11, 17],
  ])
  expect(ranges('payments PR', 'pr pay')).toEqual([
    [0, 3],
    [9, 11],
  ])
  // Overlapping words merge into one range.
  expect(ranges('release', 'rel lease')).toEqual([[0, 7]])
  expect(ranges('anything', '')).toEqual([])
})

test('days read as Today, Yesterday, then a date', () => {
  const now = new Date(2026, 11, 9, 15, 0).getTime()
  expect(dayLabel(new Date(2026, 11, 9, 0, 5).getTime(), now)).toBe('Today')
  expect(dayLabel(new Date(2026, 11, 8, 23, 55).getTime(), now)).toBe('Yesterday')
  expect(dayLabel(new Date(2026, 11, 6, 12).getTime(), now)).not.toBe('Yesterday')
})

test('day groups keep the year apart', () => {
  expect(dayKey(new Date(2026, 11, 9, 0, 5).getTime())).toBe(
    dayKey(new Date(2026, 11, 9, 23, 55).getTime()),
  )
  expect(dayKey(new Date(2026, 11, 9).getTime())).not.toBe(dayKey(new Date(2025, 11, 9).getTime()))
})

test('a text longer than the limit gets no highlights', () => {
  expect(ranges('abc abc', 'abc', 6)).toEqual([])
  expect(ranges('abc', 'abc', 6)).toEqual([[0, 3]])
})
