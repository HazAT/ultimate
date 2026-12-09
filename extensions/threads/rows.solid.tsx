import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { MessagesSquare } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  cn,
  formatAgo,
  showSurface,
  switchConversation,
  useConversationId,
  useNow,
} from '@/sdk/solid'
import type { ConversationSummary } from '@/sdk/solid'
import { useConcluded } from '../conversations/ui.solid.tsx'
import {
  useComposerStarts,
  useThreadsByEntry,
  useOpenThread,
  useOpenThreads,
  useReplies,
} from './state.solid.tsx'

export function RepliesMark(props: { conversation: ConversationId; entry: EntryId }) {
  const byEntry = useThreadsByEntry(() => props.conversation)
  const threads = createMemo(() => byEntry().get(props.entry) ?? [])
  const replies = useReplies(threads)
  const concluded = useConcluded()
  const { open, current } = useOpenThread()
  const now = useNow(60_000)
  const starts = useComposerStarts()
  const posted = () => [...starts().values()].includes(props.entry)
  return (
    <Show when={threads().length > 0}>
      <div
        class={cn('flex min-w-0 flex-col gap-0.5', posted() && '-mt-8 md:pr-44 max-md:-mt-2')}
        data-thread-replies={props.entry}
      >
        <For each={threads()} keyed={(thread) => thread.id}>
          {(thread) => {
            const count = () => replies(thread().id)
            const closed = () => concluded().includes(thread().id)
            const shown = () => {
              const item = current()
              return item !== undefined && 'thread' in item && item.thread === thread().id
            }
            const last = () => thread().answerAt ?? thread().inputAt
            return (
              <Button
                aria-label={`Open thread #${thread().id}: ${thread().title ?? 'Thread'}`}
                data-selected={shown() ? 'true' : undefined}
                class={cn(
                  'group/replies -mx-2 flex h-7 w-[calc(100%+1rem)] min-w-0 items-center justify-start gap-2 rounded-md px-2 font-mono text-[11px] font-normal text-muted-foreground hover:bg-muted/50',
                  shown() && 'bg-muted/50',
                )}
                data-thread={thread().id}
                data-ui="transcript-meta"
                onClick={() => open(props.conversation, { thread: thread().id })}
                size={null}
                title={closed() ? 'Open the closed thread' : 'Open the thread beside this one'}
                variant={null}
              >
                <MessagesSquare class="size-3 shrink-0 text-brand" />
                <Show when={count()}>
                  {(n) => (
                    <span class="shrink-0 font-medium text-brand group-hover/replies:underline">
                      {n() === 1 ? '1 reply' : `${n()} replies`}
                    </span>
                  )}
                </Show>
                <Show when={thread().busy}>
                  <Shimmer class="shrink-0">replying…</Shimmer>
                </Show>
                <span class="min-w-0 truncate text-foreground/80">
                  {thread().title ?? 'Thread'}
                </span>
                <Show when={closed()}>
                  <span class="shrink-0 text-muted-foreground/60">· closed</span>
                </Show>
                <Show when={!posted() && !thread().busy && last()}>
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
      </div>
    </Show>
  )
}

const SIDEBAR_THREADS = 3
const activityOf = (thread: ConversationSummary) =>
  Math.max(thread.inputAt ?? 0, thread.answerAt ?? 0)

export function SidebarThreads(props: { conversation: ConversationId }) {
  const open = useOpenThreads(() => props.conversation)
  const shown = useConversationId()
  const { openThread } = useOpenThread()
  const [expanded, setExpanded] = createSignal(false)
  const threads = createMemo(() =>
    open().toSorted((a, b) => activityOf(b) - activityOf(a) || b.id - a.id),
  )
  const active = () => (shown() === props.conversation ? openThread(props.conversation) : undefined)
  const listed = createMemo(() => {
    const all = threads()
    if (expanded()) return all
    const top = all.slice(0, SIDEBAR_THREADS)
    const current = all.find((thread) => thread.id === active())
    return current && !top.includes(current) ? [...top, current] : top
  })
  const hidden = () => threads().length - listed().length
  return (
    <Show when={threads().length > 0}>
      <ul class="flex flex-col pr-2 pb-0.5 pl-[30px]" data-sidebar-threads={props.conversation}>
        <For each={listed()} keyed={(thread) => thread.id}>
          {(thread) => <SidebarThread source={props.conversation} thread={thread()} />}
        </For>
        <Show when={hidden() > 0}>
          <li>
            <Button
              aria-label={`Show ${hidden()} more threads of #${props.conversation}`}
              class="h-5 font-mono text-[10.5px] leading-4 font-normal text-muted-foreground/60 hover:text-foreground"
              onClick={() => setExpanded(true)}
              size={null}
              variant={null}
            >
              +{hidden()} more
            </Button>
          </li>
        </Show>
      </ul>
    </Show>
  )
}

function SidebarThread(props: { source: ConversationId; thread: ConversationSummary }) {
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
    <li>
      <Button
        aria-current={active() ? 'true' : undefined}
        aria-label={`Open thread #${props.thread.id} of #${props.source}`}
        class={cn(
          'flex h-5 w-full min-w-0 items-center gap-1.5 rounded-sm font-mono text-[10.5px] leading-4 font-normal text-muted-foreground/80 hover:text-foreground',
          active() && 'text-foreground',
        )}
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
            props.thread.busy ? 'animate-pulse text-brand' : 'text-brand/70',
          )}
        />
        <span class="min-w-0 flex-1 truncate text-left">{props.thread.title ?? 'Thread'}</span>
        <span class="shrink-0 text-muted-foreground/50">#{props.thread.id}</span>
      </Button>
    </li>
  )
}
