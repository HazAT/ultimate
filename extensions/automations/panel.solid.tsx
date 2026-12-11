import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { api, errorMessage, formatAgo, formatDuration, notify, useNow } from '@/sdk/solid'
import { PauseAction, ResumeAction } from './refs.ts'
import type { AutomationListItem } from './refs.ts'
import { useAutomations, useOpenAutomation } from './ui.solid.tsx'

export function AutomationsPanel() {
  const list = useAutomations()
  const openAutomation = useOpenAutomation()
  const now = useNow(15_000)
  const paused = () => list.data()?.filter((a) => !a.enabled).length ?? 0
  const when = (a: AutomationListItem) =>
    [
      a.enabled && a.nextAt !== undefined
        ? `next in ${formatDuration(Math.max(0, a.nextAt - now()))}`
        : undefined,
      a.lastFireAt === undefined
        ? undefined
        : `last ${formatAgo(a.lastFireAt, now(), { ago: true })}`,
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
        {(error) => (
          <p class="px-3 font-mono text-[0.7188rem] text-error">{errorMessage(error())}</p>
        )}
      </Show>
      <Show
        when={list.data()?.length}
        fallback={
          <p class="px-3 py-6 text-center font-mono text-[0.7188rem] text-muted-foreground/70">
            none · agents create them with the automation tool
          </p>
        }
      >
        <ul aria-label="Automations" class="flex flex-col">
          <For each={list.data()} keyed={(a) => a.id}>
            {(a) => (
              <li
                class="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/40"
                data-automation={a().id}
              >
                <Button
                  aria-label={`Open automation ${a().name} (${a().id})`}
                  class="h-auto min-w-0 flex-1 flex-col items-stretch text-left font-normal"
                  onClick={() => openAutomation(a().id)}
                  size={null}
                  variant={null}
                >
                  <span
                    class="truncate text-[0.7813rem] text-foreground/90 data-[off]:text-muted-foreground"
                    data-off={!a().enabled || undefined}
                  >
                    {a().name}
                  </span>
                  <span class="truncate font-mono text-[0.6563rem] text-muted-foreground">
                    {a().trigger}
                  </span>
                  <Show when={when(a())}>
                    {(text) => (
                      <span class="truncate font-mono text-[0.6563rem] text-muted-foreground/60">
                        {text()}
                      </span>
                    )}
                  </Show>
                </Button>
                <Switch
                  aria-label={`Enable ${a().name} (${a().id})`}
                  bind={[
                    () => a().enabled,
                    (on) =>
                      void api
                        .action(on ? ResumeAction : PauseAction, { id: a().id })
                        .catch((error: unknown) =>
                          notify({ level: 'error', message: errorMessage(error) }),
                        )
                        .then(() => list.refetch()),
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
