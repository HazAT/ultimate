import { Inbox as InboxGlyph } from '@lucide/solid'
import { createEffect, createMemo, For, Match, Show, Switch } from 'solid-js'
import { Header, Sidebar, useNow, useSurface, useUiState, useViewport } from '@/sdk/solid'
import {
  Badge,
  LinkOverlay,
  LoadingPane,
  MissingPane,
  SidebarRow,
  Zero,
  showOnAppIcon,
} from './chrome.solid.tsx'
import { FILTER, SURFACE, answeredToday, asFilter, filtered, toRow } from './items.web.ts'
import type { Filter } from './items.web.ts'
import { AddTodo, Filters } from './filters.solid.tsx'
import { List } from './list.solid.tsx'
import { Reading } from './reading.solid.tsx'
import { useSelection } from './selection.solid.tsx'
import { Waiting } from './ui.solid.tsx'

export function InboxSurface() {
  const { all, entries: waiting, messages, failures, loaded } = Waiting()
  const [stored, setFilter] = useUiState<Filter>(FILTER, 'all')
  const filter = () => asFilter(stored())
  const entries = createMemo(() => filtered(all(), filter()))
  const viewport = useViewport()
  const phone = () => viewport() !== 'desktop'
  const now = useNow(60_000)
  const { view, item, settled, selected, setSelected } = useSelection(entries, loaded)
  const rows = createMemo(() => entries().map(toRow))
  const close = () =>
    setSelected((current) => {
      if (!current) return null
      return view().kind === 'missing' ? null : { ...current, open: false }
    })
  const dismissMissing = () => setSelected(null)
  const head = () => (
    <div class="flex flex-col gap-2 px-3 pt-3 pb-2">
      <Filters all={all()} />
      <AddTodo />
    </div>
  )
  const reading = () => {
    if (!selected()?.open) return false
    const current = view()
    return (
      current.kind === 'item' ||
      current.kind === 'missing' ||
      (current.kind === 'loading' && current.key !== undefined)
    )
  }
  const openItem = createMemo(() => {
    const entry = item()
    return entry ? [entry] : []
  })
  const loadingView = createMemo(() => {
    const current = view()
    return current.kind === 'loading' ? current : undefined
  })
  const missingView = createMemo(() => {
    const current = view()
    return current.kind === 'missing' ? current : undefined
  })
  const pane = () => (
    <Switch>
      <Match when={openItem().length > 0}>
        <For each={openItem()} keyed={(entry) => entry.key}>
          {(entry) => <Reading entry={entry()} now={now()} onBack={close} phone={phone()} />}
        </For>
      </Match>
      <Match when={loadingView()}>
        {(state) => (
          <LoadingPane
            itemKey={state().key}
            onBack={phone() && reading() ? close : undefined}
            phone={phone()}
          />
        )}
      </Match>
      <Match when={missingView()}>
        {(state) => (
          <MissingPane
            all={all()}
            hasWaiting={entries().length > 0}
            itemKey={state().key}
            messages={messages()}
            onBack={phone() ? close : undefined}
            onDismiss={dismissMissing}
            onShowFilter={setFilter}
            phone={phone()}
          />
        )}
      </Match>
    </Switch>
  )
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Show when={!phone() || !reading()}>
          <Header>
            <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
              <InboxGlyph class="size-4 text-muted-foreground" />
              Inbox <Badge count={waiting().length} />
            </span>
          </Header>
        </Show>
        <div class="flex flex-col gap-1 px-3 has-[[data-extension-error]]:py-1.5">{failures}</div>
        <Show
          when={entries().length > 0}
          fallback={
            <Show
              when={phone() && reading()}
              fallback={
                <div class="flex min-h-0 flex-1 flex-col">
                  {head()}
                  <Show when={view().kind === 'empty'} fallback={pane()}>
                    <Zero filter={filter()} today={answeredToday(messages(), now())} />
                  </Show>
                </div>
              }
            >
              {pane()}
            </Show>
          }
        >
          <Show
            when={!phone()}
            fallback={
              <Show
                when={reading()}
                fallback={<List head={head()} phone rows={rows()} settled={settled()} />}
              >
                {pane()}
              </Show>
            }
          >
            <div class="flex min-h-0 flex-1">
              <div class="flex w-[24rem] shrink-0 flex-col border-r border-border/70">
                <List head={head()} phone={false} rows={rows()} settled={settled()} />
              </div>
              {pane()}
            </div>
          </Show>
        </Show>
      </main>
    </div>
  )
}

export function InboxSidebar() {
  const active = useSurface()
  const { entries, failures } = Waiting()
  return (
    <>
      <SidebarRow
        active={active() === SURFACE}
        count={entries().length}
        oldest={entries()[0]?.at}
      />
      {failures}
    </>
  )
}

export function WaitingBadge() {
  const { entries, failures } = Waiting()
  return (
    <>
      <Badge count={entries().length} />
      {failures}
    </>
  )
}

export function AppBadge() {
  const { entries, loaded } = Waiting()
  const count = createMemo(() => (loaded() ? entries().length : undefined))
  createEffect(count, (shown) => {
    if (shown !== undefined) showOnAppIcon(shown)
  })
  return null
}

export function WaitingLink() {
  const { all } = Waiting()
  return <LinkOverlay entries={all()} />
}
