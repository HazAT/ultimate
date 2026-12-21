import { GitBranch, GitMerge, MessagesSquare } from '@lucide/solid'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { createMemo, For, Match, onSettled, Show, Switch } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  cn,
  formatAgo,
  MessageActions,
  renderEntry,
  showSurface,
  switchConversation,
  useConversationSummary,
  useNow,
  UserText,
} from '@/sdk/solid'
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { ConversationRef, FeatureTag, useConcluded } from '../conversations/ui.solid.tsx'
import { NoteEntry } from './entries.shared.ts'
import type { ThreadNote } from './refs.ts'
import { useOpenThread, useReplies, useThreadFeature } from './state.solid.tsx'

const INTERACTIVE =
  'a, button, input, textarea, select, label, summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="menuitem"], [role="slider"], [data-zoom-image], [data-message-actions], [data-ui="tool"], [data-questions-card]'

export function opensThread(event: MouseEvent, card: HTMLElement) {
  if (event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const target = event.target
  if (!(target instanceof Element) || !card.contains(target)) return false
  if (target.closest(INTERACTIVE)) return false
  const selection = window.getSelection()
  return !selection || selection.isCollapsed || !selection.toString()
}

export const NoteRow = renderEntry(NoteEntry, function ThreadNoteRow(props) {
  const posted = () => {
    const data = props.entry.data
    return data.event === 'started' && data.message
      ? { thread: data.thread, title: data.title, message: data.message }
      : undefined
  }
  return (
    <Show when={posted()} fallback={<NoteLine entry={props.entry} />}>
      {(started) => (
        <Posted
          entry={props.entry}
          message={started().message}
          thread={started().thread}
          title={started().title}
        />
      )}
    </Show>
  )
})

function Posted(props: {
  entry: EntryRecord
  thread: ConversationId
  title?: string
  message: { text: string; images?: { data: string; mimeType: string }[] }
}) {
  const summary = useConversationSummary(() => props.thread)
  const list = createMemo(() => (summary() ? [summary()!] : []))
  const replies = useReplies(list)
  const concluded = useConcluded()
  const { open, viewing } = useOpenThread()
  const featureOf = useThreadFeature()
  const feature = () => featureOf(props.thread)
  const accent = () => (feature() ? featureAccent(feature()!) : undefined)
  const now = useNow(60_000)
  const timestamp = () => props.entry.model?.[0]?.timestamp ?? 0
  const count = () => replies(props.thread)
  const closed = () => concluded().includes(props.thread)
  const shown = () => viewing(props.thread)
  const last = () => summary()?.answerAt ?? summary()?.inputAt
  const label = () => summary()?.title ?? props.title ?? 'Thread'
  const renamed = () => {
    const title = summary()?.title
    return title && title !== props.title ? title : undefined
  }
  let card: HTMLDivElement | undefined
  onSettled(() => {
    const element = card
    if (!element) return undefined
    const onClick = (event: MouseEvent) => {
      if (opensThread(event, element)) open(props.entry.conversationId, { thread: props.thread })
    }
    element.addEventListener('click', onClick)
    return () => element.removeEventListener('click', onClick)
  })
  return (
    <div class="group/message mt-3 first:mt-0" data-from="user" data-thread-posted={props.entry.id}>
      <div
        class={cn(
          'group/thread-card flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border bg-secondary/60 transition-colors hover:bg-secondary/80 data-[selected=true]:bg-secondary/80',
          accent()?.card ??
            'border-border/70 hover:border-brand/40 data-[selected=true]:border-brand/45',
        )}
        data-feature={feature()}
        data-selected={shown() ? 'true' : undefined}
        ref={(element) => (card = element)}
      >
        <div class="flex min-w-0 max-w-full flex-col gap-2 px-3.5 py-2.5 text-[0.875rem] leading-relaxed">
          <Show when={props.message.text}>
            {(text) => <UserText at={timestamp()} text={text()} />}
          </Show>
          <Show when={props.message.images?.length}>
            <div class="flex flex-wrap gap-2">
              <For each={props.message.images}>
                {(image, index) => (
                  <ToolImage alt={`Attached image ${index() + 1}`} image={image} />
                )}
              </For>
            </div>
          </Show>
        </div>
        <div
          class={cn(
            'flex min-w-0 items-center gap-x-2 gap-y-1 border-t border-border/50 max-sm:flex-wrap bg-muted/25 px-3.5 py-1.5 transition-colors group-hover/thread-card:bg-muted/50',
            shown() && 'bg-muted/50',
          )}
          data-thread-replies={props.entry.id}
        >
          <Button
            aria-label={`Open thread #${props.thread}: ${label()}`}
            class="flex h-auto min-w-0 flex-1 items-center justify-start gap-2 rounded-sm max-sm:flex-auto font-mono text-[0.6875rem] font-normal text-muted-foreground"
            data-selected={shown() ? 'true' : undefined}
            data-thread={props.thread}
            data-ui="transcript-meta"
            onClick={() => open(props.entry.conversationId, { thread: props.thread })}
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
                    'shrink-0 font-medium group-hover/thread-card:underline',
                    accent()?.text ?? 'text-brand',
                  )}
                >
                  {n() === 1 ? '1 reply' : `${n()} replies`}
                </span>
              )}
            </Show>
            <Show when={summary()?.busy}>
              <Shimmer class="shrink-0">replying…</Shimmer>
            </Show>
            <Show when={!count() && !summary()?.busy}>
              <span
                class={cn(
                  'shrink-0 font-medium group-hover/thread-card:underline',
                  accent()?.text ?? 'text-brand',
                )}
              >
                Open thread
              </span>
            </Show>
            <Show when={renamed()}>
              {(title) => <span class="min-w-0 truncate text-foreground/80">{title()}</span>}
            </Show>
            <Show when={closed()}>
              <span class="shrink-0 text-muted-foreground/60">· closed</span>
            </Show>
            <Show when={!summary()?.busy && last()}>
              {(at) => (
                <span class="shrink-0 text-muted-foreground/60 max-sm:hidden">
                  · {formatAgo(at(), now(), { ago: true })}
                </span>
              )}
            </Show>
          </Button>
          <MessageActions
            class="ml-auto shrink-0 flex-nowrap cursor-default"
            entry={props.entry}
            text={props.message.text}
            timestamp={timestamp()}
          />
        </div>
      </div>
    </div>
  )
}

function NoteLine(props: { entry: EntryRecord & { data: ThreadNote } }) {
  const note = () => props.entry.data
  const { open } = useOpenThread()
  const title = () => {
    const data = note()
    return data.event === 'landed' ? undefined : data.title
  }
  const target = () => {
    const data = note()
    return data.event === 'closed' || data.event === 'started' ? data.thread : data.branch
  }
  return (
    <Button
      aria-label={`Open #${target()} (thread note at entry ${props.entry.id})`}
      class="flex w-full min-w-0 items-center gap-3 font-mono text-[0.6875rem] font-normal text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70 hover:text-foreground"
      data-thread-note={note().event}
      data-ui="transcript-meta"
      onClick={() => {
        const data = note()
        if (data.event === 'closed' || data.event === 'started')
          open(props.entry.conversationId, { thread: data.thread })
        else {
          showSurface('agent')
          switchConversation(data.branch)
        }
      }}
      size={null}
      title={`Open #${target()}`}
      type="button"
      variant={null}
    >
      <span class="flex max-w-[80%] min-w-0 items-center gap-1.5">
        <Switch>
          <Match when={note().event === 'started'}>
            <MessagesSquare class="size-3 shrink-0 text-brand" />
            <span class="shrink-0">thread started →</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
          <Match when={note().event === 'branched'}>
            <GitBranch class="size-3 shrink-0 text-brand" />
            <span class="shrink-0">thread #{note().thread} branched →</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
          <Match when={note().event === 'landed'}>
            <GitMerge class="size-3 shrink-0 text-success" />
            <span class="shrink-0">thread #{note().thread} landed</span>
            <ConversationRef id={target()} />
          </Match>
          <Match when={note().event === 'closed'}>
            <MessagesSquare class="size-3 shrink-0" />
            <span class="shrink-0">thread closed ·</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
        </Switch>
      </span>
    </Button>
  )
}
