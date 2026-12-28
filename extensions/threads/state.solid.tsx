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
import { createShared } from '../../lib/shared-root.web.ts'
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

const sameSummaries = (a: readonly ConversationSummary[], b: readonly ConversationSummary[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

const sameStringMap = <K,>(a: ReadonlyMap<K, string>, b: ReadonlyMap<K, string>) => {
  if (a.size !== b.size) return false
  for (const [key, value] of a) if (b.get(key) !== value) return false
  return true
}

const sameIdSet = (a: ReadonlySet<ConversationId>, b: ReadonlySet<ConversationId>) => {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

const useSharedThreads = createShared(() => {
  const conversations = useConversations()
  const threads = createMemo(() => conversations().filter((item) => item.label === LABEL), {
    equals: sameSummaries,
  })
  const bySource = createMemo(() => {
    const grouped = new Map<ConversationId, ConversationSummary[]>()
    for (const item of threads()) {
      const source = item.forkOf?.conversationId
      if (source === undefined) continue
      const list = grouped.get(source)
      if (list) list.push(item)
      else grouped.set(source, [item])
    }
    for (const list of grouped.values()) list.sort((a, b) => a.id - b.id)
    return grouped as ReadonlyMap<ConversationId, readonly ConversationSummary[]>
  })
  const ids = createMemo(() => new Set(threads().map((item) => item.id)), { equals: sameIdSet })
  return { threads, bySource, ids }
})

const useSharedBranchedFeatures = createShared(() => {
  const conversations = useConversations()
  const overview = useOverview()
  return createMemo(
    () => {
      const rows = overview()
      const matches: [ConversationId, number, string][] = []
      for (const item of conversations()) {
        const thread = item.branchOf?.conversationId
        if (thread === undefined || item.label === LABEL) continue
        const feature = rows[item.id]?.feature
        if (feature) matches.push([thread, item.id, feature])
      }
      matches.sort((a, b) => a[1] - b[1])
      const byThread = new Map<ConversationId, string>()
      for (const [thread, , feature] of matches) byThread.set(thread, feature)
      return byThread as ReadonlyMap<ConversationId, string>
    },
    { equals: sameStringMap },
  )
})

export function useThreads() {
  return useSharedThreads().threads
}

export function useThreadFeature() {
  const overview = useOverview()
  const branched = useSharedBranchedFeatures()
  return (thread: ConversationId) => overview()[thread]?.feature ?? branched().get(thread)
}

export function threadIds() {
  return useSharedThreads().ids
}

const emptyThreads: readonly ConversationSummary[] = []

export function useThreadsOf(source: Accessor<ConversationId | undefined>) {
  const { bySource } = useSharedThreads()
  return createMemo(() => {
    const id = source()
    return id === undefined ? emptyThreads : (bySource().get(id) ?? emptyThreads)
  })
}

const startsCache = new WeakMap<readonly EntryRecord[], ReadonlySet<ConversationId>>()

function composerStartsOf(entries: readonly EntryRecord[]) {
  let cached = startsCache.get(entries)
  if (!cached) {
    const starts = new Set<ConversationId>()
    for (const entry of entries)
      if (NoteEntry.is(entry) && entry.data.event === 'started' && entry.data.message)
        starts.add(entry.data.thread)
    startsCache.set(entries, (cached = starts))
  }
  return cached
}

const ownersCache = new WeakMap<readonly EntryRecord[], ReadonlyMap<EntryId, EntryId>>()

function toolOwnersOf(entries: readonly EntryRecord[]) {
  let cached = ownersCache.get(entries)
  if (!cached) {
    const calls = new Map<string, EntryId>()
    const owners = new Map<EntryId, EntryId>()
    for (const entry of entries) {
      const message = entry.model?.[0]
      if (entry.kind === 'pi.assistant' && message?.role === 'assistant') {
        for (const part of message.content)
          if (part.type === 'toolCall') calls.set(part.id, entry.id)
      } else if (entry.kind === 'pi.tool-result' && message?.role === 'toolResult') {
        const owner = calls.get(message.toolCallId)
        if (owner !== undefined) owners.set(entry.id, owner)
      }
    }
    ownersCache.set(entries, (cached = owners))
  }
  return cached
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

const hostsCache = new WeakMap<
  readonly EntryRecord[],
  { compact: unknown; hosts: ReadonlySet<EntryId> }
>()

export function useInlineThreadHosts() {
  const transcript = useTranscript()
  const compact = useCompact()
  return createMemo(() => {
    const entries = transcript()
    const folding = compact()
    const cached = hostsCache.get(entries)
    if (cached && cached.compact === folding) return cached.hosts
    const hosts = new Set<EntryId>()
    for (const entry of entries) if (isInlineHost(entry, folding)) hosts.add(entry.id)
    hostsCache.set(entries, { compact: folding, hosts })
    return hosts
  })
}

const byEntryCache = new WeakMap<
  readonly EntryRecord[],
  WeakMap<readonly ConversationSummary[], ReadonlyMap<EntryId, ConversationSummary[]>>
>()

export function useThreadsByEntry(source: Accessor<ConversationId | undefined>) {
  const threads = useThreadsOf(source)
  const transcript = useTranscript()
  return createMemo(() => {
    const entries = transcript()
    const list = threads()
    let forEntries = byEntryCache.get(entries)
    if (!forEntries) {
      forEntries = new WeakMap()
      byEntryCache.set(entries, forEntries)
    }
    let cached = forEntries.get(list)
    if (!cached) {
      const starts = composerStartsOf(entries)
      const owners = toolOwnersOf(entries)
      const byEntry = new Map<EntryId, ConversationSummary[]>()
      for (const thread of list) {
        if (starts.has(thread.id)) continue
        const at = owners.get(thread.forkOf!.at) ?? thread.forkOf!.at
        const group = byEntry.get(at)
        if (group) group.push(thread)
        else byEntry.set(at, [thread])
      }
      forEntries.set(list, (cached = byEntry))
    }
    return cached
  })
}

export function useOpenThreads(source: Accessor<ConversationId | undefined>) {
  const threads = useThreadsOf(source)
  const concluded = useConcluded()
  return createMemo(() => {
    const closed = new Set(concluded())
    return threads().filter((thread) => !closed.has(thread.id))
  })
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
