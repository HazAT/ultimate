import { ArrowLeftRight, Check, Plus } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  ROOT,
  cn,
  isMac,
  keepLast,
  prettyName,
  touchKeyboard,
  useAction,
  useAllProvided,
  useDialog,
  usePageVisible,
  useViewport,
} from '@/sdk/solid'
import { ProjectSwatch } from '../sidebar/ui.solid.tsx'
import { shownPort, target } from './links.web.ts'
import { open, useAnotherRail, useKeepOpen } from './rail.solid.tsx'
import { ListAction } from './refs.ts'
import { calmLine, problemLine } from './stats.web.ts'
import type { RunningProject } from './refs.ts'
import { PickerItems } from './ui.solid.tsx'
import type { PickerItem } from './ui.solid.tsx'

export const pickerDialog = 'projects.picker'
const PHONE_POLL_MS = 30_000

export function Picker() {
  const [shown, setShown] = useDialog(pickerDialog)
  return (
    <Dialog onOpenChange={setShown} open={shown()}>
      <DialogContent
        class="top-[16%] translate-y-0 grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-lg"
        initialFocus={touchKeyboard() ? 'content' : 'auto'}
        showCloseButton={false}
      >
        <DialogTitle class="sr-only">Go to project</DialogTitle>
        <DialogDescription class="sr-only">
          Search the running projects by name or machine. Enter opens one in this tab,
          {isMac ? ' Command' : ' Control'}+Enter in a new tab.
        </DialogDescription>
        <Show when={shown()}>
          <Projects close={() => setShown(false)} />
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Projects(props: { close: () => void }) {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  const [query, setQuery] = createSignal('')
  const [highlight, setHighlight] = createSignal<string | null>()
  const projects = () => list.data() ?? []
  const family = createMemo(() => projects().map((project) => project.name))
  const href = (project: RunningProject) => target(project, location)
  const provided = useAllProvided(PickerItems, () => null)
  const terms = createMemo(() => query().toLowerCase().split(/\s+/).filter(Boolean))
  const matches = (haystack: string) =>
    terms().every((term) => haystack.toLowerCase().includes(term))
  const groups = createMemo(() => {
    const found = projects().filter((project) =>
      matches(`${prettyName(project.name)} ${project.name} ${project.machine ?? ''}`),
    )
    return [...Map.groupBy(found, (project) => project.machine)]
  })
  const extras = createMemo(() => {
    const found = provided()
      .flat()
      .filter(
        (item) =>
          item.always ||
          matches(`${item.label} ${item.detail ?? ''} ${item.keywords?.join(' ') ?? ''}`),
      )
    return [...Map.groupBy(found, (item) => item.group)].toSorted(
      ([a], [b]) => Number(a === undefined) - Number(b === undefined),
    )
  })
  const targets = createMemo(() => [
    ...groups()
      .flatMap(([, items]) => items)
      .filter((project) => href(project))
      .map((project) => ({ value: project.url, first: !project.offline })),
    ...extras()
      .flatMap(([, items]) => items)
      .filter((item) => !item.disabled)
      .map((item) => ({ value: item.value, first: false })),
  ])
  const highlighted = () => {
    const reached = highlight()
    return targets().some((item) => item.value === reached)
      ? reached
      : ((targets().find((item) => item.first) ?? targets()[0])?.value ?? null)
  }
  const go = (value: string, event: Event | undefined) => {
    const extra = provided()
      .flat()
      .find((item) => item.value === value)
    if (extra) {
      if (extra.closes) props.close()
      return extra.run()
    }
    const project = projects().find((item) => item.url === value)
    const link = project && href(project)
    if (!link) return undefined
    const modified =
      (event instanceof MouseEvent || event instanceof KeyboardEvent) &&
      (event.metaKey || event.ctrlKey)
    if (modified) window.open(link, '_blank', 'noopener')
    else {
      open(value)
      location.assign(link)
    }
    return props.close()
  }
  const empty = () => {
    if (!list.data() && !list.error()) return 'Loading…'
    if (list.error() && !list.data()) return 'Could not read the projects.'
    return 'No project matches.'
  }

  return (
    <Command
      autoHighlight={false}
      class="[&_[data-slot=command-group-label]]:px-2 [&_[data-slot=command-group-label]]:pt-2 [&_[data-slot=command-group-label]]:pb-1 [&_[data-slot=command-group-label]]:font-mono [&_[data-slot=command-group-label]]:text-[0.6563rem] [&_[data-slot=command-group-label]]:tracking-wider [&_[data-slot=command-group-label]]:uppercase"
      filter={false}
      loop={false}
      onAction={(value, details) => go(value, details.event)}
      onQueryChange={(next, details) => {
        if (details.reason === 'escape-key') return props.close()
        setQuery(next)
        return setHighlight(undefined)
      }}
      onValueChange={setHighlight}
      query={query()}
      value={highlighted()}
    >
      <CommandInput
        aria-label="Search projects"
        class="text-[0.8125rem]"
        placeholder="Go to project…"
      />
      <CommandEmpty class="py-6 text-center text-[0.75rem] text-muted-foreground">
        {empty()}
      </CommandEmpty>
      <CommandList class="max-h-[55vh]">
        <For each={groups()} keyed={([machine]) => machine ?? ''}>
          {(group) => (
            <CommandGroup
              heading={
                <span class="flex items-center gap-2">
                  {group()[0] ?? 'This machine'}
                  <Show when={group()[1].every((project) => project.offline)}>
                    <span class="tracking-normal text-muted-foreground/60 normal-case">
                      offline
                    </span>
                  </Show>
                </span>
              }
            >
              <For each={group()[1]} keyed={(project) => project.url}>
                {(project) => (
                  <Choice family={family()} project={project()} reachable={!!href(project())} />
                )}
              </For>
            </CommandGroup>
          )}
        </For>
        <For each={extras()} keyed={([group]) => group ?? ''}>
          {(group) => (
            <CommandGroup heading={group()[0]}>
              <For each={group()[1]} keyed={(item) => item.value}>
                {(item) => <Extra family={family()} item={item()} />}
              </For>
            </CommandGroup>
          )}
        </For>
      </CommandList>
      <div class="flex items-center gap-3 border-t border-border/70 px-3 py-1.5 text-[0.6875rem] text-muted-foreground pointer-coarse:hidden">
        <span>
          <Kbd>↵</Kbd> go
        </span>
        <span>
          <Kbd>{isMac ? '⌘' : 'Ctrl'} ↵</Kbd> new tab
        </span>
        <span>
          <Kbd>esc</Kbd> close
        </span>
      </div>
    </Command>
  )
}

function Choice(props: { project: RunningProject; family: readonly string[]; reachable: boolean }) {
  const here = () => props.project.current
  const waiting = () => props.project.waiting ?? 0
  return (
    <CommandItem
      class={cn(
        'gap-2 py-1 text-[0.8125rem] data-disabled:opacity-100',
        !here() && !props.reachable && 'data-disabled:opacity-45',
      )}
      disabled={!props.reachable}
      value={props.project.url}
    >
      <Check class={cn('size-3.5 shrink-0', here() ? 'text-brand' : 'opacity-0')} />
      <ProjectSwatch
        class={cn(
          'h-3.5 w-1.5 shrink-0 rounded-[2px]',
          props.project.offline &&
            'border border-dashed border-muted-foreground/50 bg-transparent!',
        )}
        family={props.family}
        folder={props.project.name}
      />
      <span class="flex min-w-0 flex-col">
        <span class={cn('truncate', here() ? 'text-brand' : 'text-foreground')}>
          {prettyName(props.project.name)}
        </span>
        <Show when={calmLine(props.project)}>
          {(calm) => (
            <span class="truncate font-mono text-[0.6563rem] leading-4 text-muted-foreground tabular-nums">
              {calm()}
            </span>
          )}
        </Show>
        <Show when={problemLine(props.project)}>
          {(problem) => (
            <span class="truncate font-mono text-[0.6563rem] leading-4 text-amber-700 tabular-nums dark:text-amber-300">
              {problem()}
            </span>
          )}
        </Show>
      </span>
      <span class="ml-auto flex shrink-0 items-center gap-2 pl-3 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
        <Show
          when={waiting() > 0}
          fallback={
            <Show when={(props.project.busy ?? 0) > 0}>
              <span class="size-1.5 animate-pulse-dot rounded-full bg-brand" />
            </Show>
          }
        >
          <span class="text-amber-700 dark:text-amber-300">{waiting()} for you</span>
        </Show>
        {here() ? 'this tab' : shownPort(props.project, location)}
      </span>
    </CommandItem>
  )
}

function Extra(props: { item: PickerItem; family: readonly string[] }) {
  const second = () => props.item.status ?? props.item.detail
  return (
    <CommandItem
      class="gap-2 py-1 text-[0.8125rem]"
      disabled={props.item.disabled}
      keywords={props.item.keywords ? [...props.item.keywords] : undefined}
      label={props.item.label}
      value={props.item.value}
    >
      <span class="size-3.5 shrink-0" />
      <Show
        when={props.item.mark === 'stopped'}
        fallback={<Plus aria-hidden="true" class="-ml-1 size-3.5 shrink-0 text-muted-foreground" />}
      >
        <ProjectSwatch
          class="h-3.5 w-1.5 shrink-0 rounded-[2px] border border-dashed border-muted-foreground/60 bg-transparent!"
          family={props.family}
          folder={props.item.label}
        />
      </Show>
      <span class="flex min-w-0 flex-col">
        <span class={cn('truncate', props.item.mark === 'stopped' && 'text-foreground/75')}>
          {props.item.label}
        </span>
        <Show when={second()}>
          {(line) => (
            <span
              class={cn(
                'truncate font-mono text-[0.6563rem] leading-4',
                props.item.status ? 'text-brand' : 'text-muted-foreground',
              )}
            >
              {line()}
            </span>
          )}
        </Show>
        <Show when={props.item.error}>
          {(error) => (
            <span class="font-mono text-[0.6563rem] leading-4 whitespace-normal text-error">
              {error()}
            </span>
          )}
        </Show>
      </span>
    </CommandItem>
  )
}

export function PhoneButton() {
  const viewport = useViewport()
  const anotherRail = useAnotherRail()
  return (
    <Show when={viewport() === 'phone' && !anotherRail()}>
      <PhoneProjects />
    </Show>
  )
}

function PhoneProjects() {
  const [, setShown] = useDialog(pickerDialog)
  const visible = usePageVisible()
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (visible() ? PHONE_POLL_MS : undefined),
  })
  const keepOpen = useKeepOpen()
  const projects = () => list.data() ?? []
  const waiting = () => projects().some((project) => (project.waiting ?? 0) > 0)
  return (
    <Show when={projects().length >= 2 || keepOpen()}>
      <Button
        aria-label="Open project picker"
        class="relative -mr-1 size-6 text-muted-foreground hover:text-foreground"
        onClick={() => setShown(true)}
        size="icon"
        variant="ghost"
      >
        <ArrowLeftRight class="size-3.5" />
        <Show when={waiting()}>
          <span class="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-400" />
        </Show>
      </Button>
    </Show>
  )
}
