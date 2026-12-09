import { Trash2 } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { ROOT, api, errorMessage, formatDuration, keepLast, useAction, useNow } from '@/sdk/solid'
import { DeleteAction, ListAction, PauseAction, ResumeAction } from './refs.ts'
import type { AutomationListItem } from './refs.ts'

export function AutomationsPanel() {
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: 15_000,
    focus: true,
  })
  const now = useNow(15_000)
  const act = async (work: Promise<unknown>) => {
    await work
    await list.refetch()
  }
  const next = (a: AutomationListItem) =>
    a.enabled && a.nextAt !== undefined
      ? ` · next in ${formatDuration(Math.max(0, a.nextAt - now()))}`
      : ''
  return (
    <div class="pb-4">
      <p class="section-label px-3 pt-2 pb-1.5">Automations</p>
      <Show when={list.error()}>
        {(error) => <p class="px-3 font-mono text-[11.5px] text-error">{errorMessage(error())}</p>}
      </Show>
      <Show
        when={list.data()?.length}
        fallback={
          <p class="px-3 py-2 text-[12.5px] text-muted-foreground">
            Nothing yet. Agents create automations with the `automation` tool.
          </p>
        }
      >
        <ul aria-label="Automations" class="border-t border-border/50">
          <For each={list.data()} keyed={(a) => a.id}>
            {(a) => (
              <li
                aria-label={`${a().name} (${a().id})`}
                class="flex items-center gap-3 border-b border-border/50 px-3 py-2"
                data-automation={a().id}
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate text-[13px] text-foreground">
                    {a().name}
                    <span class="ml-1.5 font-mono text-[10.5px] text-muted-foreground/60">
                      {a().id}
                    </span>
                  </p>
                  <p class="truncate font-mono text-[11px] text-muted-foreground">
                    {a().trigger}
                    {next(a())}
                  </p>
                </div>
                <Switch
                  aria-label={`Enable ${a().name} (${a().id})`}
                  bind={[
                    () => a().enabled,
                    (on) => void act(api.action(on ? ResumeAction : PauseAction, { id: a().id })),
                  ]}
                />
                <Button
                  aria-label={`Delete ${a().name} (${a().id})`}
                  class="size-6 text-muted-foreground hover:text-error"
                  data-agent-confirm={`Deletes ${a().name}`}
                  onClick={() => act(api.action(DeleteAction, { id: a().id }))}
                  size="icon"
                  variant="ghost"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
