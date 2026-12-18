import { ChevronRight, GanttChart, X } from '@lucide/solid'
import { children, createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs.solid.tsx'
import {
  Contribution,
  ErrorCard,
  Header,
  StatusLine,
  useAllProvidedEntries,
  useProvided,
  ParkedRuns,
  ROOT,
  cn,
  errorMessage,
  formatTime,
  keepLast,
  useAction,
  useConversations,
  useDocOf,
  useExtensionUiState,
  useNow,
  usePageVisible,
  useSurface,
  useUiState,
} from '@/sdk/solid'
import { useOverview } from '../conversations/ui.solid.tsx'
import { MessagesDoc } from '../messages/refs.ts'
import {
  conversationState,
  conversationWait,
  emptyMessages,
  useUnderway,
  waitLabel,
  WaitTimers,
} from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { Brush } from './brush.solid.tsx'
import { LaneTree } from './hierarchy.solid.tsx'
import { Axis, laneState } from './lanes.solid.tsx'
import { clockTicks, ticks, windows, zoomOf } from './layout.web.ts'
import type { WindowName, Zoom } from './layout.web.ts'
import { LanesAction } from './refs.ts'
import type { Lane, LaneLink } from './refs.ts'
import { Stream } from './stream.solid.tsx'
import type { StreamView } from './stream.solid.tsx'
import { SYSTEM_TAB_KEY, SystemTab } from './ui.solid.tsx'

const noLanes: Lane[] = []
const noLinks: LaneLink[] = []
const windowNames = Object.keys(windows) as WindowName[]
const control = 'border-0 p-0 gap-0.5'
const choice = 'rounded-md px-2 focus-visible:ring-1'
const dot = 'inline-block size-1.5 rounded-full'

function useStates() {
  const parked = useProvided(ParkedRuns, () => null)
  const board = useDocOf(() => ROOT, MessagesDoc)
  const log = () => board() ?? emptyMessages
  const overview = useOverview()
  const conversations = useConversations()
  const summaries = createMemo(() => new Map(conversations().map((item) => [item.id, item])))
  const standing = useDocOf(() => ROOT, StandingDoc)
  const primary = () => standing()?.ultimate
  const timers = useProvided(WaitTimers, () => null)
  const underway = useUnderway()
  return (lane: Lane) => {
    const id = lane.conversation
    const own = summaries().get(id)
    const facts = {
      id,
      kind:
        id === primary()
          ? ('primary' as const)
          : own?.ownerTaskId !== undefined
            ? ('subagent' as const)
            : ('other' as const),
      runState: overview()[id]?.runState,
      busy: underway(id) !== undefined,
      parked: parked()?.has(id) ?? false,
    }
    return {
      state: laneState(
        lane,
        conversationState(facts, log(), timers()),
        overview()[id] !== undefined,
      ),
      label: waitLabel(conversationWait(facts, log(), timers())),
    }
  }
}

type LanesResult = { now: string; lanes: Lane[]; links: LaneLink[]; more?: number }

function useLanes(args: () => { windowMs: number } | Zoom, isLive: () => boolean) {
  const read = useAction(LanesAction, args, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (isLive() ? 2000 : undefined),
  })
  return createMemo<{ key: string; data?: LanesResult; error?: unknown }>((previous) => {
    const key = JSON.stringify(args())
    const data = read.data() ?? (previous?.key === key ? previous.data : undefined)
    return { key, data, error: read.error() }
  })
}

function SystemHeading(props: { tabs: { id: string; title: string }[] }) {
  const controls = children(() => (
    <>
      <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
        <GanttChart class="size-4 text-muted-foreground" /> System
      </span>
      <Show when={props.tabs.length}>
        <TabsList aria-label="System view" class={cn('inline-flex', control)}>
          <TabsTab class={choice} value="agents">
            Agents
          </TabsTab>
          <For each={props.tabs} keyed={(item) => item.id}>
            {(item) => (
              <TabsTab class={choice} value={item().id}>
                {item().title}
              </TabsTab>
            )}
          </For>
        </TabsList>
      </Show>
    </>
  ))
  return <Header>{controls()}</Header>
}

export function System() {
  const [tab, setTab] = useUiState<string>(SYSTEM_TAB_KEY, 'agents')
  const provided = useAllProvidedEntries(SystemTab, () => null)
  const tabs = createMemo(() => {
    const all = provided().flatMap(({ value, extension, version }) =>
      value ? [{ ...value, extension, version }] : [],
    )
    const replaced = (item: (typeof all)[number]) =>
      item.extension === 'system' &&
      all.some((other) => other.id === item.id && other.extension !== 'system')
    return all.filter((item) => !replaced(item))
  })
  const open = createMemo(() => tabs().find((item) => item.id === tab()))
  const panelClass = 'flex min-h-0 flex-1 flex-col overflow-hidden'
  return (
    <Tabs
      aria-label="System view"
      bind={[() => open()?.id ?? 'agents', setTab]}
      class="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SystemHeading tabs={tabs()} />
      <TabsPanel class={panelClass} value="agents">
        <Lanes />
      </TabsPanel>
      <For each={tabs()} keyed={(item) => item.id}>
        {(item) => (
          <TabsPanel class={panelClass} value={item().id}>
            <Contribution
              item={item()}
              props={{}}
              fallback={(extension, error) => (
                <ErrorCard error={errorMessage(error)} extension={extension} />
              )}
            />
          </TabsPanel>
        )}
      </For>
      <StatusLine />
    </Tabs>
  )
}

function Lanes() {
  const surface = useSurface()
  const visible = usePageVisible()
  const live = () => surface() === 'system' && visible()
  const [stored, setWindow] = useExtensionUiState<WindowName>('window', '30m')
  const window = (): WindowName => windowNames.find((name) => name === stored()) ?? '30m'
  const stream = useExtensionUiState('streamOpen', true)
  const [view, setView] = useExtensionUiState<StreamView>('view', {
    source: 'all',
    errors: false,
    text: '',
  })
  const [zoom, setZoom] = useExtensionUiState<Zoom | null>('zoom', null)
  const following = () => live() && !zoom()
  const now = useNow(1000, following)
  const range = () => windows[window()].ms
  const since = () => (zoom() ? Date.parse(zoom()!.since) : now() - range())
  const until = () => (zoom() ? Date.parse(zoom()!.until) : now())
  const lanes = useLanes(() => zoom() ?? { windowMs: range() }, following)
  const scale = createMemo(() => {
    const shown = zoom()
    return shown
      ? clockTicks(Date.parse(shown.since), Date.parse(shown.until), formatTime)
      : ticks(window())
  })
  const stateOf = useStates()
  const list = () => lanes()?.data?.lanes ?? noLanes
  const states = createMemo(() => new Map(list().map((lane) => [lane.conversation, stateOf(lane)])))
  const running = () =>
    list().filter((lane) => states().get(lane.conversation)?.state === 'running').length
  const waits = () => [...states().values()].some((entry) => entry.state === 'waits')
  return (
    <main class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <section class="mx-auto max-w-6xl px-3 py-3 md:px-5">
        <div class="rounded-lg border border-border/70 bg-card/40">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
            <span class="section-label">Agents</span>
            <span class="flex items-center gap-1.5" data-running={running()}>
              <span class={cn(dot, 'bg-brand', running() > 0 && 'animate-pulse-dot')} />
              {running()} running
            </span>
            <Show when={waits()}>
              <span class="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <span class={cn(dot, 'bg-amber-400')} /> waits on you
              </span>
            </Show>
            <Show when={lanes()?.data?.more !== undefined}>
              <span class="text-muted-foreground/70">+{lanes()?.data?.more} more</span>
            </Show>
            <Show when={zoom()}>
              {(shown) => (
                <Button
                  aria-label="Clear the zoom"
                  class="ml-auto h-6 gap-1 rounded-md bg-brand/15 px-2 font-mono text-[0.6875rem] font-normal text-brand hover:bg-brand/25"
                  onClick={() => setZoom(null)}
                  size={null}
                  title="Back to the live window"
                  variant={null}
                >
                  zoomed {formatTime(shown().since, true)}–{formatTime(shown().until, true)}
                  <X class="size-3" />
                </Button>
              )}
            </Show>
            <SegmentedControl
              aria-label="Agent timeline window"
              class={cn(control, !zoom() && 'ml-auto')}
              onValueChange={(name) => {
                if (name === null) return
                if (zoom()) setZoom(null)
                setWindow(name)
              }}
              value={zoom() ? null : window()}
            >
              <For each={windowNames}>
                {(name) => (
                  <SegmentedControlItem class={choice} value={name}>
                    {name}
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
          </div>
          <div class="px-3">
            <div class="flex md:gap-3">
              <span class="md:w-56 md:shrink-0" />
              <div class="min-w-0 flex-1">
                <Axis ticks={scale()} />
              </div>
            </div>
            <Show
              when={list().length > 0}
              fallback={
                <p class="py-6 text-center font-mono text-[0.7188rem] text-muted-foreground/70">
                  {lanes()?.error
                    ? `lanes failed: ${errorMessage(lanes()?.error)}`
                    : !lanes()?.data
                      ? 'loading…'
                      : zoom()
                        ? 'quiet · no agent worked in this range'
                        : `quiet · no agent worked in the last ${window()}`}
                </p>
              }
            >
              <Brush onSelect={(from, to) => setZoom(zoomOf(from, to, since(), until()))}>
                <LaneTree
                  lanes={list()}
                  links={lanes()?.data?.links ?? noLinks}
                  now={until()}
                  onFilter={(conversation) => {
                    setView((previous) => ({ ...previous, conversation }))
                    stream[1](true)
                  }}
                  since={since()}
                  states={states()}
                  ticks={scale()}
                />
              </Brush>
            </Show>
          </div>
        </div>
      </section>
      <section class="mx-auto max-w-6xl px-3 pb-6 md:px-5">
        <Collapsible bind={stream}>
          <CollapsibleTrigger class="group/stream flex w-full items-center gap-1.5 py-1.5 section-label hover:text-foreground">
            <ChevronRight class="size-3 transition-transform group-data-open/stream:rotate-90" />{' '}
            All events
          </CollapsibleTrigger>
          <CollapsibleContent class="rounded-lg border border-border/70 bg-card/40">
            <Stream live={following()} range={zoom()} setView={setView} view={view()} />
          </CollapsibleContent>
        </Collapsible>
      </section>
    </main>
  )
}
