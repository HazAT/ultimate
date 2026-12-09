import { expect, it } from 'vitest'
import { workOf } from '../../work.web.ts'

it('counts commits ahead of the target and uncommitted edits of a branch', () => {
  expect(workOf('ultimate/47c790-12', { unlanded: 1, uncommitted: 4 })).toEqual({
    commits: 1,
    edits: 4,
  })
  expect(workOf('ultimate/47c790-12', { unlanded: 0, uncommitted: 0 })).toBeUndefined()
})
