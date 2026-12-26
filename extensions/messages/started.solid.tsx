import { createMemo } from 'solid-js'
import { ROOT, useConversations, useDocOf, useTasks } from '@/sdk/solid'
import { createShared } from '../../lib/shared-root.web.ts'
import { underwayMapOf, type Underway } from '../../lib/underway.shared.ts'
import { BackgroundGroupsDoc, PendingWorkDoc } from '../coding-tools/refs.ts'
import { OverviewDoc } from '../conversations/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'

const emptyTasks: Readonly<Record<string, unknown>> = {}

const sameUnderway = (a: ReadonlyMap<number, Underway>, b: ReadonlyMap<number, Underway>) => {
  if (a.size !== b.size) return false
  for (const [id, status] of a) if (b.get(id) !== status) return false
  return true
}

const useSharedUnderway = createShared(() => {
  const conversations = useConversations()
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const groups = useDocOf(() => ROOT, BackgroundGroupsDoc)
  const work = useDocOf(() => ROOT, PendingWorkDoc)
  const tasks = useTasks()
  const hasPending = createMemo(() => {
    const pending = work()?.pending
    return !!pending && Object.keys(pending).length > 0
  })
  return createMemo(
    () =>
      underwayMapOf(conversations(), {
        overview: overview()?.conversations,
        queue: workspaces()?.queue,
        started: groups()?.started,
        pending: work()?.pending,
        live: hasPending() ? (tasks()?.tasks ?? emptyTasks) : emptyTasks,
      }),
    { equals: sameUnderway },
  )
})

export function useUnderway() {
  const state = useSharedUnderway()
  return (id: number) => state().get(id)
}
