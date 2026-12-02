import type { ConversationId } from '@earendil-works/pi-durable'
import { ChevronRight, LoaderCircle, MousePointer2, TriangleAlert } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, plural, useDocOf, useExternal } from '@/sdk/solid'
import { onPreviewsChange, previews } from '../instance/ui.solid.tsx'
import type { Message } from '../messages/refs.ts'
import { currentReplay, onReplayChange, runningPreviewOf, startReplay } from './player.solid.tsx'
import { ScriptsDoc } from './refs.ts'
import type { ShowMeScript, ShowMeStep } from './refs.ts'

const row =
  'flex w-full items-start gap-2 border-t border-border/60 px-3 py-2 text-left font-mono text-[11px] font-normal whitespace-normal'

function Line(props: { icon: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={cn(row, props.class)} data-showme-chip>
      <span class="flex h-4 shrink-0 items-center">{props.icon}</span>
      <span class="min-w-0 flex-1 leading-4">{props.children}</span>
    </div>
  )
}

const stepText = (step: ShowMeStep) => {
  const act = step.do
  const what = !act ? '' : 'send' in act ? ` — send “${act.send}”` : ` — ${act.action} ${act.label}`
  return `${step.say}${what}`
}

function Tried(props: { message: number; steps: readonly ShowMeStep[] }) {
  return (
    <Show when={props.steps.length > 0}>
      <Collapsible aria-label={`What ShowMe tried for message #${props.message}`}>
        <CollapsibleTrigger class="group/tried mt-1 flex items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
          <ChevronRight
            aria-hidden="true"
            class="size-3 transition-transform group-data-open/tried:rotate-90"
          />
          Show what it tried · {plural(props.steps.length, 'step')}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ol class="mt-1 list-decimal space-y-0.5 pl-7 text-muted-foreground">
            <For each={props.steps}>{(step) => <li>{stepText(step)}</li>}</For>
          </ol>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

function Chip(props: { conversation: ConversationId; message: Message; script: ShowMeScript }) {
  const known = useExternal(previews, onPreviewsChange)
  const replaying = useExternal(currentReplay, onReplayChange)
  const steps = () => props.script.steps ?? []
  const playable = () => runningPreviewOf(known(), props.conversation, props.script)
  const playingHere = () => {
    const now = replaying()
    return now?.conversation === props.conversation && now.message === props.message.id
  }
  const broken = () => props.script.broken
  return (
    <Switch>
      <Match when={props.script.status === 'recording'}>
        <Line
          class="text-muted-foreground"
          icon={<LoaderCircle class="size-3 motion-safe:animate-spin" />}
        >
          ShowMe is recording a walkthrough…
        </Line>
      </Match>
      <Match when={props.script.status === 'stuck'}>
        <Line class="bg-warning/5 text-warning" icon={<TriangleAlert class="size-3" />}>
          ShowMe couldn't use it: <span class="text-foreground/80">{props.script.stuck}</span>
          <Tried message={props.message.id} steps={steps()} />
        </Line>
      </Match>
      <Match
        when={(props.script.status === 'repairing' || props.script.status === 'broken') && broken()}
      >
        {(at) => (
          <Line
            class="bg-warning/5 text-warning"
            icon={
              props.script.status === 'repairing' ? (
                <LoaderCircle class="size-3 motion-safe:animate-spin" />
              ) : (
                <TriangleAlert class="size-3" />
              )
            }
          >
            Step {at().step + 1} broke: <span class="text-foreground/80">{at().reason}</span>
            <span class="text-muted-foreground">
              {props.script.status === 'repairing' ? ' · finding a new route…' : ' · repair failed'}
            </span>
            <Show when={props.script.status === 'broken'}>
              <Tried message={props.message.id} steps={steps()} />
            </Show>
          </Line>
        )}
      </Match>
      <Match when={props.script.status === 'ready'}>
        <Button
          aria-label={`Show me message #${props.message.id} in its preview`}
          class={cn(
            row,
            'group/showme h-auto items-center justify-start text-muted-foreground transition-colors hover:bg-muted/40 disabled:cursor-default disabled:opacity-100 disabled:hover:bg-transparent data-disabled:opacity-100',
          )}
          data-showme-chip
          disabled={!playable() || playingHere()}
          onClick={() => void startReplay(props.conversation, props.message.id, props.script)}
          size={null}
          title={playable() ? undefined : 'The preview is not running'}
          variant={null}
        >
          <MousePointer2
            class={cn(
              'size-3 shrink-0 fill-current',
              playable() ? 'text-brand' : 'text-muted-foreground/60',
            )}
          />
          <span class="min-w-0 truncate">
            <span class="text-foreground/90 group-hover/showme:text-foreground group-disabled/showme:text-muted-foreground">
              {playingHere() ? 'Showing…' : 'Show me'}
            </span>
            {` · ${plural(steps().length, 'step')}`}
            {props.script.changed && ' · route changed'}
            {!playable() && ' · preview stopped'}
          </span>
        </Button>
      </Match>
    </Switch>
  )
}

export function ShowMeExtras(props: { message: Message }) {
  const branch = () =>
    typeof props.message.from === 'number' && props.message.to === 'user' && props.message.reply
      ? props.message.from
      : undefined
  const scripts = useDocOf(branch, ScriptsDoc)
  return (
    <Show when={branch() !== undefined && scripts()?.[props.message.id]}>
      {(script) => <Chip conversation={branch()!} message={props.message} script={script()} />}
    </Show>
  )
}
