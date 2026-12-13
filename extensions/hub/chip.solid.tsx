import { action, createMemo, createOptimistic, createSignal, For, Show } from 'solid-js'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { api, cn, formatAgo, plural, useNow } from '@/sdk/solid'
import { UrgentAction } from './refs.ts'
import type { Source } from './refs.ts'
import { useSources } from './sources.web.ts'

const dot = (tone: string) => <span class={cn('size-1.5 shrink-0 rounded-full', tone)} />

function Row(props: { source: Source; now: number; refetch: () => Promise<unknown> }) {
  const open = () =>
    props.source.messages.filter((message) => message.state !== 'dismissed').length +
    props.source.items.filter((item) => item.done === undefined).length
  const [acknowledged, setAcknowledged] = createSignal(() => props.source.urgent)
  const [urgent, setUrgent] = createOptimistic(acknowledged)
  const save = action(function* (next: boolean) {
    setUrgent(next)
    const saved: { urgent: boolean } = yield api.action(UrgentAction, {
      source: props.source.key,
      urgent: next,
    })
    setAcknowledged(saved.urgent)
    yield props.refetch()
  })
  return (
    <li
      class="flex items-center gap-2 py-1.5 text-[0.75rem]"
      data-hub-source={props.source.key}
      data-offline={props.source.offline ? '' : undefined}
    >
      {props.source.offline ? dot('bg-warning') : dot('bg-success')}
      <span class="min-w-0 truncate text-foreground/90">{props.source.label}</span>
      <Show when={props.source.machine}>
        {(machine) => (
          <span class="shrink-0 text-[0.6563rem] text-muted-foreground/70">{machine()}</span>
        )}
      </Show>
      <span class="ml-auto shrink-0 text-[0.6875rem] text-muted-foreground">
        <Show when={props.source.offline} fallback="live">
          {(offline) => (
            <span class="text-warning">
              offline {formatAgo(offline().since, props.now, { ago: true })}
            </span>
          )}
        </Show>
        {` · ${open()} open`}
      </span>
      <Switch
        aria-label={`Always urgent: ${props.source.label}`}
        bind={[urgent, (on) => void save(on)]}
        data-agent-confirm={`Makes every item of ${props.source.label} push to the phone and list first, or stops it.`}
        title="Always urgent"
      />
    </li>
  )
}

export function Chip() {
  const { sources, refetch } = useSources()
  const offline = createMemo(() => sources().filter((source) => source.offline).length)
  const now = useNow(30_000, () => offline() > 0)
  return (
    <Show when={sources().length}>
      <Popover>
        <StatusPopoverTrigger
          aria-label="Other projects"
          data-hub={offline() ? 'offline' : 'live'}
          title="Other projects in this inbox"
        >
          {offline() ? dot('bg-warning') : dot('bg-success')}
          {plural(sources().length, 'project')}
          <Show when={offline()}>
            <span class="text-warning">· {offline()} offline</span>
          </Show>
        </StatusPopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Other projects"
          class="w-80 max-w-[calc(100vw-1rem)] p-0"
          side="top"
        >
          <section class="px-3 pt-3 pb-3.5 font-sans">
            <div class="flex items-center justify-between gap-2 section-label">
              Projects
              <span class="text-muted-foreground/70">always urgent</span>
            </div>
            <ul class="mt-1.5 flex flex-col font-mono">
              <For each={sources()} keyed={(source) => source.key}>
                {(source) => <Row now={now()} refetch={refetch} source={source()} />}
              </For>
            </ul>
          </section>
        </PopoverContent>
      </Popover>
    </Show>
  )
}
