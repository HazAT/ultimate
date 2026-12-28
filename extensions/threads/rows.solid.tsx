import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { CircleCheck, MessagesSquare } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, onSettled, Show, useContext } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  formatAgo,
  showSurface,
  switchConversation,
  useCompact,
  useConversationId,
  useNow,
  useTranscript,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ConversationSummary } from '@/sdk/solid'
import type { Underway } from '../../lib/underway.shared.ts'
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { ConcludeAction, FeatureTag, useConcluded } from '../conversations/ui.solid.tsx'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { useUnderway } from '../messages/ui.solid.tsx'
import { ConcludeDialog, useConclude } from '../sidebar/ui.solid.tsx'
import { AnchorScope, USER_BUBBLE_BORDER } from './anchor.solid.tsx'
import { StartEntry } from './entries.shared.ts'
import { opensThread } from './note.solid.tsx'
import {
  useInlineThreadHosts,
  useThreadsByEntry,
  useHasOpenBranch,
  useOpenThread,
  useOpenThreads,
  useReplies,
  useThreadFeature,
} from './state.solid.tsx'

function ownsHostBlock(
  entry: EntryRecord,
  blocks: readonly number[] | undefined,
  compact: ReturnType<ReturnType<typeof useCompact>>,
) {
  if (entry.kind !== 'pi.assistant' || !blocks) return true
  const message = entry.model?.[0]
  if (message?.role !== 'assistant' || message.content.length === 0) return true
  if (compact) {
    const visible = message.content.findLastIndex(
      (part) => part.type === 'toolCall' && compact.keeps(part),
    )
    if (visible >= 0) return blocks.includes(visible)
  }
  return blocks.includes(message.content.length - 1)
}

function ReplyRows(props: {
  conversation: ConversationId
  threads: readonly ConversationSummary[]
  inline?: boolean
}) {
  const replies = useReplies(() => props.threads)
  const concluded = useConcluded()
  const { open, viewing } = useOpenThread()
  const featureOf = useThreadFeature()
  const now = useNow(60_000)
  return (
    <For each={props.threads} keyed={(thread) => thread.id}>
      {(thread) => {
        const count = () => replies(thread().id)
        const closed = () => concluded().includes(thread().id)
        const shown = () => viewing(thread().id)
        const last = () => thread().answerAt ?? thread().inputAt
        const feature = () => featureOf(thread().id)
        const accent = () => (feature() ? featureAccent(feature()!) : undefined)
        return (
          <Button
            aria-label={`Open thread #${thread().id}: ${thread().title ?? 'Thread'}`}
            data-selected={shown() ? 'true' : undefined}
            class={cn(
              props.inline
                ? 'group/replies flex h-auto w-full min-w-0 items-center justify-start gap-2 rounded-sm py-0.5 font-mono text-[0.6875rem] font-normal text-muted-foreground'
                : 'group/replies -mx-2 flex h-7 w-[calc(100%+1rem)] min-w-0 items-center justify-start gap-2 rounded-md px-2 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:bg-muted/50',
              !props.inline && shown() && 'bg-muted/50',
            )}
            data-feature={feature()}
            data-thread={thread().id}
            data-ui="transcript-meta"
            onClick={() => open(props.conversation, { thread: thread().id })}
            size={null}
            title={closed() ? 'Open the closed thread' : 'Open the thread beside this one'}
            variant={null}
          >
            <MessagesSquare
              aria-hidden="true"
              class={cn('size-3 shrink-0', accent()?.text ?? 'text-brand')}
            />
            <Show when={feature()}>
              {(tag) => (
                <FeatureTag
                  class={cn('max-w-[55%] shrink-0', closed() && 'opacity-60')}
                  feature={tag()}
                />
              )}
            </Show>
            <Show when={count()}>
              {(n) => (
                <span
                  class={cn(
                    'shrink-0 font-medium',
                    accent()?.text ?? 'text-brand',
                    props.inline
                      ? 'group-hover/thread-card:underline group-hover/replies:underline'
                      : 'group-hover/replies:underline',
                  )}
                >
                  {n() === 1 ? '1 reply' : `${n()} replies`}
                </span>
              )}
            </Show>
            <Show when={thread().busy}>
              <Shimmer class="shrink-0">replying…</Shimmer>
            </Show>
            <span class="min-w-0 truncate text-foreground/80">{thread().title ?? 'Thread'}</span>
            <Show when={closed()}>
              <span class="shrink-0 text-muted-foreground/60">· closed</span>
            </Show>
            <Show when={!thread().busy && last()}>
              {(at) => (
                <span class="ml-auto shrink-0 text-muted-foreground/60 max-sm:hidden">
                  {formatAgo(at(), now(), { ago: true })}
                </span>
              )}
            </Show>
          </Button>
        )
      }}
    </For>
  )
}

export function ThreadedMessage(props: {
  entry: EntryRecord
  blocks?: readonly number[]
  core: JSX.Element
}) {
  const byEntry = useThreadsByEntry(() => props.entry.conversationId)
  const hosts = useInlineThreadHosts()
  const compact = useCompact()
  const transcript = useTranscript()
  const anchored = useContext(AnchorScope) !== null
  const threads = createMemo(() =>
    !anchored && ownsHostBlock(props.entry, props.blocks, compact()) && hosts().has(props.entry.id)
      ? (byEntry().get(props.entry.id) ?? [])
      : [],
  )
  const opening = createMemo(() => {
    if (anchored || props.entry.kind !== 'pi.user') return false
    const found = handoffOf(transcript(), props.entry.conversationId, true)
    return (
      found?.brief.id === props.entry.id &&
      StartEntry.is(found.reset) &&
      found.reset.data.replyTo === undefined
    )
  })
  return (
    <Show
      when={threads().length > 0}
      fallback={
        <Show when={opening()} fallback={props.core}>
          <ThreadOpening core={props.core} entry={props.entry} />
        </Show>
      }
    >
      <ThreadedCard core={props.core} entry={props.entry} threads={threads()} />
    </Show>
  )
}

function ThreadOpening(props: { entry: EntryRecord; core: JSX.Element }) {
  const featureOf = useThreadFeature()
  const feature = () => featureOf(props.entry.conversationId)
  const accent = () => (feature() ? featureAccent(feature()!) : undefined)
  return (
    <div
      class={cn('min-w-0', accent() && [accent()!.border, USER_BUBBLE_BORDER])}
      data-feature={feature()}
      data-thread-opening={props.entry.id}
    >
      {props.core}
    </div>
  )
}

function ThreadedCard(props: {
  entry: EntryRecord
  threads: readonly ConversationSummary[]
  core: JSX.Element
}) {
  const { open, viewing } = useOpenThread()
  const featureOf = useThreadFeature()
  const isUser = () => props.entry.kind === 'pi.user'
  const active = () => props.threads.find((thread) => viewing(thread.id))
  const shown = () => active() !== undefined
  const feature = () => {
    const target = active() ?? props.threads[0]
    return target ? featureOf(target.id) : undefined
  }
  let card: HTMLDivElement | undefined
  onSettled(() => {
    const element = card
    if (!element) return undefined
    const onClick = (event: MouseEvent) => {
      const target = active() ?? props.threads[0]
      if (target && opensThread(event, element))
        open(props.entry.conversationId, { thread: target.id })
    }
    element.addEventListener('click', onClick)
    return () => element.removeEventListener('click', onClick)
  })
  return (
    <div
      class={cn(
        'group/thread-card flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border transition-colors',
        isUser()
          ? 'mt-3 first:mt-0 bg-secondary/60 hover:bg-secondary/80 data-[selected=true]:bg-secondary/80'
          : 'mt-2 hover:bg-muted/20 data-[selected=true]:bg-muted/20',
        feature()
          ? featureAccent(feature()!).card
          : 'border-border/70 hover:border-brand/40 data-[selected=true]:border-brand/45',
      )}
      data-feature={feature()}
      data-selected={shown() ? 'true' : undefined}
      data-thread-host={props.entry.id}
      ref={(element) => (card = element)}
    >
      <div
        class={cn(
          'min-w-0 [&_[data-message-actions]]:cursor-default',
          isUser()
            ? '[&_.is-user]:mt-0 [&_.is-user]:gap-0 [&_.is-user>div>div]:rounded-none [&_.is-user>div>div]:border-0 [&_.is-user>div>div]:bg-transparent [&_.is-user>div>div]:pb-1 [&_[data-message-actions]]:mt-0 [&_[data-message-actions]]:px-3.5 [&_[data-message-actions]]:pb-1'
            : 'px-3.5 py-2.5 [&>section]:mt-0',
        )}
      >
        {props.core}
      </div>
      <div
        class={cn(
          'flex min-w-0 flex-col gap-0.5 border-t border-border/50 bg-muted/25 px-3.5 py-1.5 transition-colors group-hover/thread-card:bg-muted/50',
          shown() && 'bg-muted/50',
        )}
        data-thread-replies={props.entry.id}
      >
        <ReplyRows conversation={props.entry.conversationId} inline threads={props.threads} />
      </div>
    </div>
  )
}

export function RepliesMark(props: { conversation: ConversationId; entry: EntryId }) {
  const byEntry = useThreadsByEntry(() => props.conversation)
  const hosts = useInlineThreadHosts()
  const threads = createMemo(() =>
    hosts().has(props.entry) ? [] : (byEntry().get(props.entry) ?? []),
  )
  return (
    <Show when={threads().length > 0}>
      <div class="flex min-w-0 flex-col gap-0.5" data-thread-replies={props.entry}>
        <ReplyRows conversation={props.conversation} threads={threads()} />
      </div>
    </Show>
  )
}

const SIDEBAR_THREADS = 3
const stopping: Record<Underway, (id: ConversationId) => string> = {
  self: (id) =>
    `#${id} hasn't finished its answer. Concluding stops it, along with its subagents and background commands.`,
  below: (id) =>
    `#${id}'s subagents are still working. Concluding stops them, along with its background commands.`,
  background: (id) => `#${id} still runs work in the background. Concluding stops it.`,
}
const activityOf = (thread: ConversationSummary) =>
  Math.max(thread.inputAt ?? 0, thread.answerAt ?? 0)

export function SidebarThreads(props: { conversation: ConversationId }) {
  const open = useOpenThreads(() => props.conversation)
  const { openThread, forget } = useOpenThread()
  const threads = createMemo(() =>
    open().toSorted((a, b) => activityOf(b) - activityOf(a) || b.id - a.id),
  )
  const conclude = async (id: ConversationId) => {
    const who = writerNow()
    const source = props.conversation
    await api.action(ConcludeAction, { ids: [id] })
    writingAs(who, () => forget(source, id))
  }
  return (
    <Show when={threads().length > 0}>
      <ThreadList
        conclude={conclude}
        open={openThread(props.conversation)}
        source={props.conversation}
        threads={threads()}
      />
    </Show>
  )
}

function ThreadList(props: {
  source: ConversationId
  threads: readonly ConversationSummary[]
  open?: ConversationId
  conclude: (id: ConversationId) => Promise<void>
}) {
  const shown = useConversationId()
  const featureOf = useThreadFeature()
  const underway = useUnderway()
  const hasOpenBranch = useHasOpenBranch()
  const [expanded, setExpanded] = createSignal(false)
  const active = () => (shown() === props.source ? props.open : undefined)
  const listed = createMemo(() => {
    const all = props.threads
    if (expanded()) return all
    const top = all.slice(0, SIDEBAR_THREADS)
    const current = all.find((thread) => thread.id === active())
    return current && !top.includes(current) ? [...top, current] : top
  })
  const hidden = () => props.threads.length - listed().length
  let focusNext: ConversationId | undefined
  const rowToFocus = () =>
    document.querySelector<HTMLElement>(`[data-sidebar-thread="${focusNext}"]`) ??
    document.querySelector<HTMLElement>(
      `[data-ui="sidebar-row"][data-conversation="${props.source}"] button`,
    )
  const concluding = useConclude({
    conclude: async (id) => {
      const ids = listed().map((thread) => thread.id)
      const at = ids.indexOf(id)
      await props.conclude(id)
      focusNext = ids[at + 1] ?? ids[at - 1]
      const focused = document.activeElement
      if (focused === document.body || focused?.closest(`[data-thread-row="${id}"]`))
        rowToFocus()?.focus()
    },
    stops: (id) => {
      const work = underway(id)
      return work && stopping[work](id)
    },
    keeps: (id) =>
      hasOpenBranch(id)
        ? `Branches it started carry on and report to #${props.source}.`
        : undefined,
  })
  const request = (id: ConversationId) => {
    focusNext = id
    return concluding.request(id)
  }
  return (
    <>
      <ConcludeDialog finalFocus={() => rowToFocus()} of={concluding} />
      <ul class="flex flex-col pr-2 pb-0.5 pl-[30px]" data-sidebar-threads={props.source}>
        <For each={listed()} keyed={(thread) => thread.id}>
          {(thread) => (
            <SidebarThread
              conclude={() => request(thread().id)}
              feature={featureOf(thread().id)}
              source={props.source}
              thread={thread()}
            />
          )}
        </For>
        <Show when={hidden() > 0}>
          <li>
            <Button
              aria-label={`Show ${hidden()} more threads of #${props.source}`}
              class="h-5 font-mono text-[0.6563rem] leading-4 font-normal text-muted-foreground/60 hover:text-foreground"
              onClick={() => setExpanded(true)}
              size={null}
              variant={null}
            >
              +{hidden()} more
            </Button>
          </li>
        </Show>
      </ul>
    </>
  )
}

function SidebarThread(props: {
  source: ConversationId
  thread: ConversationSummary
  feature?: string
  conclude: () => Promise<unknown>
}) {
  const shown = useConversationId()
  const { open, current } = useOpenThread()
  const active = () => {
    const item = current()
    return (
      shown() === props.source &&
      item !== undefined &&
      'thread' in item &&
      item.thread === props.thread.id
    )
  }
  return (
    <li class="group/thread relative" data-thread-row={props.thread.id}>
      <Button
        aria-current={active() ? 'true' : undefined}
        aria-label={`Open thread #${props.thread.id} of #${props.source}`}
        class={cn(
          'flex h-5 w-full min-w-0 items-center gap-1.5 rounded-sm font-mono text-[0.6563rem] leading-4 font-normal text-muted-foreground/80 group-hover/thread:text-foreground pointer-coarse:pr-6',
          active() && 'text-foreground',
        )}
        data-feature={props.feature}
        data-sidebar-thread={props.thread.id}
        onClick={() => {
          showSurface('agent')
          switchConversation(props.source)
          open(props.source, { thread: props.thread.id })
        }}
        size={null}
        title={props.thread.title}
        variant={null}
      >
        <MessagesSquare
          class={cn(
            'size-3 shrink-0',
            props.thread.busy && 'animate-pulse',
            props.feature
              ? featureAccent(props.feature).text
              : props.thread.busy
                ? 'text-brand'
                : 'text-brand/70',
          )}
        />
        <Show when={props.feature}>
          {(tag) => <FeatureTag class="max-w-[45%] shrink-0" feature={tag()} />}
        </Show>
        <span class="min-w-0 flex-1 truncate text-left">{props.thread.title ?? 'Thread'}</span>
        <span class="shrink-0 text-muted-foreground/50 pointer-fine:group-hover/thread:invisible pointer-fine:group-focus-within/thread:invisible">
          #{props.thread.id}
        </span>
      </Button>
      <Button
        aria-label={`Conclude thread #${props.thread.id}`}
        class="invisible absolute top-0 right-0 flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none group-hover/thread:visible group-focus-within/thread:visible pointer-coarse:visible hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-pending:visible"
        onClick={() => props.conclude()}
        size={null}
        title="Conclude"
        variant={null}
      >
        <CircleCheck class="size-3.5" />
      </Button>
    </li>
  )
}
