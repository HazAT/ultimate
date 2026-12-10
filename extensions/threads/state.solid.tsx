import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import type { Accessor } from 'solid-js'
import {
  openPanel,
  ROOT,
  useAction,
  useConversationId,
  useConversations,
  useExtensionUiState,
  usePanels,
  useTranscript,
  keepLast,
} from '@/sdk/solid'
import type { ConversationSummary } from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { ActivityAction } from '../conversations/refs.ts'
import { useConcluded } from '../conversations/ui.solid.tsx'
import { NoteEntry } from './entries.shared.ts'

export const PANEL = 'threads'
const LABEL = 'thread'

export type Shown = { thread: ConversationId } | { at: EntryId }

export function useOpenThread() {
  const [threads, setThreads] = useExtensionUiState<Record<string, number>>('open', {})
  const [drafts, setDrafts] = useExtensionUiState<Record<string, number>>('draft', {})
  const shown = useConversationId()
  const panels = usePanels()
  const current = createMemo((): Shown | undefined => {
    const id = shown()
    if (id === undefined) return undefined
    const draft = drafts()[id]
    if (draft !== undefined) return { at: draft as EntryId }
    const thread = threads()[id]
    return thread === undefined ? undefined : { thread: thread as ConversationId }
  })
  const viewing = (thread: ConversationId) => {
    if (!panels.open() || panels.active()?.id !== PANEL) return false
    const item = current()
    return item !== undefined && 'thread' in item && item.thread === thread
  }
  const without = (record: Record<string, number>, source: ConversationId) => {
    const { [source]: _dropped, ...rest } = record
    return rest
  }
  const set = (source: ConversationId, next: Shown | undefined) => {
    setDrafts(next && 'at' in next ? { ...drafts(), [source]: next.at } : without(drafts(), source))
    setThreads(
      next && 'thread' in next
        ? { ...threads(), [source]: next.thread }
        : next
          ? threads()
          : without(threads(), source),
    )
  }
  return {
    shown,
    current,
    viewing,
    openThread: (source: ConversationId) => threads()[source] as ConversationId | undefined,
    open: (source: ConversationId, next: Shown) => {
      set(source, next)
      openPanel(PANEL)
    },
    close: (source: ConversationId) => set(source, undefined),
  }
}

export function useThreads() {
  const conversations = useConversations()
  return createMemo(() => conversations().filter((item) => item.label === LABEL))
}

export function threadIds() {
  const threads = useThreads()
  return createMemo(() => new Set(threads().map((item) => item.id)))
}

export function useThreadsOf(source: Accessor<ConversationId | undefined>) {
  const threads = useThreads()
  return createMemo(() =>
    threads()
      .filter((item) => item.forkOf?.conversationId === source())
      .toSorted((a, b) => a.id - b.id),
  )
}

function useComposerStarts() {
  const transcript = useTranscript()
  return createMemo(() => {
    const starts = new Set<ConversationId>()
    for (const entry of transcript())
      if (NoteEntry.is(entry) && entry.data.event === 'started' && entry.data.message)
        starts.add(entry.data.thread)
    return starts
  })
}

export function useThreadsByEntry(source: Accessor<ConversationId | undefined>) {
  const threads = useThreadsOf(source)
  const starts = useComposerStarts()
  return createMemo(() => {
    const byEntry = new Map<EntryId, ConversationSummary[]>()
    for (const thread of threads()) {
      if (starts().has(thread.id)) continue
      const at = thread.forkOf!.at
      byEntry.set(at, [...(byEntry.get(at) ?? []), thread])
    }
    return byEntry
  })
}

export function useOpenThreads(source: Accessor<ConversationId | undefined>) {
  const threads = useThreadsOf(source)
  const concluded = useConcluded()
  return createMemo(() => threads().filter((thread) => !concluded().includes(thread.id)))
}

export function useReplies(threads: Accessor<readonly ConversationSummary[]>) {
  const ids = createMemo(() => threads().map((thread) => thread.id))
  const moved = createMemo(() =>
    threads()
      .map((thread) => `${thread.id}:${thread.busy}:${thread.inputAt}:${thread.answerAt}`)
      .join(' '),
  )
  const activity = useAction(
    ActivityAction,
    () => ({ ids: ids().map((id) => parseConversationId(id)) }),
    { conversation: ROOT, onError: keepLast, on: moved },
  )
  return (id: ConversationId) => {
    const turns = activity.data()?.[id]?.turns
    if (turns === undefined) return undefined
    const busy = threads().find((thread) => thread.id === id)?.busy ?? false
    return Math.max(0, turns - (busy ? 1 : 0))
  }
}
