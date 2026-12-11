import type { ConversationId } from '@earendil-works/pi-durable'
import { LoaderCircle, MousePointer2 } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, plural, useDocOf, useExternal } from '@/sdk/solid'
import { onPreviewsChange, previews } from '../instance/ui.solid.tsx'
import type { Message } from '../messages/refs.ts'
import { runningPreviewOf, walkthroughHref } from './player.solid.tsx'
import { ScriptsDoc } from './refs.ts'
import type { ShowMeScript } from './refs.ts'

const row =
  'flex w-full items-start gap-2 border-t border-border/60 px-3 py-2 text-left font-mono text-[0.6875rem] font-normal whitespace-normal'

function Line(props: { icon: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={cn(row, props.class)} data-showme-chip>
      <span class="flex h-4 shrink-0 items-center">{props.icon}</span>
      <span class="min-w-0 flex-1 leading-4">{props.children}</span>
    </div>
  )
}

function Chip(props: { conversation: ConversationId; message: Message; script: ShowMeScript }) {
  const known = useExternal(previews, onPreviewsChange)
  const steps = () => props.script.steps ?? []
  const playable = () => runningPreviewOf(known(), props.conversation, props.script)
  return (
    <Switch>
      <Match when={props.script.status === 'recording' || props.script.status === 'repairing'}>
        <Line
          class="text-muted-foreground"
          icon={<LoaderCircle class="size-3 motion-safe:animate-spin" />}
        >
          {props.script.status === 'repairing'
            ? 'ShowMe is repairing the walkthrough and checks it before showing it…'
            : 'ShowMe is preparing a walkthrough and checks it before showing it…'}
        </Line>
      </Match>
      <Match when={props.script.status === 'reported'}>
        <Line class="text-muted-foreground" icon={<MousePointer2 class="size-3" />}>
          ShowMe sent the branch what did not work; the walkthrough comes once it is fixed.
        </Line>
      </Match>
      <Match when={props.script.status === 'ready'}>
        <Button
          aria-label={`Show me message #${props.message.id} in its preview`}
          class={cn(
            row,
            'group/showme h-auto items-center justify-start text-muted-foreground transition-colors hover:bg-muted/40 disabled:cursor-default disabled:opacity-100 disabled:hover:bg-transparent data-disabled:opacity-100',
          )}
          data-showme-chip
          disabled={!playable()}
          onClick={() =>
            void window.open(walkthroughHref(props.conversation, props.message.id), '_blank')
          }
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
              Show me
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
