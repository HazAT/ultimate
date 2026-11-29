import { For, Show, createMemo } from 'solid-js'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, cn, formatAgo, formatDuration, useDocOf, useNow } from '@/sdk/solid'
import { ClaudeMark, OpenAIMark } from './marks.solid.tsx'
import { LimitsDoc } from './refs.ts'
import type { Reading, Window } from './refs.ts'

export const STALE = 6 * 3600_000

const PROVIDERS: Record<string, { name: string; Mark: typeof ClaudeMark }> = {
  'claude-code': { name: 'Claude Code', Mark: ClaudeMark },
  'openai-codex': { name: 'Codex', Mark: OpenAIMark },
}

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
  let top: Window | undefined
  for (const reading of Object.values(readings))
    for (const window of reading.windows)
      if (!hasReset(window, now) && (!top || window.used > top.used)) top = window
  return top
}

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

function Section(props: { provider: string; reading: Reading; now: number }) {
  const known = () => PROVIDERS[props.provider]
  const windows = () =>
    props.reading.windows.toSorted((a, b) => rank(a.name) - rank(b.name) || b.used - a.used)
  return (
    <section class="space-y-2 px-2 py-2" aria-label={`${known()?.name ?? props.provider} limits`}>
      <header class="flex items-center gap-1.5 text-[12px] text-foreground">
        <Show when={known()}>{(shown) => shown().Mark({ class: 'size-3.5' })}</Show>
        <span>{known()?.name ?? props.provider}</span>
        <Show when={props.reading.plan}>
          {(plan) => <span class="text-muted-foreground capitalize">{plan()}</span>}
        </Show>
        <span class="ml-auto text-[11px] text-muted-foreground/70">
          {formatAgo(props.reading.at, props.now, { ago: true })}
        </span>
      </header>
      <For each={windows()} keyed={(window) => window.name}>
        {(window) => {
          const reset = () => hasReset(window(), props.now)
          return (
            <div class="space-y-1 text-[11px]">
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
          <div class="text-[11px] text-muted-foreground/70">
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
    Object.keys(readings()).toSorted(
      (a, b) => Object.keys(PROVIDERS).indexOf(a) - Object.keys(PROVIDERS).indexOf(b),
    ),
  )
  const top = () => highest(readings(), now())
  const stale = () => Object.values(readings()).every((reading) => reading.at + STALE < now())
  return (
    <Show when={providers().some((provider) => readings()[provider].windows.length)}>
      <Popover>
        <StatusPopoverTrigger
          aria-label="Subscription usage limits"
          class={cn(stale() && 'text-muted-foreground/60')}
          data-limits={level(top()?.used ?? 0, top()?.limited) ?? 'ok'}
        >
          <span
            class={cn(
              'flex items-center gap-1',
              !stale() && tone(top()?.used ?? 0, top()?.limited),
            )}
          >
            <span class="flex w-6">
              <Bar used={top()?.used ?? 0} limited={top()?.limited} />
            </span>
            <span class="tabular-nums">{top() ? `${Math.round(top()!.used)}%` : 'reset'}</span>
          </span>
        </StatusPopoverTrigger>
        <PopoverContent align="end" class="w-72 divide-y divide-border/70 p-0 font-mono" side="top">
          <For each={providers()}>
            {(provider) => (
              <Section provider={provider} reading={readings()[provider]} now={now()} />
            )}
          </For>
        </PopoverContent>
      </Popover>
    </Show>
  )
}
