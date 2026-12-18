import { ArrowLeft, Check, ChevronRight, GitBranch, Inbox, LoaderCircle } from '@lucide/solid'
import { For, Show, createMemo, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  events,
  formatAgo,
  formatTime,
  showSurface,
  switchConversation,
  useEvent,
  useNow,
  useUiState,
  writingAs,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import type { Message } from '../messages/refs.ts'
import { StandingAction } from '../subagents/refs.ts'
import {
  FILTER,
  SELECTED,
  SURFACE,
  UNLOADED,
  amber,
  asFilter,
  cardMention,
  filterFor,
  keyOf,
  lead,
  messageIdOf,
  readerText,
  titleOf,
} from './items.web.ts'
import type { Answered, Entry, Filter, Selection } from './items.web.ts'

const emptyWords: Record<Filter, string> = {
  all: 'Nothing waits on you',
  question: 'No open questions',
  todo: 'No open to-dos',
}

async function backToUltimate(source: string) {
  const id = await api.action(StandingAction, { name: 'ultimate' })
  writingAs(source, () => {
    switchConversation(id)
    showSurface('agent')
  })
}

export function Zero(props: { filter: Filter; today: readonly Answered[] }) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-inbox-zero>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <Check class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
          {emptyWords[props.filter]}
        </h2>
        <p class="mt-1 text-[0.875rem] text-muted-foreground">Every branch has what it needs.</p>
        <Button class="mt-6" onClick={(_, { source }) => backToUltimate(source)}>
          Back to @ultimate
        </Button>
        <Show when={props.today.length > 0}>
          <div class="mt-10 w-full text-left">
            <div class="section-label px-1 pb-2">Answered today · {props.today.length}</div>
            <For each={props.today} keyed={(row) => row.id}>
              {(row) => (
                <div class="flex min-w-0 items-center gap-2 px-1 py-1.5">
                  <Check class="size-3 shrink-0 text-muted-foreground/70" />
                  <span class="max-w-44 shrink-0">
                    <Show
                      when={row().conversation}
                      fallback={<span class="font-mono text-[0.6563rem]">{row().from}</span>}
                    >
                      {(id) => (
                        <ConversationRef
                          class="font-mono text-[0.6563rem] text-muted-foreground/70"
                          id={id()}
                        />
                      )}
                    </Show>
                  </span>
                  <span class="min-w-0 flex-1 truncate text-[0.8125rem] text-muted-foreground">
                    {row().title}
                  </span>
                  <span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground/70">
                    {formatTime(row().at)}
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}

export function Badge(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class={cn('font-mono text-[0.6875rem]', amber)}>{props.count}</span>
    </Show>
  )
}

export function showOnAppIcon(count: number) {
  if (!('setAppBadge' in navigator)) return
  const shown = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()
  shown.catch((error: unknown) => console.warn('App badge', error))
}

export function SidebarRow(props: { count: number; oldest?: number; active: boolean }) {
  const now = useNow(60_000, () => props.count > 0)
  return (
    <Button
      aria-current={props.active ? 'true' : undefined}
      aria-label="Show the inbox"
      class={cn(
        'mx-2 flex w-[calc(100%-1rem)] items-center gap-1.5 py-1.5 pr-2 pl-9 text-left font-normal focus-visible:ring-1 hover:bg-sidebar-accent/50',
        props.active && 'bg-sidebar-accent',
      )}
      data-inbox-sidebar
      onClick={() => showSurface(SURFACE)}
      size={null}
      variant={null}
    >
      <Inbox class={cn('size-3 shrink-0', props.count > 0 ? amber : 'text-muted-foreground')} />
      <span
        class={cn(
          'min-w-0 flex-1 truncate font-mono text-[0.6563rem]',
          props.count > 0 ? amber : 'text-foreground/70',
        )}
      >
        Inbox{props.count > 0 ? ` · ${props.count}` : ''}
      </span>
      <Show when={props.oldest !== undefined}>
        <span class="shrink-0 font-mono text-[0.625rem] text-muted-foreground">
          oldest {formatAgo(props.oldest!, now())}
        </span>
      </Show>
      <ChevronRight class="size-3 shrink-0 text-muted-foreground/60" />
    </Button>
  )
}

function PhoneBackBar(props: { onBack: () => void }) {
  return (
    <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2">
      <Button
        aria-label="Back to the inbox"
        onClick={() => props.onBack()}
        size="icon"
        variant="ghost"
      >
        <ArrowLeft class="size-4" />
      </Button>
      <span class="section-label">Inbox</span>
    </div>
  )
}

export function LoadingPane(props: { itemKey?: string; phone?: boolean; onBack?: () => void }) {
  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-inbox-loading={props.itemKey ?? ''}>
      <Show when={props.phone && props.onBack}>
        {(onBack) => <PhoneBackBar onBack={onBack()} />}
      </Show>
      <output class="flex min-h-0 flex-1 overflow-y-auto">
        <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
          <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
            <LoaderCircle
              aria-hidden="true"
              class="size-5 text-muted-foreground motion-safe:animate-spin"
            />
          </span>
          <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
            {props.itemKey ? 'Loading inbox item…' : 'Loading inbox…'}
          </h2>
          <p class="mt-1 text-[0.875rem] text-muted-foreground">
            Waiting for inbox items to finish loading.
          </p>
        </div>
      </output>
    </div>
  )
}

export function MissingPane(props: {
  itemKey: string
  all: readonly Entry[]
  messages: readonly Message[]
  hasWaiting: boolean
  phone?: boolean
  onBack?: () => void
  onDismiss: () => void
  onShowFilter: (filter: Filter) => void
}) {
  const settledCard = createMemo(() => {
    const id = messageIdOf(props.itemKey)
    if (id === undefined) return undefined
    const mention = cardMention(props.messages, id)
    return mention && mention.state && mention.state !== 'waiting' ? mention : undefined
  })
  const hiddenEntry = createMemo(() => props.all.find((entry) => entry.key === props.itemKey))
  const targetFilter = (): Filter => (hiddenEntry()?.own?.owner === 'ultimate' ? 'todo' : 'all')
  const targetLabel = () => (targetFilter() === 'todo' ? 'To-dos' : 'For you')
  const openSettledCard = () => {
    const card = settledCard()
    if (!card) return
    if (card.message.call)
      events.emit('messages:open', { conversation: card.from, call: card.message.call })
    showSurface('agent')
    switchConversation(card.from)
  }

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-inbox-missing={props.itemKey}>
      <Show when={props.phone && props.onBack}>
        {(onBack) => <PhoneBackBar onBack={onBack()} />}
      </Show>
      <div class="flex min-h-0 flex-1 overflow-y-auto">
        <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
          <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
            <Show when={settledCard()} fallback={<Inbox class="size-5 text-muted-foreground" />}>
              <Check class="size-5 text-muted-foreground" />
            </Show>
          </span>
          <Show
            when={settledCard()}
            fallback={
              <Show
                when={hiddenEntry()}
                fallback={
                  <>
                    <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
                      This item isn’t in your Inbox
                    </h2>
                    <p class="mt-1 text-[0.875rem] text-muted-foreground">
                      It may have been answered, dismissed, or removed.
                    </p>
                    <p class="mt-2 font-mono text-[0.75rem] text-muted-foreground/80">
                      {props.itemKey}
                    </p>
                    <Show
                      when={props.hasWaiting}
                      fallback={
                        <Button class="mt-6" onClick={(_, { source }) => backToUltimate(source)}>
                          Back to @ultimate
                        </Button>
                      }
                    >
                      <Button class="mt-6" onClick={() => props.onDismiss()}>
                        View waiting items
                      </Button>
                    </Show>
                  </>
                }
              >
                {(entry) => (
                  <>
                    <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
                      This item is under {targetLabel()}
                    </h2>
                    <p class="mt-1 text-[0.875rem] text-muted-foreground">
                      {readerText(titleOf(entry()))}
                    </p>
                    <Button class="mt-6" onClick={() => props.onShowFilter(targetFilter())}>
                      Show in {targetLabel()}
                    </Button>
                  </>
                )}
              </Show>
            }
          >
            {(card) => (
              <>
                <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
                  Card #{card().message.id} was already {card().state}
                </h2>
                <p class="mt-1 text-[0.875rem] text-muted-foreground">
                  {readerText(lead(card().message.text).title)}
                </p>
                <div class="mt-6 flex flex-wrap items-center justify-center gap-2">
                  <Button onClick={openSettledCard}>
                    <GitBranch class="size-3.5" /> Open in branch #{card().from}
                  </Button>
                  <Show when={props.hasWaiting}>
                    <Button onClick={() => props.onDismiss()} variant="outline">
                      View waiting items
                    </Button>
                  </Show>
                </div>
              </>
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}

export function LinkOverlay(props: { entries: readonly Entry[] }) {
  const [storedFilter, setFilter] = useUiState<Filter>(FILTER, 'all')
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  const open = (key: string | undefined, explicitFilter?: Filter) => {
    if (key !== undefined) {
      const entry = props.entries.find((candidate) => candidate.key === key)
      const at = entry?.at ?? UNLOADED
      setFilter(explicitFilter ?? filterFor(key, asFilter(storedFilter()), entry))
      setSelected({ key, at, open: true })
    } else if (explicitFilter !== undefined) {
      setFilter(explicitFilter)
    }
    showSurface(SURFACE)
  }

  useEvent('inbox:open', (value) => {
    const { key, message, filter } = value as { key?: string; message?: number; filter?: string }
    open(keyOf(key ?? message), filter ? asFilter(filter) : undefined)
  })
  onSettled(() => {
    const url = new URL(location.href)
    if (!url.searchParams.has('inbox')) return
    const key = keyOf(url.searchParams.get('inbox'))
    url.searchParams.delete('inbox')
    history.replaceState(history.state, '', url)
    writingAs('app', () => open(key))
  })
  return null
}
