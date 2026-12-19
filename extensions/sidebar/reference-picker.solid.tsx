import type { ConversationId } from '@earendil-works/pi-durable'
import { createEffect, createMemo, createSignal, For, onSettled, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  cn,
  column,
  ComposerRedirect,
  composerDraft,
  holdEscape,
  ParkedRuns,
  replaceInComposer,
  ROOT,
  useAllProvided,
  useConversationId,
  useConversations,
  useDocOf,
  useEvent,
  useProvided,
} from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import {
  AgentMark,
  AgentTitle,
  FeatureTag,
  hiddenConversationIds,
  useConcluded,
  useOverview,
} from '../conversations/ui.solid.tsx'
import { useUnderway } from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import type { WorkspaceIndex } from '../workspaces/types.ts'
import { Unlisted } from './points.web.ts'
import {
  mentionTrigger,
  rankReferenceCandidates,
  referenceToken,
  triggerKey,
} from './reference.web.ts'
import type { MentionTrigger, ReferenceCandidate } from './reference.web.ts'
import { standingAgent } from './state.solid.tsx'

const emptyWorkspaces: WorkspaceIndex = {
  items: {},
  queue: [],
  landers: {},
  landerConversations: {},
  results: {},
}
const emptyParked: ReadonlySet<ConversationId> = new Set()

export function ReferencePicker(props: SolidComposerProps) {
  const redirected = useContext(ComposerRedirect)
  const conversationId = useConversationId()
  const conversations = useConversations()
  const overview = useOverview()
  const concluded = useConcluded()
  const standingIds = useDocOf(() => ROOT, StandingDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const underway = useUnderway()
  const parkedRuns = useProvided(ParkedRuns, () => null)
  const ultimateId = () => standingIds()?.ultimate
  const exclusions = useAllProvided(Unlisted, ultimateId)

  const [trigger, setTrigger] = createSignal<MentionTrigger>()
  const [dismissed, setDismissed] = createSignal<string>()
  const [activeIndex, setActiveIndex] = createSignal(0)
  let listEl: HTMLDivElement | undefined
  let wrapperEl: HTMLDivElement | undefined

  const unlisted = createMemo(() => new Set(exclusions().flatMap((set) => [...set])))
  const hidden = createMemo(() => hiddenConversationIds(conversations(), concluded()))
  const standingById = createMemo(() => {
    const names = new Map<ConversationId, string>()
    for (const [name, id] of Object.entries(standingIds() ?? {})) names.set(id, name)
    return names
  })

  const candidates = createMemo((): ReferenceCandidate[] => {
    if (!trigger()) return []
    const index = workspaces() ?? emptyWorkspaces
    const parked = parkedRuns() ?? emptyParked
    const rows = overview()
    const excluded = unlisted()
    const closed = hidden()
    const standing = standingById()
    const queued = new Set(index.queue.map((item) => item.conversationId))
    const list: ReferenceCandidate[] = []
    for (const conversation of conversations()) {
      if (conversation.id === ROOT || excluded.has(conversation.id)) continue
      const isStanding = standingAgent({ ...conversation, workspace: index.items[conversation.id] })
      const standingName = isStanding
        ? (standing.get(conversation.id) ??
          (conversation.label === 'lander'
            ? 'lander'
            : conversation.title?.replace(/^@/, '') || undefined))
        : undefined
      const working = !parked.has(conversation.id) && underway(conversation.id) !== undefined
      const isClosed = closed.has(conversation.id)
      const subagent =
        conversation.parentConversationId !== undefined && conversation.ownerTaskId !== undefined
      const inFlight =
        !isStanding &&
        !isClosed &&
        !subagent &&
        (working ||
          queued.has(conversation.id) ||
          conversation.branchOf !== undefined ||
          index.items[conversation.id] !== undefined)
      const title =
        conversation.title ??
        (subagent ? `${conversation.label ?? 'Agent'} #${conversation.id}` : `#${conversation.id}`)
      list.push({
        id: conversation.id,
        token: referenceToken(conversation.id, standingName),
        title,
        feature: rows[conversation.id]?.feature,
        standing: standingName,
        working,
        inFlight,
        concluded: isClosed,
        subagent,
        latestAt: Math.max(conversation.inputAt ?? 0, conversation.answerAt ?? 0),
      })
    }
    return list
  })

  const matches = createMemo(() => {
    const active = trigger()
    if (!active) return []
    return rankReferenceCandidates(candidates(), active.query, conversationId())
  })

  const reset = () => {
    setTrigger(undefined)
    setDismissed(undefined)
  }
  createEffect(conversationId, reset)
  useEvent('ultimate:sent', reset)

  const open = createMemo(() => {
    if (redirected()?.draft !== undefined) return false
    const active = trigger()
    if (!active) return false
    if (dismissed() === triggerKey(active)) return false
    return matches().length > 0
  })

  const matchSignature = createMemo(() =>
    matches()
      .map((item) => item.id)
      .join(','),
  )
  createEffect(matchSignature, () => {
    setActiveIndex(0)
  })

  const dismiss = () => {
    const active = trigger()
    if (active) setDismissed(triggerKey(active))
  }

  createEffect(open, (isOpen) => (isOpen ? holdEscape(dismiss) : undefined))

  createEffect(
    () => (open() ? activeIndex() : -1),
    (index) => {
      if (index < 0) return
      listEl?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: 'nearest' })
    },
  )

  const readEditor = (target: EventTarget | null) => {
    if (!(target instanceof HTMLTextAreaElement)) return
    const next = mentionTrigger(target.value, target.selectionStart ?? 0, target.selectionEnd ?? 0)
    if (!next) {
      setTrigger(undefined)
      setDismissed(undefined)
      return
    }
    if (dismissed() && dismissed() !== triggerKey(next)) setDismissed(undefined)
    setTrigger(next)
  }

  const pick = (candidate: ReferenceCandidate | undefined) => {
    const active = trigger()
    const targetId = conversationId()
    if (!candidate || !active || targetId === undefined) return
    reset()
    if (composerDraft(targetId).text.slice(active.start, active.end) !== `#${active.query}`) return
    replaceInComposer(targetId, active.start, active.end, candidate.token)
  }

  onSettled(() => {
    const wrapper = wrapperEl
    if (!wrapper) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (!open() || event.isComposing) return
      const items = matches()
      if (!items.length) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopImmediatePropagation()
        setActiveIndex((index) => (index + 1) % items.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopImmediatePropagation()
        setActiveIndex((index) => (index - 1 + items.length) % items.length)
      } else if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        pick(items[activeIndex()] ?? items[0])
      }
    }
    const onInput = (event: Event) => readEditor(event.target)
    const onKeyUp = (event: KeyboardEvent) => {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === 'Tab' ||
        event.key === 'Escape'
      )
        return
      readEditor(event.target)
    }
    const onClick = (event: MouseEvent) => readEditor(event.target)
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget
      if (next instanceof Node && wrapper.contains(next)) return
      setTrigger(undefined)
    }
    wrapper.addEventListener('keydown', onKeyDown, { capture: true })
    wrapper.addEventListener('input', onInput)
    wrapper.addEventListener('keyup', onKeyUp)
    wrapper.addEventListener('click', onClick)
    wrapper.addEventListener('focusout', onFocusOut)
    return () => {
      wrapper.removeEventListener('keydown', onKeyDown, { capture: true })
      wrapper.removeEventListener('input', onInput)
      wrapper.removeEventListener('keyup', onKeyUp)
      wrapper.removeEventListener('click', onClick)
      wrapper.removeEventListener('focusout', onFocusOut)
    }
  })

  return (
    <div
      class="relative w-full"
      ref={(element) => {
        wrapperEl = element
      }}
    >
      <Show when={open()}>
        <div
          class={cn(
            column(props.dock),
            'pointer-events-none absolute inset-x-0 bottom-full z-50 pb-1',
          )}
        >
          <div
            aria-label="Reference a conversation"
            class="pointer-events-auto overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md"
            data-ui="reference-picker"
          >
            <div class="flex items-center justify-between border-b border-border/50 px-2.5 py-1 font-mono text-[0.625rem] text-muted-foreground">
              <span>Reference conversation</span>
              <span class="flex items-center gap-1.5 pointer-coarse:hidden max-sm:hidden">
                <span>
                  <Kbd>↑</Kbd> <Kbd>↓</Kbd>
                </span>
                <span>
                  <Kbd>↵</Kbd> insert
                </span>
                <span>
                  <Kbd>Esc</Kbd> close
                </span>
              </span>
            </div>
            <div
              class="max-h-60 overflow-y-auto overscroll-contain p-1"
              ref={(element) => {
                listEl = element
              }}
            >
              <For each={matches()} keyed={(item) => item.id}>
                {(item, index) => {
                  const highlighted = () => index() === activeIndex()
                  return (
                    <Button
                      aria-label={`Reference ${item().title} (${item().token})`}
                      class={cn(
                        'flex h-auto w-full items-center justify-start gap-2 rounded-sm px-2 py-1.5 text-left text-[0.7813rem] font-normal whitespace-nowrap outline-none select-none',
                        highlighted() ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
                        item().concluded && 'opacity-70',
                      )}
                      data-highlighted={highlighted() ? 'true' : undefined}
                      data-reference-option={item().id}
                      onClick={() => pick(item())}
                      onMouseEnter={() => setActiveIndex(index())}
                      onPointerDown={(event) => event.preventDefault()}
                      size={null}
                      tabindex={-1}
                      variant={null}
                    >
                      <Show
                        when={item().standing}
                        fallback={
                          <span
                            aria-hidden="true"
                            class={cn(
                              'size-1.5 shrink-0 rounded-full',
                              item().working
                                ? 'animate-pulse-dot bg-brand'
                                : item().inFlight
                                  ? 'bg-brand/50'
                                  : 'bg-muted-foreground/40',
                            )}
                          />
                        }
                      >
                        {(name) => (
                          <AgentMark
                            name={name()}
                            presence={item().working ? 'working' : undefined}
                            size="xs"
                          />
                        )}
                      </Show>
                      <Show when={item().feature}>
                        {(feature) => (
                          <FeatureTag class="max-w-[30%] shrink-0" feature={feature()} />
                        )}
                      </Show>
                      <span class="min-w-0 flex-1 truncate">
                        <Show when={item().standing} fallback={item().title}>
                          {(name) => <AgentTitle name={name()} />}
                        </Show>
                      </span>
                      <Show when={item().working}>
                        <span class="shrink-0 font-mono text-[0.625rem] text-brand">working</span>
                      </Show>
                      <Show when={item().concluded && !item().working}>
                        <span class="shrink-0 font-mono text-[0.625rem] text-muted-foreground/70">
                          concluded
                        </span>
                      </Show>
                      <span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                        {item().token}
                      </span>
                    </Button>
                  )
                }}
              </For>
            </div>
          </div>
        </div>
      </Show>
      {props.core}
    </div>
  )
}
