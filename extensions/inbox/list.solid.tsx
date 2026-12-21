import { Check } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { cn, formatAgo, useNow, useShortcut, useUiState } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { LookIcon, openBranch } from './item.solid.tsx'
import { SELECTED, amber, late, shown, since } from './items.web.ts'
import type { Anchor, Row, Selection } from './items.web.ts'

export function InboxRow(props: {
  row: Row
  now: number
  current: boolean
  select: (row: Row) => void
}) {
  return (
    <Button
      aria-current={props.current ? 'true' : undefined}
      aria-label={`Read ${props.row.title} (${props.row.message === undefined ? props.row.key : `#${props.row.message}`})`}
      class={cn(
        'flex w-full flex-col items-stretch gap-1 px-3 py-2.5 text-left font-normal focus-visible:ring-1 hover:bg-accent/40',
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
      <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
        <LookIcon class="size-3" look={props.row.look} />
        <Show when={props.row.conversation ?? props.row.from}>
          <Show
            when={props.row.conversation}
            fallback={<span class="min-w-0 truncate">{props.row.from}</span>}
          >
            {(id) => <ConversationRef class="min-w-0 text-muted-foreground/80" id={id()} />}
          </Show>
          <span aria-hidden="true" class="text-muted-foreground/50">
            ·
          </span>
        </Show>
        <span class="shrink-0">{props.row.tag}</span>
        <time
          class={cn(
            'ml-auto shrink-0 pl-2 text-[0.6875rem] tabular-nums',
            !props.row.closed && late(props.row.look, props.row.at, props.now) && amber,
          )}
          datetime={new Date(props.row.at).toISOString()}
          title={
            props.row.closed
              ? `${props.row.closed} ${new Date(props.row.at).toLocaleString()}`
              : since(props.row.look, props.row.at)
          }
        >
          {formatAgo(props.row.at, props.now)}
        </time>
      </span>
      <span
        class={cn(
          'text-[0.8125rem] leading-5 break-words whitespace-normal',
          props.row.closed
            ? 'line-clamp-1 text-muted-foreground'
            : 'line-clamp-2 font-medium text-foreground',
        )}
      >
        {props.row.title}
      </span>
      <Show when={props.row.answer}>
        {(answer) => (
          <span class="flex min-w-0 items-center gap-1.5 text-[0.75rem] font-normal text-foreground">
            <Check aria-hidden="true" class="size-3 shrink-0 text-brand" />
            <span class="truncate">{answer()}</span>
          </span>
        )}
      </Show>
      <Show when={!props.row.answer && props.row.gist}>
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

export function List(props: {
  rows: readonly Row[]
  phone: boolean
  head: JSX.Element
  past?: Row
  onSelect?: () => void
  children?: JSX.Element
}) {
  const now = useNow(60_000)
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const current = createMemo(() => shown(props.rows, selected()))
  const select = ({ key, at }: Anchor) => {
    props.onSelect?.()
    setSelected({ key, at, open: true })
  }

  const move = (step: number) => () => {
    const row = current()
    const rows = props.rows
    if (props.past && row) return select(row)
    const at = rows.findIndex((candidate) => candidate.key === row?.key)
    select(rows[Math.max(0, Math.min(rows.length - 1, at + step))])
  }
  const open = () => {
    const row = props.past ?? current()
    if (row) openBranch(row)
  }
  const keys = () => ({
    when: () => !props.phone && !!current(),
    repeat: true,
  })
  useShortcut('j', move(1), () => ({
    ...keys(),
    description: 'Inbox: next item',
  }))
  useShortcut('k', move(-1), () => ({
    ...keys(),
    description: 'Inbox: previous item',
  }))
  useShortcut('shift+o', open, () => ({
    ...keys(),
    when: () => !props.phone && !!(props.past ?? current()),
    repeat: false,
    description: 'Inbox: open its conversation',
  }))

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      {props.head}
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-inbox-list>
        <For each={props.rows} keyed={(row) => row.key}>
          {(row) => (
            <InboxRow
              current={!props.phone && !props.past && row().key === current()?.key}
              now={now()}
              row={row()}
              select={select}
            />
          )}
        </For>
        {props.children}
      </div>
      <Show when={!props.phone && props.rows.length > 0}>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-5 py-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>j</Kbd>
            <Kbd class={keyClass}>k</Kbd> next
          </span>
          <Show when={!props.past}>
            <span class="flex items-center gap-1">
              <Kbd class={keyClass}>⇧↵</Kbd> accept picks
            </span>
          </Show>
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>⇧O</Kbd> open branch
          </span>
        </div>
      </Show>
    </div>
  )
}
