import { BanIcon, OctagonXIcon, RotateCcwIcon, TriangleAlertIcon } from '@lucide/solid'
import { matchesShortcut } from '@ui-sdk/core'
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Kbd, KbdGroup } from '@/components/ui/kbd.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  ROOT,
  api,
  chordOf,
  cn,
  errorMessage,
  formatKeys,
  isMac,
  keepLast,
  listShortcuts,
  onShortcutsChanged,
  plural,
  sameKeys,
  setShortcuts,
  touchKeyboard,
  useAction,
  useCommands,
  setBusyEnter,
  useSystem,
} from '@/sdk/solid'
import { matches, rows } from './model.web.ts'
import type { Problem, Row } from './model.web.ts'
import { BusyEnterAction, ListAction, ResetAction, SetAction, SetBusyEnterAction } from './refs.ts'
import type { BusyEnter, Shortcuts } from './refs.ts'

function useLoadedAt() {
  const system = useSystem()
  return () =>
    system()?.extensions.find((extension) => extension.name === 'shortcuts')?.server?.loadedAt
}

function useShortcuts() {
  return useAction(ListAction, null, { conversation: ROOT, onError: keepLast, on: useLoadedAt() })
}

function useBusyEnterSetting() {
  return useAction(BusyEnterAction, null, {
    conversation: ROOT,
    onError: keepLast,
    on: useLoadedAt(),
  })
}

export function Applier() {
  const { data } = useShortcuts()
  const { data: busyEnter } = useBusyEnterSetting()
  createEffect(
    () => data(),
    (shortcuts) => {
      if (shortcuts) setShortcuts(shortcuts)
    },
  )
  createEffect(
    () => busyEnter(),
    (value) => {
      if (value) setBusyEnter(value)
    },
  )
  onCleanup(() => {
    setShortcuts({})
    setBusyEnter('steer')
  })
  return null
}

const flat = (keys: string) => formatKeys(keys).join(isMac ? '' : '+')
const folded = (title: string) =>
  title.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/\s+/g, ' ').trim().toLowerCase()

type Filter = 'bound' | 'all' | 'changed' | 'problems'

const keep: Record<Filter, (row: Row) => boolean> = {
  bound: (row) => !!row.keys || row.state === 'off',
  all: () => true,
  changed: (row) => row.state !== 'default',
  problems: (row) => row.problems.length > 0,
}

export function ShortcutsSummary() {
  const commands = useCommands()
  const { data } = useShortcuts()
  const list = createMemo(() => rows(commands(), data() ?? {}))
  const changed = () => list().filter(keep.changed).length
  const problems = () => list().filter(keep.problems).length
  return (
    <>
      {plural(list().filter(keep.bound).length, 'shortcut')}
      <Show when={changed()}> · {changed()} changed</Show>
      <Show when={problems()}>
        {' · '}
        <span class="text-warning">{plural(problems(), 'problem')}</span>
      </Show>
    </>
  )
}

export function ShortcutsSection() {
  const commands = useCommands()
  const { data, error: readError, refetch } = useShortcuts()
  const [query, setQuery] = createSignal('')
  const [filter, setFilter] = createSignal<Filter>('bound')
  const [writeError, setWriteError] = createSignal<string>()
  const list = createMemo(() => rows(commands(), data() ?? {}))
  const shown = createMemo(() =>
    list().filter((row) => keep[filter()](row) && matches(row, query(), flat)),
  )
  const groups = createMemo(() => [...Map.groupBy(shown(), (row) => row.extension)])
  const changed = () => list().filter(keep.changed).length
  const problems = () => list().filter(keep.problems).length
  const titles = createMemo(() => Map.groupBy(list(), (row) => folded(row.title)))
  const name = (row: Row) =>
    (titles().get(folded(row.title))?.length ?? 0) > 1 ? `${row.title} (${row.id})` : row.title

  const write = (call: Promise<Shortcuts>) =>
    call.then(
      () => {
        setWriteError(undefined)
        return refetch()
      },
      (failure: unknown) => setWriteError(errorMessage(failure)),
    )
  const actions: Actions = {
    record: (row, keys) =>
      write(
        row.defaultKeys && sameKeys(keys, row.defaultKeys)
          ? api.action(ResetAction, { id: row.id })
          : api.action(SetAction, { id: row.id, keys }),
      ),
    turnOff: (row) =>
      write(
        row.defaultKeys
          ? api.action(SetAction, { id: row.id, keys: null })
          : api.action(ResetAction, { id: row.id }),
      ),
    reset: (row) => write(api.action(ResetAction, { id: row.id })),
    name,
  }

  return (
    <div>
      <BusyEnter />
      <div>
        <div class="flex flex-col gap-2 px-3 pb-1">
          <div class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
            <span class="truncate">press a command's keys to change them</span>
            <Button
              aria-label="Reset all shortcuts"
              class="-my-1 ml-auto h-6 px-1.5 font-mono text-[0.6875rem] font-normal text-muted-foreground pointer-coarse:h-9"
              disabled={Object.keys(data() ?? {}).length === 0}
              onClick={() => write(api.action(ResetAction, {}))}
              size={null}
              variant="ghost"
            >
              reset all
            </Button>
          </div>
          <Input
            aria-label="Search shortcuts"
            onValueChange={(value) => setQuery(value)}
            placeholder="Search by name, extension or keys"
            value={query()}
          />
          <SegmentedControl aria-label="Show shortcuts" bind={[filter, setFilter]}>
            <SegmentedControlItem value="bound">bound</SegmentedControlItem>
            <SegmentedControlItem value="all">all</SegmentedControlItem>
            <SegmentedControlItem value="changed">
              changed <span class="text-muted-foreground/60">{changed()}</span>
            </SegmentedControlItem>
            <SegmentedControlItem value="problems">
              problems{' '}
              <span class={problems() ? 'text-warning' : 'text-muted-foreground/60'}>
                {problems()}
              </span>
            </SegmentedControlItem>
          </SegmentedControl>
          <Show when={writeError() ?? (readError() && errorMessage(readError()))}>
            {(failure) => (
              <p class="font-mono text-[0.6875rem] leading-snug break-words text-error">
                {failure()}
              </p>
            )}
          </Show>
        </div>
        <Show
          when={groups().length > 0}
          fallback={
            <p class="px-3 py-6 text-center font-mono text-[0.7188rem] text-muted-foreground/70">
              No command matches.
            </p>
          }
        >
          <For each={groups()} keyed={([extension]) => extension}>
            {(group) => (
              <section aria-label={`Shortcuts of ${group()[0]}`} class="pt-3">
                <div class="flex items-center px-3 pb-1 section-label">
                  {group()[0]}
                  <span class="ml-auto text-muted-foreground/60">{group()[1].length}</span>
                </div>
                <ul>
                  <For each={group()[1]} keyed={(row) => row.id}>
                    {(row) => <ShortcutRow actions={actions} row={row()} />}
                  </For>
                </ul>
              </section>
            )}
          </For>
        </Show>
        <Show when={filter() === 'bound' || filter() === 'all'}>
          <OtherKeys query={query()} />
        </Show>
      </div>
      <p class="mt-3 px-3 text-[0.7188rem] leading-snug text-muted-foreground/80">
        {plural(list().length, 'command')}. Press a shortcut to record new keys; Esc cancels. Saved
        in <span class="font-mono">~/.ultimate/settings.json</span> under{' '}
        <span class="font-mono">"shortcuts"</span>, shared by every project.
      </p>
    </div>
  )
}

function BusyEnter() {
  const { data, refetch } = useBusyEnterSetting()
  const [error, setError] = createSignal<string>()
  const choose = (value: BusyEnter | null) => {
    if (value)
      void api.action(SetBusyEnterAction, { value }).then(
        () => {
          setError(undefined)
          return refetch()
        },
        (failure: unknown) => setError(errorMessage(failure)),
      )
  }
  return (
    <div class="mb-3 flex flex-col gap-1 border-b border-border/60 px-3 pb-3">
      <div class="flex items-center justify-between gap-4">
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-[0.7813rem]">Mid-run send behaviour</span>
          <span class="text-[0.7188rem] leading-snug text-muted-foreground/80">
            {isMac ? '⌥' : 'Alt'} + Enter and holding send perform the alternative.
          </span>
        </span>
        <SegmentedControl<BusyEnter>
          aria-label="Mid-run send behaviour"
          onValueChange={choose}
          value={data() ?? 'steer'}
        >
          <SegmentedControlItem value="steer">steer</SegmentedControlItem>
          <SegmentedControlItem value="followUp">queue follow-up</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <Show when={error()}>
        {(failure) => (
          <p class="font-mono text-[0.6875rem] leading-snug break-words text-error">{failure()}</p>
        )}
      </Show>
    </div>
  )
}

function OtherKeys(props: { query: string }) {
  const commands = useCommands()
  const [changes, setChanges] = createSignal(0)
  onSettled(() => onShortcutsChanged(() => setChanges((count) => count + 1)))
  const registered = createMemo(() => {
    changes()
    return listShortcuts()
  })
  const others = createMemo(() => {
    const needle = props.query.trim().toLowerCase()
    return registered().filter(
      (entry) =>
        !commands().some(
          (command) =>
            command.keys &&
            sameKeys(command.keys, entry.keys) &&
            command.title === entry.description,
        ) &&
        (!needle ||
          [entry.description ?? '', entry.keys, flat(entry.keys)].some((text) =>
            text.toLowerCase().includes(needle),
          )),
    )
  })
  return (
    <Show when={others().length > 0}>
      <section aria-label="Other keys" class="pt-3">
        <div class="flex items-center px-3 pb-1 section-label">
          other keys
          <span class="ml-auto text-muted-foreground/60">{others().length}</span>
        </div>
        <p class="px-3 pb-1 font-mono text-[0.6563rem] text-muted-foreground/70">
          Parts of the page own these keys; only commands can change theirs.
        </p>
        <ul>
          <For each={others()} keyed={(entry) => `${entry.keys} ${entry.description}`}>
            {(entry) => (
              <li class="flex min-h-7 items-center gap-2 px-3 py-1">
                <span class="min-w-0 flex-1 truncate text-[0.7813rem] text-foreground/80">
                  {entry().description ?? <span class="text-muted-foreground">no description</span>}
                </span>
                <Chord class="opacity-80" keys={entry().keys} />
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}

type Actions = {
  record: (row: Row, keys: string) => Promise<unknown>
  turnOff: (row: Row) => Promise<unknown>
  reset: (row: Row) => Promise<unknown>
  name: (row: Row) => string
}

function ShortcutRow(props: { row: Row; actions: Actions }) {
  const name = () => props.actions.name(props.row)
  return (
    <li
      aria-label={name()}
      class={cn('px-3 py-1', props.row.problems.length > 0 && 'bg-warning/5')}
    >
      <div class="flex min-h-7 items-center gap-2">
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[0.7813rem] text-foreground/90" title={props.row.id}>
            {props.row.title}
          </span>
          <Show when={props.row.state !== 'default'}>
            <span class="block truncate font-mono text-[0.6563rem] text-brand/80">
              {props.row.state === 'off' ? 'turned off' : 'changed'}
              <span class="text-muted-foreground/60">
                {' '}
                · default {props.row.defaultKeys ? flat(props.row.defaultKeys) : 'none'}
              </span>
            </span>
          </Show>
        </span>
        <Recorder
          name={name()}
          onRecord={(keys) => void props.actions.record(props.row, keys)}
          row={props.row}
        />
        <Button
          aria-label={`Turn off shortcut for ${name()}`}
          class={cn(
            'text-muted-foreground/70 hover:text-foreground pointer-coarse:size-9',
            !props.row.keys && 'invisible',
          )}
          disabled={!props.row.keys}
          onClick={() => props.actions.turnOff(props.row)}
          size="icon-xs"
          title="Turn off this shortcut"
          variant="ghost"
        >
          <BanIcon />
        </Button>
        <Button
          aria-label={`Reset shortcut for ${name()}`}
          class={cn(
            'text-muted-foreground/70 hover:text-foreground pointer-coarse:size-9',
            props.row.state === 'default' && 'invisible',
          )}
          disabled={props.row.state === 'default'}
          onClick={() => props.actions.reset(props.row)}
          size="icon-xs"
          title={
            props.row.defaultKeys ? `Reset to ${flat(props.row.defaultKeys)}` : 'Reset: no shortcut'
          }
          variant="ghost"
        >
          <RotateCcwIcon />
        </Button>
      </div>
      <Problems row={props.row} />
    </li>
  )
}

const modifiers = new Set(['mod', 'ctrl', 'alt', 'shift'])
const onlyModifiers = (chord: string) => chord.split('+').every((part) => modifiers.has(part))

function Recorder(props: { row: Row; name: string; onRecord: (keys: string) => void }) {
  const [listening, setListening] = createSignal(false)
  return (
    <Show
      when={listening()}
      fallback={
        <Button
          aria-label={`Record shortcut for ${props.name}`}
          class="h-6 min-w-12 justify-end gap-1 rounded-md border border-transparent px-1 font-mono text-[0.6875rem] font-normal text-muted-foreground/60 hover:border-border/70 hover:bg-accent/60 focus-visible:border-ring pointer-coarse:h-9"
          onClick={() => setListening(true)}
          size={null}
          title="Record new keys: press this, then the keys; Esc cancels"
          variant={null}
        >
          <Show when={props.row.keys} fallback={<Unbound row={props.row} />}>
            {(keys) => <Chord keys={keys()} />}
          </Show>
        </Button>
      }
    >
      <Listening
        name={props.name}
        onDone={(keys) => {
          setListening(false)
          if (keys) props.onRecord(keys)
        }}
      />
    </Show>
  )
}

function Listening(props: { name: string; onDone: (keys?: string) => void }) {
  const [held, setHeld] = createSignal('')
  const [refused, setRefused] = createSignal(false)
  let input: HTMLInputElement | undefined
  onSettled(() => input?.focus())
  const onKeyDown = (event: KeyboardEvent) => {
    event.preventDefault()
    if (event.key === 'Escape') return props.onDone()
    const chord = chordOf(event)
    if (!chord || onlyModifiers(chord)) return setHeld(chord)
    if (!matchesShortcut(event, chord)) {
      setHeld('')
      return setRefused(true)
    }
    props.onDone(chord)
  }
  const onKeyUp = (event: KeyboardEvent) => {
    const chord = chordOf(event)
    setHeld(chord && onlyModifiers(chord) ? chord : '')
  }
  return (
    <Input
      aria-label={`Recording shortcut for ${props.name}`}
      class="h-6 w-40 border-brand/60 px-1.5 text-right text-[0.6875rem] text-brand ring-2 ring-brand/25 placeholder:text-brand/70 pointer-coarse:h-9"
      onBlur={() => props.onDone()}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      placeholder={
        refused()
          ? 'not usable, try other keys'
          : touchKeyboard()
            ? 'press keys on a keyboard'
            : 'press keys…'
      }
      readonly
      ref={(element: HTMLInputElement) => (input = element)}
      title="Press the new keys; Esc cancels"
      value={held() ? `${flat(held())}…` : ''}
    />
  )
}

function Chord(props: { keys: string; class?: string }) {
  return (
    <KbdGroup class={props.class}>
      <For each={formatKeys(props.keys)}>
        {(key) => <Kbd class="font-mono text-[0.6563rem]">{key}</Kbd>}
      </For>
    </KbdGroup>
  )
}

function Unbound(props: { row: Row }) {
  return (
    <Show when={props.row.state === 'off' && props.row.defaultKeys} fallback={<span>—</span>}>
      {(keys) => (
        <span class="flex items-center gap-1 opacity-60">
          <Chord class="line-through decoration-muted-foreground" keys={keys()} />
          <span>off</span>
        </span>
      )}
    </Show>
  )
}

function problemText(problem: Problem, keys: string) {
  if (problem.kind === 'conflict')
    return `${flat(keys)} is also ${problem.others.join(', ')}: only one of them runs`
  return problem.kind === 'blocked'
    ? `${flat(keys)} never reaches the page: the browser keeps it (${problem.what})`
    : `${flat(keys)} works, but takes it from the browser (${problem.what})`
}

function Problems(props: { row: Row }) {
  return (
    <Show when={props.row.problems.length > 0}>
      <ul class="flex flex-col gap-0.5 pb-0.5 font-mono text-[0.6563rem] leading-snug">
        <For each={props.row.problems}>
          {(problem) => (
            <li
              class={cn(
                'flex items-start gap-1',
                problem.kind === 'blocked' ? 'text-error' : 'text-warning',
              )}
            >
              <Show
                when={problem.kind === 'blocked'}
                fallback={<TriangleAlertIcon class="mt-px size-3 shrink-0" />}
              >
                <OctagonXIcon class="mt-px size-3 shrink-0" />
              </Show>
              <span class="min-w-0">{problemText(problem, props.row.keys ?? '')}</span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  )
}
