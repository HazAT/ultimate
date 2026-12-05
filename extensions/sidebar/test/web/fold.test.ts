import { expect, it } from 'vitest'
import { foldLines } from '../../fold.web.ts'
import type { FoldLine, Group } from '../../fold.web.ts'

const tree: Record<number, number[]> = {
  1: [10, 20, 30, 40, 50],
  10: [11, 12],
  20: [21],
  40: [41, 42],
  50: [51],
}
const children = (id: number) => tree[id]
const show = (lines: FoldLine[]) =>
  lines.map((line) =>
    line.kind === 'group'
      ? `${line.group} ${line.count}${line.open ? ' open' : ''}`
      : `${line.depth}:${line.id}${line.fold ? ` +${line.fold.count}${line.fold.open ? ' open' : ''}` : ''}`,
  )
const states =
  (of: Record<number, Group | undefined>) =>
  (id: number): Group | undefined =>
    id in of ? of[id] : 'done'

it('folds a finished branch into one closed done line', () => {
  expect(show(foldLines(1, children, states({}), new Set()))).toEqual(['done 5'])
})

it('groups children by the most pressing state of their subtree, working and waiting open', () => {
  const lines = foldLines(
    1,
    children,
    states({ 21: 'working', 30: 'waiting', 42: 'failed' }),
    new Set(),
  )
  expect(show(lines)).toEqual([
    'working 1 open',
    '1:20',
    '2:21',
    'waiting 1 open',
    '1:30',
    'failed 1',
    'done 2',
  ])
})

it('flips a group from its default on its key, and folds a still subtree into its row', () => {
  const opened = new Set(['group:working', 'group:failed', 'group:done', '50'])
  const lines = foldLines(1, children, states({ 21: 'working', 42: 'failed' }), opened)
  expect(show(lines)).toEqual([
    'working 1',
    'failed 1 open',
    '1:40',
    '2:41',
    '2:42',
    'done 3 open',
    '1:10 +2',
    '1:30',
    '1:50 +1 open',
    '2:51',
  ])
})

it('counts a subagent whose status has not loaded as done, but never folds its children', () => {
  const lines = foldLines(1, children, states({ 10: undefined }), new Set(['group:done']))
  expect(show(lines).slice(0, 4)).toEqual(['done 5 open', '1:10', '2:11', '2:12'])
})
