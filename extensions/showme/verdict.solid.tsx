import { Bug, CircleCheck, CircleDashed, CircleHelp } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Card, cn, useAction, type EntryRecord } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ClipAction } from './refs.ts'
import type { ShowMeClip, ShowMeMoment, ShowMeOutcome, ShowMeVerdict } from './refs.ts'

const seconds = (value: number) => `${value.toFixed(value < 10 ? 2 : 1)} s`

const outcomes = {
  hit: { icon: Bug, tone: 'text-destructive', text: 'A user can hit this', short: 'hit' },
  not_hit: {
    icon: CircleDashed,
    tone: 'text-muted-foreground',
    text: 'Could not hit this',
    short: 'not hit',
  },
  inconclusive: {
    icon: CircleHelp,
    tone: 'text-warning',
    text: 'Inconclusive',
    short: 'inconclusive',
  },
  fixed: {
    icon: CircleCheck,
    tone: 'text-success',
    text: 'Fixed: the rerun no longer hits it',
    short: 'fixed',
  },
} satisfies Record<ShowMeOutcome, unknown>

const headline = (verdict: ShowMeVerdict) =>
  verdict.before && verdict.verdict === 'hit'
    ? { ...outcomes.hit, text: 'Not fixed: the rerun still hits it' }
    : outcomes[verdict.verdict]

const layout = (clip: ShowMeClip) =>
  `${clip.width} px${clip.sidebar ? ` · sidebar ${clip.sidebar}` : ''}`

const sameLayout = (a: ShowMeClip, b: ShowMeClip) => a.width === b.width && a.sidebar === b.sidebar

function Clip(props: { clip: ShowMeClip; label?: string }) {
  const url = useAction(ClipAction, () => ({ path: props.clip.path }))
  const at = () => props.clip.evidence[0]?.from ?? 0
  return (
    <figure class="min-w-0 space-y-1">
      <figcaption class="font-mono text-[0.6875rem] leading-4 text-muted-foreground">
        <span class="block">
          <Show when={props.label}>
            <span class="text-foreground">{props.label} · </span>
          </Show>
          <span class={outcomes[props.clip.verdict].tone}>
            {outcomes[props.clip.verdict].short}
          </span>
        </span>
        <span class="block truncate">{layout(props.clip)}</span>
      </figcaption>
      <Show
        when={url.data()}
        fallback={
          <div class="flex h-32 items-center justify-center rounded border border-border/60 bg-background/40 font-mono text-[0.6875rem] text-muted-foreground sm:h-48">
            {url.error() ? <span role="alert">{url.error()!.message}</span> : 'Loading clip…'}
          </div>
        }
      >
        {(src) => (
          <video
            aria-label={`${props.label ?? 'Recorded'} clip at ${layout(props.clip)}`}
            class="h-32 w-full rounded border border-border/60 bg-black object-contain sm:h-48"
            controls
            muted
            onLoadedMetadata={(event) => (event.currentTarget.currentTime = at())}
            playsinline
            preload="auto"
            src={src()}
          />
        )}
      </Show>
    </figure>
  )
}

function Moments(props: {
  title: string
  clips: ShowMeClip[]
  pick: (clip: ShowMeClip) => ShowMeMoment[]
  tone: (clip: ShowMeClip) => string | undefined
}) {
  const rows = () =>
    props.clips.flatMap((clip) => props.pick(clip).map((moment) => ({ clip, moment })))
  return (
    <Show when={rows().length}>
      <div class="space-y-1">
        <p class="font-mono text-[0.6875rem] text-muted-foreground">{props.title}</p>
        <ul class="space-y-1 text-[0.8125rem] leading-5">
          <For each={rows()} keyed={false}>
            {(row) => (
              <li class="flex gap-2">
                <span
                  class={cn(
                    'shrink-0 font-mono text-[0.6875rem] leading-5',
                    props.tone(row().clip),
                  )}
                >
                  <Show when={props.clips.length > 1}>{`${row().clip.width} · `}</Show>
                  {seconds(row().moment.from)}
                  {row().moment.to === undefined ? '' : `–${seconds(row().moment.to!)}`}
                </span>
                <span class="min-w-0">{row().moment.what}</span>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  )
}

export function VerdictCard(props: { entry: EntryRecord }) {
  const verdict = () => props.entry.data as ShowMeVerdict
  const head = () => headline(verdict())
  const earlier = (clip: ShowMeClip) =>
    verdict().before?.clips.find((before) => before.verdict === 'hit' && sameLayout(before, clip))
  return (
    <Card data-showme-verdict={verdict().verdict}>
      <header class="flex items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
        {(() => {
          const Icon = head().icon
          return <Icon class={cn('size-3.5 shrink-0', head().tone)} />
        })()}
        <span class="shrink-0 text-foreground">{head().text}</span>
        <span class="min-w-0 flex-1 truncate">
          tester <ConversationRef id={verdict().tester} />
        </span>
        <Show when={verdict().slow}>
          {(slow) => <span class="shrink-0">CPU {slow()}× slower</span>}
        </Show>
        <Show when={verdict().cost !== undefined}>
          <span class="shrink-0">${verdict().cost!.toFixed(2)}</span>
        </Show>
      </header>
      <div class="space-y-3 px-3 py-3">
        <p class="text-[0.8125rem] leading-relaxed text-foreground">{verdict().finding}</p>
        <p class="text-[0.8125rem] leading-relaxed text-muted-foreground">{verdict().why}</p>
        <Show when={verdict().clips.length}>
          <div class="grid max-w-2xl grid-flow-row-dense grid-cols-2 gap-2">
            <For each={verdict().clips} keyed={false}>
              {(clip) => (
                <Show when={earlier(clip())} fallback={<Clip clip={clip()} />}>
                  {(before) => (
                    <div class="col-span-2 grid grid-cols-2 gap-2">
                      <Clip clip={before()} label="Before" />
                      <Clip clip={clip()} label="After" />
                    </div>
                  )}
                </Show>
              )}
            </For>
          </div>
        </Show>
        <Moments
          clips={verdict().clips}
          pick={(clip) => clip.evidence}
          title="What the clips show"
          tone={(clip) => (clip.verdict === 'hit' ? 'text-destructive' : undefined)}
        />
        <Moments
          clips={verdict().clips}
          pick={(clip) => clip.unexpected}
          title="Also unexpected"
          tone={() => 'text-warning'}
        />
        <details class="text-[0.75rem] text-muted-foreground">
          <summary class="cursor-pointer font-mono text-[0.6875rem]">
            {verdict().routes.length === 1
              ? 'Route tried'
              : `${verdict().routes.length} routes tried`}
          </summary>
          <ol class="mt-1 list-decimal space-y-0.5 pl-5">
            <For each={verdict().routes} keyed={false}>
              {(route) => <li>{route()}</li>}
            </For>
          </ol>
        </details>
      </div>
    </Card>
  )
}
