import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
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
import { LookIcon, SourceName, UrgentMark } from './item.solid.tsx'
import { SELECTED, amber, anchorOf, late, shown, since } from './items.web.ts'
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
      aria-label={`Read ${props.row.title} (${props.row.message === undefined ? props.row.key : `${props.row.source ? `${props.row.source.label} ` : ''}#${props.row.message}`})`}
      class={cn(
        'flex w-full flex-col items-stretch gap-1 px-3 py-2.5 text-left font-normal focus-visible:ring-1 hover:bg-accent/40',
        props.current && 'bg-accent/60 hover:bg-accent/60',
        props.row.source?.offline && 'opacity-60',
      )}
      data-inbox-row={props.row.source ? props.row.key : (props.row.message ?? props.row.key)}
      onClick={(event) => {
        if (event?.currentTarget instanceof HTMLElement) event.currentTarget.blur()
        props.select(props.row)
      }}
      size={null}
      variant={null}
    >
      <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
        <LookIcon class="size-3" look={props.row.look} />
        <Show when={props.row.source}>
          {(place) => (
            <>
              <SourceName class="min-w-0 text-muted-foreground/80" place={place()} />
              <Show when={place().offline}>
                <span class="shrink-0">offline</span>
              </Show>
              <span aria-hidden="true" class="text-muted-foreground/50">
                ·
              </span>
            </>
          )}
        </Show>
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
        <Show when={props.row.urgent}>
          <UrgentMark />
        </Show>
        <time
          class={cn(
            'ml-auto shrink-0 pl-2 text-[0.6875rem] tabular-nums',
            !props.row.quiet && late(props.row.look, props.row.at, props.now) && amber,
          )}
          datetime={new Date(props.row.at).toISOString()}
          title={
            props.row.tag === 'dismissed'
              ? `Dismissed ${new Date(props.row.at).toLocaleString()}`
              : since(props.row.look, props.row.at)
          }
        >
          {formatAgo(props.row.at, props.now)}
        </time>
      </span>
      <span class="line-clamp-2 text-[0.8125rem] leading-5 font-medium break-words whitespace-normal text-foreground">
        {props.row.title}
      </span>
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

type Group = {
  label: string
  rows: readonly Row[]
  bind: [Accessor<boolean>, (open: boolean) => void]
}

export function List(props: {
  rows: readonly Row[]
  groups?: readonly Group[]
  phone: boolean
  head: JSX.Element
  empty?: JSX.Element
}) {
  const now = useNow(60_000)
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const visible = createMemo(() => [
    ...props.rows,
    ...(props.groups ?? []).flatMap(({ rows, bind }) => (bind[0]() ? rows : [])),
  ])
  const current = createMemo(() => shown(visible(), selected()))
  const select = (row: Anchor) => setSelected({ ...anchorOf(row), open: true })

  const move = (step: number) => () => {
    const row = current()
    const rows = visible()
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
    repeat: false,
    description: 'Inbox: open its conversation',
  }))

  const renderRows = (rows: readonly Row[]) => (
    <For each={rows} keyed={(row) => row.key}>
      {(row) => (
        <InboxRow
          current={!props.phone && row().key === current()?.key}
          now={now()}
          row={row()}
          select={select}
        />
      )}
    </For>
  )
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      {props.head}
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-inbox-list>
        <div class="flex min-h-full flex-col">
          <Show when={props.rows.length} fallback={props.empty}>
            {renderRows(props.rows)}
          </Show>
          <For each={props.groups} keyed={(group) => group.label}>
            {(group) => (
              <Show when={group().rows.length}>
                <Collapsible
                  bind={group().bind}
                  class="-mx-2 mt-2 flex flex-col gap-0.5 border-t border-border/60 px-2 pt-2"
                >
                  <CollapsibleTrigger
                    aria-label={group().label}
                    class="group/section mx-2 flex h-7 items-center gap-1 rounded-md px-1 section-label outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <ChevronRight class="size-3 transition-transform group-data-open/section:rotate-90" />
                    {group().label}
                    <span class="text-muted-foreground/60 tabular-nums">
                      · {group().rows.length}
                    </span>
                  </CollapsibleTrigger>
                  <CollapsibleContent class="flex flex-col gap-0.5">
                    {renderRows(group().rows)}
                  </CollapsibleContent>
                </Collapsible>
              </Show>
            )}
          </For>
        </div>
      </div>
      <Show when={!props.phone && visible().length}>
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
