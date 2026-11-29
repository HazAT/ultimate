import { Pin, PinOff } from '@lucide/solid'
import {
  action,
  createMemo,
  createOptimistic,
  createRoot,
  createSignal,
  For,
  onSettled,
  Show,
} from 'solid-js'
import type { ComponentProps } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import {
  ROOT,
  api,
  cn,
  keepLast,
  prettyName,
  useAction,
  useExtensions,
  usePageVisible,
  useViewport,
} from '@/sdk/solid'
import { deadline, debounce } from '../../lib/timers.shared.ts'
import { ProjectSwatch, RepoLabel, stemOf } from '../sidebar/ui.solid.tsx'
import { shownPort, target } from './links.web.ts'
import { calmLine, problemLine } from './stats.web.ts'
import { ListAction, PinAction } from './refs.ts'
import type { RunningProject } from './refs.ts'

const VISIBLE_PROJECTS_POLL_MS = 4_000
const SHARED_PIN_POLL_MS = 30_000
const NAVIGATION_EXPIRY_MS = 15_000
const HOVER_DELAY_MS = 150
const STATS_DELAY_MS = 400
const variant = new URLSearchParams(location.search).get('rail') === 'b' ? 'b' : 'a'
const demo = new URLSearchParams(location.search).has('demo')
const waitingClass =
  variant === 'a'
    ? 'shadow-[0_0_0_1.5px_var(--color-warning),0_0_10px_1px_color-mix(in_oklab,var(--color-warning)_55%,transparent)] opacity-100'
    : 'shadow-[0_0_0_1.5px_var(--color-warning)] opacity-100'
const workingClass =
  variant === 'a'
    ? 'animate-glow opacity-100 [--glow:oklch(0.78_0.14_var(--swatch-h)/0.75)]'
    : 'opacity-100 shadow-[0_0_0_1px_oklch(0.85_0.1_var(--swatch-h)/0.9),0_0_6px_oklch(0.78_0.14_var(--swatch-h)/0.5)]'
const titleBarAlignedHeader = 'flex h-9 shrink-0 items-center border-b border-border/70'
const statusLineAlignedFooter =
  'flex h-7 shrink-0 items-center border-t border-border/70 font-mono text-[10px] text-muted-foreground/70 md:pointer-coarse:box-content md:pointer-coarse:pb-3'

const [opening, setOpening] = createRoot(() => createSignal<string>())
let cancelOpening: (() => void) | undefined
export const open = (url: string | undefined) => {
  cancelOpening?.()
  setOpening(url)
  if (url) cancelOpening = deadline(NAVIGATION_EXPIRY_MS, () => setOpening())
}

export function OpeningBar() {
  onSettled(() => {
    const clear = () => open(undefined)
    window.addEventListener('pageshow', clear)
    return () => window.removeEventListener('pageshow', clear)
  })
  return (
    <Show when={opening()}>
      <div
        aria-hidden="true"
        class="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 animate-sweep bg-brand/30 bg-size-[300%_100%] bg-no-repeat bg-[linear-gradient(90deg,transparent_30%,var(--color-brand)_50%,transparent_70%)]"
      />
    </Show>
  )
}

export function useAnotherRail() {
  const extensions = useExtensions()
  return createMemo(() =>
    extensions().some(
      (record) => record.name !== 'projects' && record.extension?.slots?.['shell.rail'],
    ),
  )
}

export function Rail() {
  const viewport = useViewport()
  const anotherRail = useAnotherRail()
  return (
    <Show when={!anotherRail() && viewport() !== 'phone'}>
      <ProjectsRail />
    </Show>
  )
}

function ProjectsRail() {
  const visible = usePageVisible()
  const showCount = createMemo<number>((previous) => (previous ?? 0) + Number(visible()))
  const whileVisible = (ms: number) => () => (visible() ? ms : undefined)
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    on: showCount,
    onError: keepLast,
    every: whileVisible(VISIBLE_PROJECTS_POLL_MS),
  })
  const shared = useAction(
    PinAction,
    {},
    {
      conversation: ROOT,
      on: showCount,
      onError: keepLast,
      every: whileVisible(SHARED_PIN_POLL_MS),
    },
  )
  const answer = createMemo(() => shared.data())
  const [acknowledged, setAcknowledged] = createSignal(() => answer()?.pinned ?? false)
  const [pinned, setPinned] = createOptimistic(acknowledged)
  const pin = action(function* (next: boolean) {
    setPinned(next)
    const saved: { pinned: boolean } | undefined = yield api
      .action(PinAction, { pinned: next })
      .catch(keepLast)
    if (!saved) return
    setAcknowledged(saved.pinned)
    yield shared.refetch()
  })
  let saving: Promise<void> | undefined
  const press = (next: boolean) => {
    saving ??= pin(next).finally(() => (saving = undefined))
  }

  const [hover, setHover] = createSignal(false)
  const enter = debounce(HOVER_DELAY_MS, () => setHover(true))
  const [stats, setStats] = createSignal<string>()
  let resting: string | undefined
  let warm = false
  const unfold = debounce(STATS_DELAY_MS, () => {
    warm = true
    setStats(resting)
  })
  onSettled(() => unfold.cancel)
  const restOnSwatch = (url: string) => {
    resting = url
    if (warm) setStats(url)
    else unfold()
  }
  const leaveSwatch = (url: string) => {
    if (resting === url) unfold.cancel()
  }
  const leaveRow = (url: string) => {
    if (stats() === url) setStats()
  }
  const leave = () => {
    enter.cancel()
    warm = false
    setHover(false)
  }
  onSettled(() => enter.cancel)

  const projects = () => {
    const listed = list.data() ?? []
    if (!demo) return listed
    const states = [
      { busy: 2, questions: 0 },
      {},
      { busy: 1, questions: 2 },
      { busy: 1, questions: 0 },
      { busy: 0, questions: 0 },
    ]
    return listed.map((project, index) => ({
      ...project,
      ...(project.offline ? {} : states[index % states.length]),
    }))
  }
  const loading = () => !list.data() && !list.error()
  const wide = () => hover() || pinned()
  const family = createMemo(() => projects().map((project) => project.name))
  const machines = createMemo(() => [...Map.groupBy(projects(), (project) => project.machine)])
  const repeated = createMemo(
    () =>
      new Set(
        [...Map.groupBy(projects(), (project) => project.name)]
          .filter(([, same]) => same.length > 1)
          .map(([name]) => name),
      ),
  )
  const questions = createMemo(() =>
    projects().reduce((sum, project) => sum + (project.questions ?? 0), 0),
  )
  const working = createMemo(() => projects().filter((project) => (project.busy ?? 0) > 0).length)

  return (
    <Show when={loading() || projects().length >= 2}>
      <div
        class={cn('relative shrink-0', pinned() ? 'w-68' : 'w-14')}
        onMouseEnter={enter}
        onMouseLeave={leave}
        onFocusIn={() => setHover(true)}
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHover(false)
        }}
      >
        <nav
          aria-label="Projects"
          class={cn(
            'absolute inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,box-shadow] duration-150 ease-out',
            wide() ? 'w-68' : 'w-14',
            hover() && !pinned() && 'shadow-2xl shadow-black/40',
          )}
          data-wide={wide() ? '' : undefined}
        >
          <div class={titleBarAlignedHeader}>
            <span class="flex w-14 shrink-0 justify-center font-mono text-[9px] tracking-[0.2em] text-brand">
              U
            </span>
            <Show when={wide()}>
              <span class="section-label">Projects</span>
              <span class="ml-1.5 font-mono text-[11px] text-muted-foreground/60 tabular-nums">
                {projects().length || ''}
              </span>
              <Toggle
                aria-label={pinned() ? 'Unpin the projects rail' : 'Pin the projects rail open'}
                pressed={pinned()}
                class="mr-2 ml-auto text-muted-foreground/70 hover:bg-sidebar-accent hover:text-foreground data-pressed:bg-transparent data-pressed:text-foreground data-pressed:hover:bg-sidebar-accent"
                onPressedChange={press}
                size="icon-xs"
                title={pinned() ? 'Unpin: open on hover' : 'Pin: keep open beside the app'}
                variant={null}
              >
                <Show when={pinned()} fallback={<Pin class="size-3.5" />}>
                  <PinOff class="size-3.5" />
                </Show>
              </Toggle>
            </Show>
          </div>
          <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-2 pb-2 [scrollbar-width:none]">
            <Show when={loading()}>
              <RailSkeleton wide={wide()} />
            </Show>
            <div class="flex animate-fade-in flex-col">
              <For each={machines()} keyed={([machine]) => machine ?? ''}>
                {(group) => (
                  <div>
                    <Show when={group()[0]}>
                      {(machine) => (
                        <MachineLabel
                          machine={machine()}
                          offline={group()[1].every((project) => project.offline)}
                          wide={wide()}
                        />
                      )}
                    </Show>
                    <For each={group()[1]} keyed={(project) => project.url}>
                      {(project, index) => (
                        <Row
                          family={family()}
                          first={
                            stemOf(group()[1][index() - 1]?.name ?? '') !== stemOf(project().name)
                          }
                          last={
                            stemOf(group()[1][index() + 1]?.name ?? '') !== stemOf(project().name)
                          }
                          gap={index() > 0}
                          project={project()}
                          shownMachine={repeated().has(project().name)}
                          stats={wide() && stats() === project().url}
                          restOnSwatch={restOnSwatch}
                          leaveSwatch={leaveSwatch}
                          leaveRow={leaveRow}
                          wide={wide()}
                        />
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
          <div class={statusLineAlignedFooter}>
            <span class="flex w-14 shrink-0 justify-center">
              <Show when={questions() > 0}>
                <span class="size-1.5 rounded-full bg-amber-400" />
              </Show>
            </span>
            <Show when={wide() && !loading()}>
              <span class="truncate">
                <span class={cn(questions() > 0 && 'text-amber-700 dark:text-amber-300')}>
                  {questions()} for you
                </span>
                {` · ${working()} working`}
              </span>
            </Show>
          </div>
        </nav>
      </div>
    </Show>
  )
}

function RailSkeleton(props: { wide: boolean }) {
  return (
    <div aria-hidden="true" class="pointer-events-none">
      <For each={['w-24', 'w-32', 'w-20', 'w-28']}>
        {(width) => (
          <span class="mx-1.5 flex h-10 items-center">
            <span class="flex h-full w-11 shrink-0 justify-center py-px">
              <Skeleton class="h-full w-3 rounded-sm bg-sidebar-accent/60" />
            </span>
            <Show when={props.wide}>
              <span class="flex min-w-0 flex-1 flex-col gap-1.5 pl-1.5">
                <Skeleton class={cn('h-2.5 rounded-sm bg-sidebar-accent/60', width)} />
                <Skeleton class="h-2 w-16 rounded-sm bg-sidebar-accent/40" />
              </span>
            </Show>
          </span>
        )}
      </For>
    </div>
  )
}

const machineInitials = (name: string) => {
  const words = name.split(/[\s_.-]+/).filter((word) => /[a-z]/i.test(word))
  const last = words.at(-1) ?? name
  return (name.length <= 4 ? name : last.length <= 4 ? last : name.slice(0, 3)).toUpperCase()
}

function MachineLabel(props: { machine: string; offline: boolean; wide: boolean }) {
  return (
    <div
      class={cn(
        'mx-1.5 mt-2 flex h-7 items-end pb-1.5 font-mono text-[9px] leading-none tracking-wider text-muted-foreground/60 uppercase',
        props.offline && 'text-muted-foreground/40',
      )}
      title={props.offline ? `${props.machine} · offline` : props.machine}
    >
      <span class="flex w-11 shrink-0 items-center justify-center">
        <Show when={!props.wide}>{machineInitials(props.machine)}</Show>
      </span>
      <Show when={props.wide}>
        <span class="flex min-w-0 flex-1 items-center gap-1.5 pr-2.5 pl-1.5 text-[10px]">
          <span
            class={cn(
              'size-1.5 shrink-0 rounded-full',
              props.offline ? 'bg-muted-foreground/30' : 'bg-success',
            )}
          />
          <span class="truncate">{props.machine}</span>
          <Show when={props.offline}>
            <span class="ml-auto tracking-normal normal-case">offline</span>
          </Show>
        </span>
      </Show>
    </div>
  )
}

function Row(props: {
  project: RunningProject
  shownMachine: boolean
  stats: boolean
  restOnSwatch: (url: string) => void
  leaveSwatch: (url: string) => void
  leaveRow: (url: string) => void
  wide: boolean
  first: boolean
  last: boolean
  gap: boolean
  family: readonly string[]
}) {
  const here = () => props.project.current
  const pending = () => opening() === props.project.url
  const busy = () => (props.project.busy ?? 0) > 0
  const questions = () => props.project.questions ?? 0
  const signal = () => (questions() > 0 ? 'waiting' : busy() ? 'working' : undefined)
  const href = () => target(props.project, location)
  const unreachable = () => !here() && !href()
  const title = createMemo(() =>
    [
      prettyName(props.project.name),
      props.shownMachine && props.project.machine,
      props.project.repo?.name,
      shownPort(props.project, location),
      props.project.offline && 'offline',
      unreachable() && 'not on the tailnet',
      questions() && `${questions()} for you`,
      busy() && 'working',
      here() && 'this tab',
      pending() && 'opening',
    ]
      .filter(Boolean)
      .join(' · '),
  )
  const calm = () => calmLine(props.project)
  const problem = () => problemLine(props.project)
  const tooltip = () => [title(), calm(), problem()].filter(Boolean).join('\n')
  const opensHere = (event: MouseEvent) =>
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  const control = (render?: ComponentProps<typeof Button>['render']) => (
    <Button
      aria-current={here() ? 'page' : undefined}
      aria-label={title()}
      class={cn(
        'group relative mx-1.5 flex h-10 items-center justify-start gap-0 rounded-lg text-left font-normal whitespace-normal outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
        'disabled:pointer-events-auto',
        unreachable()
          ? 'disabled:opacity-45 data-disabled:opacity-45'
          : 'disabled:opacity-100 data-disabled:opacity-100',
        props.wide && (here() ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/50'),
      )}
      data-project={props.project.name}
      disabled={!href()}
      onClick={(event) => {
        if (href() && opensHere(event)) open(props.project.url)
      }}
      render={render}
      size={null}
      variant={null}
    >
      <span
        class={cn(
          'absolute -left-1.5 w-[3px] rounded-r-full transition-all duration-150',
          here() || pending() ? 'h-6 bg-brand' : 'h-0 bg-muted-foreground/60 group-hover:h-3',
          pending() && 'animate-pulse-dot',
        )}
      />
      <span
        class={cn(
          'flex h-full w-11 shrink-0 justify-center',
          !props.first && 'pt-px',
          !props.last && 'pb-px',
        )}
      >
        <span
          class="group/swatch relative flex h-full w-5 justify-center"
          onPointerEnter={() => {
            if (!props.project.offline) props.restOnSwatch(props.project.url)
          }}
          onPointerLeave={() => props.leaveSwatch(props.project.url)}
        >
          <ProjectSwatch
            class={cn(
              'h-full transition-[width,opacity,box-shadow] duration-150',
              here() || pending()
                ? 'w-5'
                : 'w-3 opacity-70 group-hover:w-4 group-hover:opacity-100 group-hover/swatch:w-5!',
              !props.project.offline &&
                'group-hover/swatch:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.28)]',
              here() && 'outline-1 outline-offset-2 outline-foreground/45',
              props.first ? 'rounded-t-md' : 'rounded-t-[1px]',
              props.last ? 'rounded-b-md' : 'rounded-b-[1px]',
              pending() && 'animate-pulse-dot',
              signal() === 'waiting' && waitingClass,
              signal() === 'working' && workingClass,
              props.project.offline &&
                'border border-dashed border-muted-foreground/50 bg-transparent! opacity-60',
            )}
            family={props.family}
            folder={props.project.name}
          />
        </span>
      </span>
      <Show when={props.wide}>
        <span class="flex min-w-0 flex-1 items-center gap-2 pr-2.5 pl-1.5">
          <span class="flex min-w-0 flex-1 flex-col">
            <span
              class={cn(
                'truncate text-[13px] leading-5',
                here() ? 'font-semibold text-foreground' : 'text-foreground/85',
              )}
            >
              {prettyName(props.project.name)}
              <Show when={props.shownMachine && props.project.machine}>
                {(machine) => (
                  <span class="ml-1.5 font-mono text-[10px] text-muted-foreground/60">
                    {machine()}
                  </span>
                )}
              </Show>
            </span>
            <span class="flex min-w-0 items-center gap-1.5 font-mono text-[10px] leading-4 text-muted-foreground/80">
              <Show when={!pending()} fallback={<span class="text-brand">opening…</span>}>
                <Show when={props.project.repo}>
                  {(repo) => <RepoLabel class="min-w-0" repo={repo()} />}
                </Show>
                <span class="shrink-0 text-muted-foreground/50">
                  {shownPort(props.project, location)}
                </span>
              </Show>
            </span>
          </span>
          <Show when={questions() > 0}>
            <span class="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-amber-400/15 px-1.5 font-mono text-[10px] font-semibold text-amber-700 tabular-nums ring-1 ring-amber-500/30 ring-inset dark:text-amber-300">
              {questions()}
            </span>
          </Show>
        </span>
      </Show>
      <Show when={props.wide && !props.project.offline}>
        <span
          aria-hidden="true"
          class={cn(
            'pointer-events-none absolute inset-y-0 right-0 left-11 transition-[clip-path,opacity] duration-200 ease-out',
            props.stats
              ? 'opacity-100 [clip-path:inset(0_0_0_0_round_6px)]'
              : 'opacity-0 [clip-path:inset(0_100%_0_0_round_6px)]',
          )}
          data-stats={props.stats ? '' : undefined}
        >
          <ProjectSwatch
            class="absolute inset-0 rounded-md bg-[oklch(0.4_var(--swatch-c)_var(--swatch-h))]!"
            family={props.family}
            folder={props.project.name}
          />
          <span class="relative flex h-full min-w-0 flex-col justify-center px-2.5 text-white">
            <span class="truncate text-[12px] leading-4 font-medium tabular-nums">
              {calm() ?? 'no status'}
            </span>
            <Show when={problem()}>
              <span class="truncate font-mono text-[10px] leading-4 text-amber-200 tabular-nums">
                {problem()}
              </span>
            </Show>
          </span>
        </span>
      </Show>
    </Button>
  )
  return (
    <div
      class={cn(props.first && props.gap && 'mt-2')}
      onPointerLeave={() => props.leaveRow(props.project.url)}
      title={tooltip()}
    >
      <Show when={href()} fallback={control()}>
        {(link) =>
          control((anchor) => (
            <a {...anchor} href={link()}>
              {anchor.children}
            </a>
          ))
        }
      </Show>
    </div>
  )
}
