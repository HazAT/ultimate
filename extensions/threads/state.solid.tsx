import type { ToolCall } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import type { Accessor } from 'solid-js'
import {
  closePanel,
  openPanel,
  ROOT,
  useAction,
  useCompact,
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
import { useConcluded, useOverview } from '../conversations/ui.solid.tsx'
import { NoteEntry } from './entries.shared.ts'

export const PANEL = 'threads'
const LABEL = 'thread'

export type Shown = { thread: ConversationId } | { at: EntryId }

const sameShown = (a: Shown | undefined, b: Shown | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    (('thread' in a && 'thread' in b && a.thread === b.thread) ||
      ('at' in a && 'at' in b && a.at === b.at)))

export function useOpenThread() {
  const [threads, setThreads] = useExtensionUiState<Record<string, number>>('open', {})
  const [drafts, setDrafts] = useExtensionUiState<Record<string, number>>('draft', {})
  const shown = useConversationId()
  const panels = usePanels()
  const current = createMemo(
    (): Shown | undefined => {
      const id = shown()
      if (id === undefined) return undefined
      const draft = drafts()[id]
      if (draft !== undefined) return { at: draft as EntryId }
      const thread = threads()[id]
      return thread === undefined ? undefined : { thread: thread as ConversationId }
    },
    { equals: sameShown },
  )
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
    forget: (source: ConversationId, thread: ConversationId) => {
      if (threads()[source] !== thread) return
      if (viewing(thread)) closePanel()
      setThreads(without(threads(), source))
    },
  }
}

export function useThreads() {
  const conversations = useConversations()
  return createMemo(() => conversations().filter((item) => item.label === LABEL))
}

export function useThreadFeature() {
  const conversations = useConversations()
  const overview = useOverview()
  const branched = createMemo(() => {
    const byThread = new Map<ConversationId, string>()
    for (const item of conversations().toSorted((a, b) => a.id - b.id)) {
      const thread = item.branchOf?.conversationId
      const feature = overview()[item.id]?.feature
      if (thread !== undefined && item.label !== LABEL && feature) byThread.set(thread, feature)
    }
    return byThread
  })
  return (thread: ConversationId) => overview()[thread]?.feature ?? branched().get(thread)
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

function useToolOwners() {
  const transcript = useTranscript()
  return createMemo(() => {
    const calls = new Map<string, EntryId>()
    const owners = new Map<EntryId, EntryId>()
    for (const entry of transcript()) {
      const message = entry.model?.[0]
      if (entry.kind === 'pi.assistant' && message?.role === 'assistant') {
        for (const part of message.content)
          if (part.type === 'toolCall') calls.set(part.id, entry.id)
      } else if (entry.kind === 'pi.tool-result' && message?.role === 'toolResult') {
        const owner = calls.get(message.toolCallId)
        if (owner !== undefined) owners.set(entry.id, owner)
      }
    }
    return owners
  })
}

function isInlineHost(entry: EntryRecord, compact: ReturnType<ReturnType<typeof useCompact>>) {
  if (entry.kind === 'pi.user') return true
  if (entry.kind !== 'pi.assistant') return false
  if (!compact) return true
  const message = entry.model?.[0]
  if (message?.role !== 'assistant' || message.stopReason !== 'toolUse') return true
  const hasStep = message.content.some(
    (block) =>
      block.type === 'toolCall' ||
      (block.type === 'thinking' && (!!block.thinking || !!block.redacted)),
  )
  if (!hasStep) return true
  return message.content.some(
    (block): block is ToolCall => block.type === 'toolCall' && compact.keeps(block),
  )
}

export function useInlineThreadHosts() {
  const transcript = useTranscript()
  const compact = useCompact()
  return createMemo(() => {
    const hosts = new Set<EntryId>()
    const folding = compact()
    for (const entry of transcript()) if (isInlineHost(entry, folding)) hosts.add(entry.id)
    return hosts
  })
}

export function useThreadsByEntry(source: Accessor<ConversationId | undefined>) {
  const threads = useThreadsOf(source)
  const starts = useComposerStarts()
  const owners = useToolOwners()
  return createMemo(() => {
    const byEntry = new Map<EntryId, ConversationSummary[]>()
    for (const thread of threads()) {
      if (starts().has(thread.id)) continue
      const at = owners().get(thread.forkOf!.at) ?? thread.forkOf!.at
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

export function useHasOpenBranch() {
  const conversations = useConversations()
  const concluded = useConcluded()
  return (thread: ConversationId) =>
    conversations().some(
      (item) =>
        item.branchOf?.conversationId === thread &&
        item.parentConversationId === undefined &&
        item.label !== LABEL &&
        !concluded().includes(item.id),
    )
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
