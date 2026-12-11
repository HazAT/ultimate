import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  cn,
  events,
  formatAgo,
  showSurface,
  switchConversation,
  useNow,
  useShortcut,
  useUiState,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { SELECTED, WAIT_WARNING_AFTER_MS, amber, shown } from './items.web.ts'
import type { Anchor, Row, Selection } from './items.web.ts'

function InboxRow(props: {
  row: Row
  now: number
  current: boolean
  select: (row: Anchor) => void
}) {
  return (
    <Button
      aria-current={props.current ? 'true' : undefined}
      aria-label={`Read ${props.row.title} (${props.row.message === undefined ? props.row.key : `#${props.row.message}`})`}
      class={cn(
        'flex w-full flex-col items-stretch gap-1 px-3 py-2.5 text-left focus-visible:ring-1 hover:bg-accent/40',
        props.current && 'bg-accent/60 hover:bg-accent/60',
      )}
      data-inbox-row={props.row.message ?? props.row.key}
      onClick={(event) => {
        if (event?.currentTarget instanceof HTMLElement) event.currentTarget.blur()
        props.select(props.row)
      }}
      size={null}
      variant={null}
    >
      <span class="flex min-w-0 items-center gap-2">
        <Show
          when={props.row.conversation}
          fallback={<span class="font-mono text-[0.6563rem]">{props.row.from}</span>}
        >
          {(id) => (
            <ConversationRef
              class="font-mono text-[0.6563rem] text-muted-foreground/70"
              id={id()}
            />
          )}
        </Show>
        <span class="ml-auto flex shrink-0 items-center gap-2">
          <span class="shrink-0 rounded border border-border/70 px-1 font-mono text-[0.625rem] leading-4 text-muted-foreground">
            {props.row.tag}
          </span>
          <time
            class={cn(
              'shrink-0 font-mono text-[0.6875rem] tabular-nums',
              props.now - props.row.at > WAIT_WARNING_AFTER_MS ? amber : 'text-muted-foreground',
            )}
            datetime={new Date(props.row.at).toISOString()}
            title={`Asked ${new Date(props.row.at).toLocaleString()}`}
          >
            {formatAgo(props.row.at, props.now)}
          </time>
        </span>
      </span>
      <span class="truncate text-[0.8125rem] font-medium text-foreground">{props.row.title}</span>
      <Show when={props.row.gist}>
        <span class="truncate text-[0.75rem] font-normal text-muted-foreground">
          {props.row.gist}
          <Show when={props.row.more}>
            <span class="font-mono text-[0.6875rem]"> +{props.row.more}</span>
          </Show>
        </span>
      </Show>
    </Button>
  )
}

const keyClass = 'h-4 min-w-4 rounded-[3px] px-1 font-mono text-[0.625rem]'

export function List(props: { rows: readonly Row[]; phone: boolean }) {
  const now = useNow(60_000)
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const current = createMemo(() => shown(props.rows, selected()))
  const select = ({ key, at }: Anchor) => setSelected({ key, at, open: true })

  const move = (step: number) => () => {
    const row = current()
    const rows = props.rows
    const at = rows.findIndex((candidate) => candidate.key === row?.key)
    select(rows[Math.max(0, Math.min(rows.length - 1, at + step))])
  }
  const open = () => {
    const { conversation, message } = current() ?? {}
    if (conversation === undefined) return
    if (message !== undefined) events.emit('messages:open', { conversation, message })
    showSurface('agent')
    switchConversation(conversation)
  }
  const keys = () => ({ when: () => !props.phone && !!current(), repeat: true })
  useShortcut('j', move(1), () => ({ ...keys(), description: 'Inbox: next item' }))
  useShortcut('k', move(-1), () => ({ ...keys(), description: 'Inbox: previous item' }))
  useShortcut('shift+o', open, () => ({
    ...keys(),
    repeat: false,
    description: 'Inbox: open its conversation',
  }))

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center justify-between px-5 pt-4 pb-2">
        <span class="section-label">
          Waiting on you · <span class={amber}>{props.rows.length}</span>
        </span>
        <span class="section-label">oldest first</span>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-inbox-list>
        <For each={props.rows} keyed={(row) => row.key}>
          {(row) => (
            <InboxRow
              current={!props.phone && row().key === current()?.key}
              now={now()}
              row={row()}
              select={select}
            />
          )}
        </For>
      </div>
      <Show when={!props.phone}>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-5 py-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>j</Kbd>
            <Kbd class={keyClass}>k</Kbd> next
          </span>
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>⇧↵</Kbd> accept picks
          </span>
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>⇧O</Kbd> open branch
          </span>
        </div>
      </Show>
    </div>
  )
}
