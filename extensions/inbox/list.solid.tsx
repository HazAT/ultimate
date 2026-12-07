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
import { AnsweredSection, NothingWaiting } from './chrome.solid.tsx'
import { SELECTED, WAIT_WARNING_AFTER_MS, amber, keyOf, selectAnchor, shown } from './items.web.ts'
import type { Anchor, Answered, Row, Selection } from './items.web.ts'

function InboxRow(props: {
  row: Row
  now: number
  current: boolean
  select: (row: Anchor) => void
}) {
  const time = () => props.row.settledAt ?? props.row.at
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
          fallback={<span class="font-mono text-[10.5px]">{props.row.from}</span>}
        >
          {(id) => (
            <ConversationRef class="font-mono text-[10.5px] text-muted-foreground/70" id={id()} />
          )}
        </Show>
        <span class="ml-auto flex shrink-0 items-center gap-2">
          <span class="shrink-0 rounded border border-border/70 px-1 font-mono text-[10px] leading-4 text-muted-foreground">
            {props.row.tag}
          </span>
          <time
            class={cn(
              'shrink-0 font-mono text-[11px] tabular-nums',
              !props.row.settled && props.now - props.row.at > WAIT_WARNING_AFTER_MS
                ? amber
                : 'text-muted-foreground',
            )}
            datetime={new Date(time()).toISOString()}
            title={`${props.row.settled ? 'Answered' : 'Asked'} ${new Date(time()).toLocaleString()}`}
          >
            {formatAgo(time(), props.now)}
          </time>
        </span>
      </span>
      <span class="truncate text-[13px] font-medium text-foreground">{props.row.title}</span>
      <Show when={props.row.settled}>
        {(settled) => (
          <span class="truncate text-xs text-muted-foreground">Answered by {settled().by}</span>
        )}
      </Show>
      <Show when={props.row.gist}>
        <span class="truncate text-[12px] font-normal text-muted-foreground">
          {props.row.gist}
          <Show when={props.row.more}>
            <span class="font-mono text-[11px]"> +{props.row.more}</span>
          </Show>
        </span>
      </Show>
    </Button>
  )
}

const keyClass = 'h-4 min-w-4 rounded-[3px] px-1 font-mono text-[10px]'

export function List(props: { rows: readonly Row[]; phone: boolean; today?: readonly Answered[] }) {
  const now = useNow(60_000)
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const current = createMemo(() => shown(props.rows, selected()))
  const select = (row: Anchor) => setSelected(selectAnchor(row, true))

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

  const waiting = createMemo(() => props.rows.filter((row) => !row.settled))
  const history = createMemo(() => props.rows.filter((row) => row.settled))
  const today = createMemo(() => {
    const historyKeys = new Set(history().map((row) => row.key))
    return (props.today ?? []).filter((row) => !historyKeys.has(keyOf(row.id)!))
  })
  const Rows = (group: { rows: readonly Row[] }) => (
    <For each={group.rows} keyed={(row) => row.key}>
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
      <Show when={waiting().length} fallback={<NothingWaiting class="px-5 pt-4 pb-2" />}>
        <div class="flex items-center justify-between px-5 pt-4 pb-2">
          <span class="section-label">
            Waiting on you · <span class={amber}>{waiting().length}</span>
          </span>
          <span class="section-label">oldest first</span>
        </div>
      </Show>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-inbox-list>
        <Rows rows={waiting()} />
        <Show when={history().length || today().length}>
          <AnsweredSection class="pt-4" today={today()}>
            <Rows rows={history()} />
          </AnsweredSection>
        </Show>
      </div>
      <Show when={!props.phone}>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-5 py-2 font-mono text-[11px] text-muted-foreground">
          <span class="flex items-center gap-1">
            <Kbd class={keyClass}>j</Kbd>
            <Kbd class={keyClass}>k</Kbd> next
          </span>
          <Show when={current()?.message !== undefined}>
            <span class="flex items-center gap-1">
              <Kbd class={keyClass}>⇧↵</Kbd> accept picks
            </span>
          </Show>
          <Show when={current()?.conversation !== undefined}>
            <span class="flex items-center gap-1">
              <Kbd class={keyClass}>⇧O</Kbd> open branch
            </span>
          </Show>
        </div>
      </Show>
    </div>
  )
}
