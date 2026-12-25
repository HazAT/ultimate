import type { ConversationId } from '@earendil-works/pi-durable'
import { createContext, createMemo, useContext } from 'solid-js'
import {
  api,
  openPanel,
  ParkedRuns,
  ROOT,
  showSurface,
  switchConversation,
  useConversations,
  useConversationsById,
  useDocOf,
  useNow,
  useStore,
  useUiState,
  useAllProvided,
  useProvided,
  type JsonValue,
} from '@/sdk/solid'
import type { ConversationSummary } from '../../shared/protocol.ts'
import { OverviewDoc } from '../conversations/refs.ts'
import { hiddenConversationIds } from '../conversations/ui.solid.tsx'
import { MessagesDoc, type Message } from '../messages/refs.ts'
import {
  conversationWait,
  emptyMessages,
  useUnderway,
  waitLabel,
  WaitTimers,
} from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import type { Workspace, WorkspaceIndex } from '../workspaces/types.ts'
import { topLevelRows } from './listed.web.ts'
import { Unlisted } from './points.web.ts'

export type SidebarConversation = ConversationSummary & { workspace?: Workspace }
const emptyWorkspaces: WorkspaceIndex = {
  items: {},
  queue: [],
  landers: {},
  landerConversations: {},
  results: {},
}

export const useSidebarState = <T extends JsonValue>(key: string, initial: T) =>
  useUiState<T>(`ext.conversations.${key}`, initial)

export const useSurface = () => useStore((state) => state.ui.surface?.id ?? 'agent')
export const useShownId = () => useStore((state) => state.view?.conversation.id ?? state.requested)

export const shell = {
  showSurface,
  openPanel,
  switchConversation: (id: ConversationId, options?: { replace?: boolean }) => {
    showSurface('agent')
    switchConversation(id, options)
  },
}

export const standingAgent = (conversation: SidebarConversation) =>
  conversation.label === 'lander' ||
  (conversation.label === 'agent' &&
    conversation.parentConversationId === undefined &&
    conversation.ownerTaskId === undefined)

export const newestInputFirst = (a: SidebarConversation, b: SidebarConversation) =>
  (b.inputAt ?? 0) - (a.inputAt ?? 0) || b.id - a.id

const emptyParked: ReadonlySet<ConversationId> = new Set()

const sameIdSet = (a: ReadonlySet<number>, b: ReadonlySet<number>) => {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

export function useSidebarData() {
  const surface = useSurface()
  const conversationShown = useShownId()
  const shownId = createMemo(() => (surface() === 'agent' ? conversationShown() : undefined))
  const now = useNow(60_000)
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const row = (id: number) => overview()?.conversations[id]
  const messages = useDocOf(() => ROOT, MessagesDoc)
  const log = () => messages() ?? emptyMessages
  const messagesBySender = createMemo(() => {
    const groups = new Map<number, { messages: Message[] }>()
    for (const message of log().messages) {
      if (typeof message.from !== 'number') continue
      const group = groups.get(message.from)
      if (group) group.messages.push(message)
      else groups.set(message.from, { messages: [message] })
    }
    return groups
  })
  const logOf = (id: number) => messagesBySender().get(id) ?? emptyMessages
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const index = () => workspaces() ?? emptyWorkspaces
  const conversations = useConversations()
  const standingIds = useDocOf(() => ROOT, StandingDoc)
  const ultimateId = () => standingIds()?.ultimate
  const parkedRuns = useProvided(ParkedRuns, () => null)
  const parked = (id: ConversationId) => (parkedRuns() ?? emptyParked).has(id)
  const exclusions = useAllProvided(Unlisted, ultimateId)
  const unlisted = createMemo(() => new Set(exclusions().flatMap((set) => [...set])))
  const timers = useProvided(WaitTimers, () => null)
  const underway = useUnderway()
  const [concludedIds] = useSidebarState<number[]>('concluded', [])
  const [seen] = useSidebarState<Record<string, number>>('seen', {})
  const [seenSince] = useSidebarState<number | null>('seenSince', null)
  const [expanded, setExpanded] = useSidebarState<number[]>('expanded', [])
  const byId = useConversationsById()
  const busy = (id: ConversationId) => !parked(id) && underway(id) === 'self'
  const byConversation = (id: ConversationId): SidebarConversation => ({
    ...byId().get(id)!,
    busy: busy(id),
    workspace: index().items[id],
  })
  const topOf = (id?: ConversationId) => {
    let current = id === undefined ? undefined : byId().get(id)
    while (current?.parentConversationId !== undefined)
      current = byId().get(current.parentConversationId)
    return current?.id
  }
  const listedAncestor = (id?: ConversationId) => {
    const visited = new Set<ConversationId>()
    let current = id
    while (current !== undefined && unlisted().has(current)) {
      if (visited.has(current)) return undefined
      visited.add(current)
      const parent = byId().get(current)?.branchOf?.conversationId
      if (parent === undefined) return current
      current = parent
    }
    return current
  }
  const shownTop = createMemo(() => topOf(shownId()))
  const hidden = createMemo(() => hiddenConversationIds(conversations(), concludedIds()), {
    equals: sameIdSet,
  })
  const topLevel = createMemo(() =>
    topLevelRows(conversations(), unlisted())
      .filter((conversation) => conversation.id !== ROOT)
      .toSorted(newestInputFirst),
  )
  const subagents = createMemo(() => {
    const result = new Map<ConversationId, ConversationId[]>()
    for (const child of conversations()) {
      const parent = child.parentConversationId
      if (parent === undefined || child.ownerTaskId === undefined) continue
      const group = result.get(parent) ?? []
      group.push(child.id)
      result.set(parent, group)
    }
    return result
  })
  const facts = (id: ConversationId) => ({
    id,
    kind: 'other' as const,
    runState: row(id)?.runState,
    busy: underway(id) !== undefined,
    parked: parked(id),
  })
  const unseen = (conversation: SidebarConversation) => {
    const at =
      seen()[conversation.id] ?? (conversation.branchOf ? (seenSince() ?? undefined) : undefined)
    return at !== undefined && (conversation.answerAt ?? 0) > at && conversation.id !== shownId()
  }
  const labelOf = (input: Parameters<typeof conversationWait>[0]) => {
    return waitLabel(conversationWait(input, logOf(input.id), timers()))
  }
  return {
    busy,
    byConversation,
    conversations,
    expanded,
    facts,
    hidden,
    index,
    labelOf,
    listedAncestor,
    log,
    logOf,
    now,
    parked,
    row,
    setExpanded,
    shownId,
    shownTop,
    standingIds,
    subagents,
    timers,
    topLevel,
    ultimateId,
    underway,
    unseen,
  }
}

export const SidebarData = createContext<ReturnType<typeof useSidebarData>>()
export const useData = () => useContext(SidebarData)

export const compactConversation = (id: ConversationId) => void api.compact(undefined, id)
