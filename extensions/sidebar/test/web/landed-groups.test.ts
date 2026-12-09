import type { EntryId, ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { groupLandings } from '../../landings.web.ts'
import type { Landing } from '../../landings.web.ts'

const landing = (sha: string, base: string, feature?: string, title?: string): Landing => ({
  entry: Number.parseInt(sha, 16) as EntryId,
  from: 12 as ConversationId,
  at: 0,
  sha,
  base,
  commits: 1,
  ...(feature && { feature }),
  ...(title && { title }),
})

it('folds every landing of a feature into one row, at its newest landing', () => {
  const groups = groupLandings([
    landing('d', 'c', 'Sidebar'),
    landing('c', 'b', 'Pi Upgrade'),
    landing('b', 'a', 'Sidebar'),
    landing('a', '0', undefined, 'Fix the build'),
  ])
  expect(groups.map((group) => [group.label, group.landings.map((l) => l.sha)])).toEqual([
    ['Sidebar', ['d', 'b']],
    ['Pi Upgrade', ['c']],
    ['Fix the build', ['a']],
  ])
})
