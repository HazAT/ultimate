import { For, Show, createMemo } from 'solid-js'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, cn, formatAgo, formatDuration, useDocOf, useNow } from '@/sdk/solid'
import { ClaudeMark, OpenAIMark } from './marks.solid.tsx'
import { LimitsDoc } from './refs.ts'
import type { Reading, Window } from './refs.ts'

export const STALE = 6 * 3600_000

const PROVIDERS = [
  { id: 'claude-code', name: 'Claude Code', Mark: ClaudeMark },
  { id: 'openai-codex', name: 'Codex', Mark: OpenAIMark },
]

const LABELS: Record<string, string> = {
  seven_day: 'Weekly',
  five_hour: '5 hours',
  seven_day_opus: 'Weekly · Opus',
  seven_day_sonnet: 'Weekly · Sonnet',
}
const label = (name: string) => LABELS[name] ?? name.replaceAll('_', ' ')
const rank = (name: string) => (name.startsWith('seven_day') ? 0 : 1)

const hasReset = (window: Window, now: number) =>
  window.resetsAt !== undefined && window.resetsAt <= now

export const level = (used: number, limited?: boolean) =>
  limited || used >= 95 ? 'error' : used >= 80 ? 'warning' : undefined

const tone = (used: number, limited?: boolean) =>
  ({ error: 'text-error', warning: 'text-warning', none: undefined })[
    level(used, limited) ?? 'none'
  ]

const resetLine = (at: number, now: number) =>
  `resets ${new Date(at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · in ${formatDuration(at - now).replace(/ \d+[ms]$/, '')}`

export function highest(readings: Record<string, Reading>, now: number) {
  const open = Object.values(readings)
    .flatMap((reading) => reading.windows)
    .filter((window) => !hasReset(window, now))
  if (!open.length) return undefined
  return {
    used: Math.max(...open.map((window) => window.used)),
    limited: open.some((window) => window.limited),
  }
}

export const stale = (readings: Record<string, Reading>, now: number) =>
  Object.values(readings).every((reading) => !reading.windows.length || reading.at + STALE < now)

function Bar(props: { used: number; limited?: boolean }) {
  return (
    <span class="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span
        class={cn(
          'absolute inset-y-0 left-0 rounded-full bg-current opacity-70',
          !level(props.used, props.limited) && 'text-foreground/60',
        )}
        style={{ width: `${Math.min(100, Math.max(0, props.used))}%` }}
      />
    </span>
  )
}

function Section(props: { provider: (typeof PROVIDERS)[number]; reading: Reading; now: number }) {
  const windows = () =>
    props.reading.windows.toSorted((a, b) => rank(a.name) - rank(b.name) || b.used - a.used)
  return (
    <section class="space-y-2 px-2 py-2" aria-label={`${props.provider.name} limits`}>
      <header class="flex items-center gap-1.5 text-[0.75rem] text-foreground">
        {props.provider.Mark({ class: 'size-3.5' })}
        <span>{props.provider.name}</span>
        <Show when={props.reading.plan}>
          {(plan) => <span class="text-muted-foreground capitalize">{plan()}</span>}
        </Show>
        <span class="ml-auto text-[0.6875rem] text-muted-foreground/70">
          {formatAgo(props.reading.at, props.now, { ago: true })}
        </span>
      </header>
      <For each={windows()} keyed={(window) => window.name}>
        {(window) => {
          const reset = () => hasReset(window(), props.now)
          return (
            <div class="space-y-1 text-[0.6875rem]">
              <div class="flex items-baseline justify-between">
                <span class="text-muted-foreground">{label(window().name)}</span>
                <span
                  class={cn(
                    'tabular-nums',
                    reset() ? 'text-muted-foreground' : tone(window().used, window().limited),
                  )}
                >
                  {reset() ? 'reset' : `${Math.round(window().used)}%`}
                </span>
              </div>
              <span class={cn('flex', !reset() && tone(window().used, window().limited))}>
                <Bar used={reset() ? 0 : window().used} limited={window().limited} />
              </span>
              <Show when={!reset() && window().resetsAt}>
                {(at) => <div class="text-muted-foreground/70">{resetLine(at(), props.now)}</div>}
              </Show>
            </div>
          )
        }}
      </For>
      <Show when={props.reading.error}>
        {(error) => (
          <div class="text-[0.6875rem] text-muted-foreground/70">
            {props.reading.windows.length ? 'Last refresh failed' : 'Limits unavailable'}: {error()}
          </div>
        )}
      </Show>
    </section>
  )
}

export function Chip() {
  const doc = useDocOf(() => ROOT, LimitsDoc)
  const now = useNow(60_000)
  const readings = () => doc()?.readings ?? {}
  const providers = createMemo(() =>
    PROVIDERS.flatMap((provider) => {
      const reading = readings()[provider.id]
      return reading ? [{ provider, reading }] : []
    }),
  )
  const top = () => highest(readings(), now())
  const dim = () => stale(readings(), now())
  return (
    <Show when={providers().some(({ reading }) => reading.windows.length)}>
      <Popover>
        <StatusPopoverTrigger
          aria-label="Subscription usage limits"
          class={cn(dim() && 'text-muted-foreground/60')}
          data-limits={level(top()?.used ?? 0, top()?.limited) ?? 'ok'}
        >
          <span
            class={cn('flex items-center gap-1', !dim() && tone(top()?.used ?? 0, top()?.limited))}
          >
            <span class="flex w-6">
              <Bar used={top()?.used ?? 0} limited={top()?.limited} />
            </span>
            <span class="tabular-nums">{top() ? `${Math.round(top()!.used)}%` : 'reset'}</span>
          </span>
        </StatusPopoverTrigger>
        <PopoverContent align="end" class="w-72 divide-y divide-border/70 p-0 font-mono" side="top">
          <For each={providers()} keyed={({ provider }) => provider.id}>
            {(shown) => (
              <Section provider={shown().provider} reading={shown().reading} now={now()} />
            )}
          </For>
        </PopoverContent>
      </Popover>
    </Show>
  )
}
