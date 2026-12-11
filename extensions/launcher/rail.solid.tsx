import { ChevronRight, Ellipsis, Plus, RotateCw, Square } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import {
  ROOT,
  api,
  cn,
  errorMessage,
  keepLast,
  prettyName,
  useAction,
  useDialog,
  usePageVisible,
  useRestart,
} from '@/sdk/solid'
import { ProjectSwatch } from '../sidebar/ui.solid.tsx'
import type { PickerItem } from '../projects/ui.solid.tsx'
import { ListAction } from '../projects/refs.ts'
import type { RunningProject } from '../projects/refs.ts'
import { goTo, launchDialog, launchedHref, unreachable } from './modal.solid.tsx'
import { RestartAction, StopAction, StoppedAction, WakeAction } from './refs.ts'
import type { StoppedProject } from './refs.ts'

const STOPPED_POLL_MS = 15_000
const rowLine = 'mx-1.5 flex h-8 items-center rounded-lg'
const quietText = 'font-mono text-[0.625rem] leading-4'

function useStopped(active: () => boolean) {
  const visible = usePageVisible()
  return useAction(StoppedAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (visible() && active() ? STOPPED_POLL_MS : undefined),
  })
}

function useWake() {
  const [waking, setWaking] = createSignal<string>()
  const [errors, setErrors] = createSignal<Record<string, string>>({})
  const fail = (root: string, message?: string) =>
    setErrors((all) => ({ ...all, [root]: message ?? '' }))
  const wake = async (project: StoppedProject) => {
    if (waking()) return
    setWaking(project.root)
    fail(project.root)
    try {
      const result = await api.action(WakeAction, { root: project.root }, { conversationId: ROOT })
      const href = launchedHref(result, location)
      if (href) goTo(result, href)
      else fail(project.root, unreachable(result))
    } catch (error) {
      fail(project.root, errorMessage(error))
    } finally {
      setWaking()
    }
  }
  return { waking, error: (root: string) => errors()[root] || undefined, wake }
}

export function RailEnd(props: { wide: boolean }) {
  const [, openLaunch] = useDialog(launchDialog)
  return (
    <div class="mt-2 flex flex-col">
      <Button
        aria-label="New project"
        class={cn(
          rowLine,
          'group/new justify-start gap-0 font-normal text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
          props.wide && 'hover:bg-sidebar-accent/50',
        )}
        data-launcher-new
        onClick={() => openLaunch(true)}
        size={null}
        title="New project"
        variant={null}
      >
        <span class="flex h-full w-11 shrink-0 items-center justify-center">
          <span class="flex h-6 w-5 items-center justify-center rounded-md border border-dashed border-muted-foreground/35 transition-colors group-hover/new:border-muted-foreground/70">
            <Plus aria-hidden="true" class="size-3" />
          </span>
        </span>
        <Show when={props.wide}>
          <span class="truncate pl-1.5 text-[0.7813rem]">New project</span>
        </Show>
      </Button>
      <Show when={props.wide}>
        <StoppedDrawer />
      </Show>
    </div>
  )
}

function StoppedDrawer() {
  const [open, setOpen] = createSignal(false)
  const stopped = useStopped(() => true)
  const { waking, error, wake } = useWake()
  const projects = () => stopped.data() ?? []
  const family = createMemo(() => projects().map((project) => project.name))
  return (
    <Show when={projects().length > 0}>
      <Collapsible bind={[open, setOpen]} class="mt-1">
        <CollapsibleTrigger
          class={cn(
            rowLine,
            'group/stopped h-7 w-[calc(100%-0.75rem)] text-left text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
          )}
          data-launcher-stopped
        >
          <span class="flex w-11 shrink-0 justify-center">
            <ChevronRight
              aria-hidden="true"
              class="size-3 transition-transform group-data-open/stopped:rotate-90"
            />
          </span>
          <span class="pl-1.5 font-mono text-[0.6563rem]">Stopped ({projects().length})</span>
        </CollapsibleTrigger>
        <CollapsibleContent class="flex flex-col">
          <For each={projects()} keyed={(project) => project.root}>
            {(project) => (
              <StoppedRow
                error={error(project().root)}
                family={family()}
                onWake={() => wake(project())}
                project={project()}
                waking={waking() === project().root}
                locked={!!waking() && waking() !== project().root}
              />
            )}
          </For>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

const short = (path: string) => path.replace(/^\/(?:home|Users)\/[^/]+/, '~')

function StoppedRow(props: {
  project: StoppedProject
  family: readonly string[]
  waking: boolean
  locked: boolean
  error?: string
  onWake: () => Promise<void>
}) {
  return (
    <div title={`${prettyName(props.project.name)} · ${short(props.project.root)}`}>
      <Button
        aria-label={`Start ${prettyName(props.project.name)}`}
        class={cn(
          rowLine,
          'group/wake h-9 w-[calc(100%-0.75rem)] justify-start gap-0 text-left font-normal whitespace-normal outline-none hover:bg-sidebar-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-100',
        )}
        data-agent-confirm={`Starts the stopped project ${props.project.name}.`}
        data-launcher-wake={props.project.name}
        disabled={props.waking || props.locked}
        onClick={() => props.onWake()}
        size={null}
        variant={null}
      >
        <span class="flex h-full w-11 shrink-0 justify-center py-1">
          <ProjectSwatch
            class={cn(
              'h-full w-3 rounded-md border border-dashed border-muted-foreground/50 bg-transparent! opacity-60 transition-[width,opacity] group-hover/wake:w-4 group-hover/wake:opacity-100',
              props.waking && 'animate-pulse-dot opacity-100',
            )}
            family={props.family}
            folder={props.project.name}
          />
        </span>
        <span class="flex min-w-0 flex-1 flex-col pr-2.5 pl-1.5">
          <span class="truncate text-[0.7813rem] leading-4 text-foreground/70 group-hover/wake:text-foreground">
            {prettyName(props.project.name)}
          </span>
          <span class={cn(quietText, 'truncate text-muted-foreground/60')}>
            <Show when={props.waking} fallback={short(props.project.root)}>
              <span class="text-brand">starting…</span>
            </Show>
          </span>
        </span>
      </Button>
      <Show when={props.error}>
        {(message) => (
          <p class={cn(quietText, 'mr-2.5 mb-1 ml-14 break-words text-error')} role="alert">
            {message()}
          </p>
        )}
      </Show>
    </div>
  )
}

type Pending = 'stop' | 'restart' | 'confirm-stop'

export function RowMenu(props: { project: RunningProject }) {
  const local = () => !props.project.machine && !props.project.offline
  return (
    <Show when={local()}>
      <LocalRowMenu project={props.project} />
    </Show>
  )
}

function LocalRowMenu(props: { project: RunningProject }) {
  const restart = useRestart()
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  const stopped = useAction(StoppedAction, null, { conversation: ROOT, onError: keepLast })
  const [busy, setBusy] = createSignal<Pending>()
  const [error, setError] = createSignal<string>()
  const [done, setDone] = createSignal<string>()
  const here = () => props.project.current
  const name = () => prettyName(props.project.name)
  const running = () => busy() === 'stop' || busy() === 'restart' || (here() && restart.busy())
  const status = () =>
    busy() === 'stop'
      ? 'stopping…'
      : busy() === 'restart' || (here() && restart.busy())
        ? 'restarting…'
        : done()
  const failure = () => error() ?? (here() ? restart.error() : undefined)

  async function run(kind: 'stop' | 'restart') {
    setBusy(kind)
    setError(undefined)
    setDone(undefined)
    try {
      if (kind === 'stop') {
        const result = await api.action(
          StopAction,
          { url: props.project.url, ...(here() && { self: true }) },
          { conversationId: ROOT },
        )
        setDone(result.stopped ? 'stopping…' : undefined)
        void list.refetch()
        void stopped.refetch()
      } else {
        await api.action(RestartAction, { url: props.project.url }, { conversationId: ROOT })
        setDone('restarted')
      }
    } catch (refused) {
      setError(errorMessage(refused))
    } finally {
      setBusy(undefined)
    }
  }

  const act = (value: string) => {
    if (value === 'restart') {
      if (here()) {
        setError(undefined)
        restart.run()
      } else void run('restart')
    }
    if (value === 'stop') {
      if (here()) setBusy('confirm-stop')
      else void run('stop')
    }
  }

  return (
    <>
      <DropdownMenu modal={false} onAction={act}>
        <DropdownMenuTrigger
          aria-label={`Actions for ${name()}`}
          class={cn(
            'invisible absolute top-2.5 right-3 flex size-5 items-center justify-center rounded-md bg-sidebar-accent text-muted-foreground shadow-[-8px_0_8px_-2px_var(--color-sidebar-accent)] outline-none group-hover/row:visible in-[nav:has(:focus-visible)]:visible pointer-coarse:visible hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-open:visible data-open:text-foreground',
            running() && 'visible',
          )}
          data-launcher-row-menu={props.project.name}
          disabled={running()}
        >
          <Ellipsis aria-hidden="true" class="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="w-44">
          <DropdownMenuItem class="text-[0.7813rem]" value="restart">
            <RotateCw />
            {here() ? 'Restart this Ultimate' : 'Restart'}
          </DropdownMenuItem>
          <DropdownMenuItem
            class="text-[0.7813rem]"
            confirm={`Stops the Ultimate instance for ${props.project.name}.`}
            value="stop"
            variant="destructive"
          >
            <Square />
            {here() ? 'Stop this Ultimate…' : 'Stop'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Show when={busy() === 'confirm-stop'}>
        <div
          class="mx-1.5 mt-1 mb-1.5 space-y-1.5 rounded-md border border-border/70 bg-background/60 px-2.5 py-2"
          data-launcher-confirm-stop
        >
          <p class="text-[0.7188rem] leading-snug text-foreground/85">
            Stop {name()}? This tab loses its connection until it starts again.
          </p>
          <div class="flex justify-end gap-1">
            <Button
              class="h-6 px-2 text-[0.7188rem]"
              onClick={() => setBusy(undefined)}
              size={null}
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              class="h-6 px-2 text-[0.7188rem]"
              data-agent-confirm={`Stops the Ultimate instance for ${props.project.name}, this one.`}
              onClick={() => run('stop')}
              size={null}
              variant="destructive"
            >
              Stop this Ultimate
            </Button>
          </div>
        </div>
      </Show>
      <Show when={status() || failure()}>
        <p
          class={cn(
            quietText,
            'mr-2.5 mb-1 ml-14 break-words',
            failure() ? 'text-error' : 'text-brand',
          )}
          role={failure() ? 'alert' : 'status'}
        >
          {failure() ?? status()}
        </p>
      </Show>
    </>
  )
}

export function pickerItems(): () => readonly PickerItem[] {
  const [, openLaunch] = useDialog(launchDialog)
  const stopped = useStopped(() => true)
  const { waking, error, wake } = useWake()
  return () => [
    ...(stopped.data() ?? []).map((project): PickerItem => ({
      value: `launcher:wake:${project.root}`,
      group: 'Stopped',
      label: prettyName(project.name),
      keywords: [project.name, project.root],
      detail: short(project.root),
      status: waking() === project.root ? 'starting…' : undefined,
      error: error(project.root),
      mark: 'stopped',
      disabled: !!waking() && waking() !== project.root,
      run: () => wake(project),
    })),
    {
      value: 'launcher:new',
      label: 'New project…',
      mark: 'new',
      always: true,
      closes: true,
      run: () => openLaunch(true),
    },
  ]
}
