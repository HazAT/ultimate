import { createMemo } from 'solid-js'
import { ROOT, useConversations, useDocOf } from '@/sdk/solid'
import { underwayOf } from '../../lib/underway.shared.ts'
import { BackgroundGroupsDoc, PendingWorkDoc } from '../coding-tools/refs.ts'
import { OverviewDoc } from '../conversations/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'

export function useUnderway() {
  const conversations = useConversations()
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const groups = useDocOf(() => ROOT, BackgroundGroupsDoc)
  const work = useDocOf(() => ROOT, PendingWorkDoc)
  const state = createMemo(() =>
    underwayOf(conversations(), {
      overview: overview()?.conversations,
      queue: workspaces()?.queue,
      started: groups()?.started,
      pending: work()?.pending,
    }),
  )
  return (id: number) => state()(id)
}
