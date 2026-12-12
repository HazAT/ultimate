import { Hourglass, LoaderCircle, RotateCw, TriangleAlert, Zap } from '@lucide/solid'
import { For, Match, Show, Switch, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  bundle,
  cn,
  formatDuration,
  switchConversation,
  useNow,
  useRestart,
  useSystem,
} from '@/sdk/solid'
import type { SystemInfo } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'

const switching = (id?: string) => Boolean(id && bundle && id !== bundle)
const warningHeader = 'border-b border-border/70 px-3 py-2 text-[0.7188rem] text-muted-foreground'
const warningDetail =
  'max-h-80 overflow-auto px-3 py-2 text-[0.7188rem] leading-[1.55] whitespace-pre-wrap text-error'

type Draining = NonNullable<SystemInfo['draining']>

const taskCount = (count: number) => (count === 1 ? 'task' : 'tasks')

function DrainingPopup(props: { draining: Draining; restart: ReturnType<typeof useRestart> }) {
  const now = useNow(1000)
  const tasks = () => props.draining.tasks
  return (
    <>
      <div class="flex items-baseline justify-between gap-3 border-b border-border/70 px-3 py-2">
        <span class="section-label">Restarting</span>
        <span class="text-[0.7188rem] text-muted-foreground/70 tabular-nums">
          draining {formatDuration(Math.max(0, now() - props.draining.since))}
        </span>
      </div>
      <div class="space-y-2 px-3 py-2 text-[0.7188rem] leading-[1.55]">
        <div>
          <Show when={props.draining.reason}>
            {(reason) => <span class="text-warning">{reason()}: </span>}
          </Show>
          <span class="text-muted-foreground">
            {tasks().length > 0
              ? `waiting for ${tasks().length} running ${taskCount(tasks().length)} to finish their step before restarting; nothing new starts.`
              : 'no steps left running; restarting now.'}
          </span>
        </div>
        <Show when={tasks().length > 0}>
          <ul class="space-y-1" data-draining-tasks>
            <For each={tasks()} keyed={(task) => task.task}>
              {(task) => (
                <li class="flex min-w-0 items-center gap-2">
                  <Button
                    class="min-w-0 flex-1 justify-start text-left font-[family-name:inherit] text-[length:inherit] leading-[inherit] font-normal hover:underline"
                    onClick={() => switchConversation(task().conversationId)}
                    size={null}
                    variant={null}
                  >
                    <ConversationRef id={task().conversationId} title={task().title} />
                  </Button>
                  <span class="max-w-[40%] shrink-0 truncate text-muted-foreground">
                    {task().what}
                  </span>
                  <Show when={task().startedAt !== undefined}>
                    <span class="w-14 shrink-0 text-right text-muted-foreground/70 tabular-nums">
                      {formatDuration(Math.max(0, now() - task().startedAt!))}
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={props.restart.error()}>
          {(message) => <div class="break-words text-error">{message()}</div>}
        </Show>
      </div>
      <div class="flex items-center justify-between gap-3 border-t border-border/70 px-3 py-1.5">
        <span class="text-[0.6875rem] text-muted-foreground/70">
          Running steps are interrupted.
        </span>
        <Button
          class="h-7 shrink-0 font-sans text-[0.75rem]"
          data-agent-confirm="Skips waiting for running tasks and restarts Ultimate immediately."
          disabled={props.restart.forcing()}
          onClick={props.restart.force}
          size="sm"
          variant="outline"
        >
          {props.restart.forcing() ? 'Restarting…' : 'Restart anyway'}
        </Button>
      </div>
    </>
  )
}

export function CoreStale() {
  const system = useSystem()
  const restart = useRestart()
  return (
    <Switch>
      <Match when={system()?.draining}>
        {(draining) => (
          <Popover>
            <StatusPopoverTrigger
              aria-label="Restart waiting for running tasks"
              class="text-warning hover:text-warning data-open:text-warning"
              data-draining={draining().tasks.length}
            >
              <Hourglass class="size-3" />
              <span>
                Draining…
                <Show when={draining().tasks.length > 0}>
                  {' '}
                  <span class="tabular-nums">{draining().tasks.length}</span>
                  <span class="max-md:hidden"> {taskCount(draining().tasks.length)}</span>
                </Show>
              </span>
            </StatusPopoverTrigger>
            <PopoverContent
              align="end"
              class="w-[24rem] max-w-[calc(100vw-1rem)] p-0 font-mono"
              side="top"
            >
              <DrainingPopup draining={draining()} restart={restart} />
            </PopoverContent>
          </Popover>
        )}
      </Match>
      <Match when={restart.error()}>
        <Popover onOpenChange={(open) => void (!open && restart.clear())}>
          <StatusPopoverTrigger class="text-error hover:text-error data-open:text-error">
            <TriangleAlert class="size-3" />
            restart failed
          </StatusPopoverTrigger>
          <PopoverContent align="end" class="w-[32rem] p-0 font-mono" side="top">
            <div class={warningHeader}>The shared Ultimate host restart did not take.</div>
            <pre class={warningDetail}>{restart.error()}</pre>
            <div class="flex justify-end gap-2 border-t border-border/70 px-3 py-2">
              <Button class="h-7 text-[0.75rem]" onClick={restart.clear} size="sm" variant="ghost">
                Dismiss
              </Button>
              <Button
                class="h-7 text-[0.75rem]"
                data-agent-confirm="Restarts the shared Ultimate host."
                onClick={restart.run}
                size="sm"
                variant="outline"
              >
                Try again
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </Match>
      <Match when={system()?.code.coreStale || restart.busy()}>
        <Tooltip>
          <TooltipTrigger
            render={(trigger) => (
              <Button
                {...trigger}
                class={cn(
                  '-mx-1 flex gap-1.5 rounded-sm px-1 font-[family-name:inherit] text-[length:inherit] leading-[inherit] font-normal transition-colors data-disabled:opacity-100',
                  restart.busy() ? 'text-brand' : 'text-warning hover:bg-accent',
                )}
                data-agent-confirm="Restarts the shared Ultimate host."
                disabled={restart.busy()}
                focusableWhenDisabled
                onClick={restart.run}
                size={null}
                variant={null}
              />
            )}
          >
            <RotateCw class={cn('size-3', restart.busy() && 'animate-spin')} />
            {restart.pending() !== undefined ? (
              `swapping to gen ${restart.pending()}…`
            ) : restart.busy() ? (
              'checking…'
            ) : (
              <span>
                <span class="max-md:hidden">core changed · </span>restart
              </span>
            )}
          </TooltipTrigger>
          <TooltipContent class="max-w-80 font-mono text-[0.6875rem]" side="top">
            server/ or shared/ changed since generation {system()?.process.generation} booted.
            Restart type-checks and boots a new core next to this one; if it fails, this one keeps
            serving.
          </TooltipContent>
        </Tooltip>
      </Match>
    </Switch>
  )
}

export function Rebuild() {
  const system = useSystem()
  const web = () => system()?.web
  const building = createMemo(() => web()?.building === true)
  const error = () => web()?.error
  const left = () => web()?.left
  const since = createMemo(() => (building() ? Date.now() : 0))
  const now = useNow(1000, building)
  return (
    <Switch>
      <Match when={switching(web()?.id)}>
        <span class="flex items-center gap-1.5 text-brand">
          <Zap class="size-3" />
          ready · switching
        </span>
      </Match>
      <Match when={building()}>
        <span class="flex items-center gap-1.5 text-muted-foreground">
          <LoaderCircle class="size-3 animate-spin" />
          building… {Math.max(0, Math.floor((now() - since()) / 1000))}s
        </span>
      </Match>
      <Match when={error() || left()}>
        <Popover>
          <StatusPopoverTrigger
            class={
              error()
                ? 'text-error hover:text-error data-open:text-error'
                : 'text-warning hover:text-warning data-open:text-warning'
            }
          >
            <TriangleAlert class="size-3" />
            {error()
              ? 'build failed'
              : `${left()?.length} ${left()?.length === 1 ? 'facet' : 'facets'} left out`}
          </StatusPopoverTrigger>
          <PopoverContent
            align="end"
            class="w-[32rem] max-w-[calc(100vw-2rem)] p-0 font-mono"
            side="top"
          >
            <div class={warningHeader}>
              {error()
                ? 'The web UI did not build; this page keeps the previous bundle.'
                : 'Left out of the web bundle; their cards show the error until a save fixes them.'}
            </div>
            <pre class={warningDetail}>
              {error() ??
                left()
                  ?.map((entry) => `${entry.file}\n${entry.error}`)
                  .join('\n\n')}
            </pre>
          </PopoverContent>
        </Popover>
      </Match>
    </Switch>
  )
}
