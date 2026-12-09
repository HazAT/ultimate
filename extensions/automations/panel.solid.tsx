import { Trash2 } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { api, errorMessage, formatAgo, formatDuration, useNow } from '@/sdk/solid'
import { DeleteAction, PauseAction, ResumeAction } from './refs.ts'
import type { AutomationListItem } from './refs.ts'
import { useList } from './settings.solid.tsx'

export function AutomationsPanel() {
  const list = useList()
  const now = useNow(15_000)
  const paused = () => list.data()?.filter((a) => !a.enabled).length ?? 0
  const act = async (work: Promise<unknown>) => {
    await work
    await list.refetch()
  }
  const when = (a: AutomationListItem) =>
    [
      a.enabled && a.nextAt !== undefined
        ? `next in ${formatDuration(Math.max(0, a.nextAt - now()))}`
        : undefined,
      a.lastFireAt === undefined ? undefined : `last ${formatAgo(a.lastFireAt, now())} ago`,
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <div class="py-2" data-automations-panel>
      <div class="flex items-center gap-2 px-3 pb-1 section-label">
        Automations
        <span class="ml-auto text-muted-foreground/70">
          {list.data()?.length ?? ''}
          {paused() > 0 && ` · ${paused()} paused`}
        </span>
      </div>
      <Show when={list.error()}>
        {(error) => <p class="px-3 font-mono text-[11.5px] text-error">{errorMessage(error())}</p>}
      </Show>
      <Show
        when={list.data()?.length}
        fallback={
          <p class="px-3 py-6 text-center font-mono text-[11.5px] text-muted-foreground/70">
            none · agents create them with the automation tool
          </p>
        }
      >
        <ul aria-label="Automations" class="flex flex-col">
          <For each={list.data()} keyed={(a) => a.id}>
            {(a) => (
              <li
                aria-label={`${a().name} (${a().id})`}
                class="group/automation flex items-center gap-2 px-3 py-1.5 hover:bg-muted/40"
                data-automation={a().id}
              >
                <div class="min-w-0 flex-1">
                  <p
                    class="truncate text-[12.5px] text-foreground/90 data-[off]:text-muted-foreground"
                    data-off={!a().enabled || undefined}
                    title={a().id}
                  >
                    {a().name}
                  </p>
                  <p
                    class="truncate font-mono text-[10.5px] text-muted-foreground"
                    title={a().trigger}
                  >
                    {a().trigger}
                  </p>
                  <Show when={when(a())}>
                    {(text) => (
                      <p class="truncate font-mono text-[10.5px] text-muted-foreground/60">
                        {text()}
                      </p>
                    )}
                  </Show>
                </div>
                <Button
                  aria-label={`Delete ${a().name} (${a().id})`}
                  class="invisible size-6 text-muted-foreground group-focus-within/automation:visible group-hover/automation:visible pointer-coarse:visible hover:text-error"
                  data-agent-confirm={`Deletes ${a().name}`}
                  onClick={() => act(api.action(DeleteAction, { id: a().id }))}
                  size="icon"
                  variant="ghost"
                >
                  <Trash2 class="size-3.5" />
                </Button>
                <Switch
                  aria-label={`Enable ${a().name} (${a().id})`}
                  bind={[
                    () => a().enabled,
                    (on) => void act(api.action(on ? ResumeAction : PauseAction, { id: a().id })),
                  ]}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
