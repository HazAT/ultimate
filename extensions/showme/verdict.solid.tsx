import { Bug, CircleCheck, CircleDashed, CircleHelp, Play } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Card, api, cn, errorMessage, type EntryRecord } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ClipAction } from './refs.ts'
import type { ShowMeMoment, ShowMeVerdict } from './refs.ts'

const seconds = (value: number) => `${value.toFixed(value < 10 ? 2 : 1)} s`

const headlines = {
  hit: { icon: Bug, tone: 'text-destructive', text: 'A user can hit this' },
  not_hit: { icon: CircleDashed, tone: 'text-muted-foreground', text: 'Could not hit this' },
  inconclusive: { icon: CircleHelp, tone: 'text-warning', text: 'Inconclusive' },
  fixed: { icon: CircleCheck, tone: 'text-success', text: 'Fixed: the rerun no longer hits it' },
  unfixed: { icon: Bug, tone: 'text-destructive', text: 'Not fixed: the rerun still hits it' },
}

const headline = (verdict: ShowMeVerdict) =>
  headlines[verdict.before ? (verdict.fixed ? 'fixed' : 'unfixed') : verdict.verdict]

function Clip(props: { label: string; path: string; seek?: number }) {
  const [url, setUrl] = createSignal<string>()
  const [failure, setFailure] = createSignal<string>()
  let video: HTMLVideoElement | undefined
  const load = () => {
    setFailure(undefined)
    return api
      .action(ClipAction, { path: props.path })
      .then(setUrl)
      .catch((error: unknown) => setFailure(errorMessage(error)))
  }
  const jump = (at: number) => {
    if (!video) return
    video.currentTime = at
    video.pause()
  }
  return (
    <figure class="min-w-0 flex-1 space-y-1">
      <figcaption class="font-mono text-[0.6875rem] text-muted-foreground">
        {props.label}
      </figcaption>
      <Show
        when={url()}
        fallback={
          <Button
            aria-label={`Play the ${props.label} clip`}
            class="flex aspect-video w-full items-center justify-center gap-1.5 rounded border border-border/60 bg-background/40 font-mono text-[0.6875rem] text-muted-foreground hover:text-foreground"
            onClick={load}
            size={null}
            variant={null}
          >
            <Play class="size-3.5" /> Play clip
          </Button>
        }
      >
        {(src) => (
          <video
            aria-label={`${props.label} clip`}
            autoplay
            class="max-h-96 w-full rounded border border-border/60 bg-black object-contain"
            controls
            muted
            onLoadedMetadata={() => props.seek !== undefined && jump(props.seek)}
            playsinline
            ref={(element) => (video = element)}
            src={src()}
          />
        )}
      </Show>
      <Show when={failure()}>
        <p class="text-[0.75rem] text-error" role="alert">
          {failure()}
        </p>
      </Show>
    </figure>
  )
}

function Moments(props: { title: string; items: ShowMeMoment[]; tone?: string }) {
  return (
    <Show when={props.items.length}>
      <div class="space-y-1">
        <p class="font-mono text-[0.6875rem] text-muted-foreground">{props.title}</p>
        <ul class="space-y-1 text-[0.8125rem] leading-5">
          <For each={props.items} keyed={false}>
            {(moment) => (
              <li class="flex gap-2">
                <span class={cn('shrink-0 font-mono text-[0.6875rem] leading-5', props.tone)}>
                  {seconds(moment().from)}
                  {moment().to === undefined ? '' : `–${seconds(moment().to!)}`}
                </span>
                <span class="min-w-0">{moment().what}</span>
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
  return (
    <Card data-showme-verdict={verdict().verdict}>
      <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
        {(() => {
          const Icon = head().icon
          return <Icon class={cn('size-3.5', head().tone)} />
        })()}
        <span class="text-foreground">{head().text}</span>
        <span>
          tester <ConversationRef id={verdict().tester} />
        </span>
        <Show when={verdict().slow}>{(slow) => <span>CPU {slow()}× slower</span>}</Show>
        <Show when={verdict().cost !== undefined}>
          <span>${verdict().cost!.toFixed(2)}</span>
        </Show>
      </header>
      <div class="space-y-3 px-3 py-3">
        <p class="text-[0.8125rem] leading-relaxed text-foreground">{verdict().finding}</p>
        <p class="text-[0.8125rem] leading-relaxed text-muted-foreground">{verdict().why}</p>
        <Show when={verdict().clip}>
          {(clip) => (
            <div class="flex flex-col gap-3 sm:flex-row">
              <Show when={verdict().before?.clip}>
                {(earlier) => <Clip label="Before the fix" path={earlier()} />}
              </Show>
              <Clip
                label={verdict().before ? 'After the fix' : 'Recording'}
                path={clip()}
                seek={verdict().evidence[0]?.from}
              />
            </div>
          )}
        </Show>
        <Moments
          items={verdict().evidence}
          title="What the clip shows"
          tone={verdict().verdict === 'hit' ? 'text-destructive' : undefined}
        />
        <Moments items={verdict().unexpected} title="Also unexpected" tone="text-warning" />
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
