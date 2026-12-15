import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import {
  keepLast,
  ROOT,
  useAction,
  useConversations,
  useDocOf,
  useNow,
  useTasks,
  useTranscript,
  type ToolCallView,
} from '@/sdk/solid'
import { underwayOf } from '../../lib/underway.shared.ts'
import { useOverview } from '../conversations/ui.solid.tsx'
import { ActivityAction } from '../conversations/refs.ts'
import { MessageEntry } from '../entries/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { ReportEntry } from './refs.ts'
import { withoutReturnedModel } from './source.web.ts'

export type Report = { text: string; failed: boolean; stopped: boolean; at?: number }

const failure = /^Failed: /
const stoppedByUser = /^Failed: stopped by the user/

function reportOf(entry: EntryRecord, child: ConversationId): Report | undefined {
  const at = entry.model?.[0]?.timestamp
  if (MessageEntry.is(entry) && entry.data.from === child) {
    const { text, failed, stopped } = entry.data
    return {
      text: withoutReturnedModel(text).replace(failure, ''),
      failed: failed === true || failure.test(text),
      stopped: stopped === true || stoppedByUser.test(text),
      at,
    }
  }
  if (ReportEntry.is(entry) && entry.data.sender === child)
    return {
      text: withoutReturnedModel(entry.data.body),
      failed: entry.data.failed === true,
      stopped: false,
      at,
    }
  return undefined
}

export function useStartedChild(options: {
  call: () => ToolCallView
  child: () => ConversationId | undefined
  awaitsReport: () => boolean
}) {
  const conversations = useConversations()
  const overview = useOverview()
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const tasks = useTasks()
  const transcript = useTranscript()
  const underway = createMemo(() =>
    underwayOf(conversations(), {
      overview: overview(),
      queue: workspaces()?.queue,
      live: tasks()?.tasks ?? {},
    }),
  )
  const report = createMemo(() => {
    const child = options.child()
    if (child === undefined || !options.awaitsReport()) return undefined
    for (const entry of transcript()) {
      const found = reportOf(entry, child)
      if (found) return found
    }
    return undefined
  })
  const live = createMemo(() => {
    const status = options.call().status
    if (status === 'streaming' || status === 'pending' || status === 'running') return true
    const child = options.child()
    if (child === undefined || status !== 'done' || report()) return false
    return underway()(child) !== undefined
  })
  const now = useNow(1000, live)
  const ms = () => {
    const { startedAt, endedAt } = options.call()
    if (startedAt === undefined) return undefined
    const end = live() ? now() : options.awaitsReport() ? report()?.at : endedAt
    return end === undefined ? undefined : Math.max(0, end - startedAt)
  }
  const activity = useAction(
    ActivityAction,
    () => ({ ids: options.child() === undefined ? [] : [options.child()!] }),
    { conversation: ROOT, onError: keepLast, on: live },
  )
  const cost = () => {
    const child = options.child()
    return live() || child === undefined ? undefined : activity.data()?.[child]?.cost
  }
  return { live, report, ms, cost }
}

export const formatCost = (dollars: number) =>
  dollars < 0.005 ? undefined : `$${dollars < 10 ? dollars.toFixed(2) : Math.round(dollars)}`

export const outcomeLine = (markdown: string) =>
  markdown
    .replace(/^Status: \S+.*$/m, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(#+|[-*]|\d+\.)\s+(\[[ x]\]\s+)?/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
