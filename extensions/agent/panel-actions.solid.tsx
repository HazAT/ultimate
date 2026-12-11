import { Ellipsis } from '@lucide/solid'
import { For, Show } from 'solid-js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { cn, openPanel, usePanels, useStore, useViewport, ContributedIcon } from '@/sdk/solid'

const action =
  'flex size-7 items-center justify-center rounded-md p-0 font-normal transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring'

export function PanelActions() {
  const { open, active, tabs } = usePanels()
  const surface = useStore((state) => state.ui.surface?.id ?? 'agent')
  const viewport = useViewport()
  return (
    <Show when={viewport() === 'tablet' && surface() === 'agent' && tabs().length > 0}>
      <nav class="flex items-center gap-0.5">
        <DropdownMenu modal={false} onAction={(id) => openPanel(id)}>
          <DropdownMenuTrigger
            aria-label="More panels"
            class={cn(
              action,
              'data-open:bg-accent data-open:text-foreground',
              open() && active() && 'bg-accent text-foreground',
            )}
          >
            <Ellipsis aria-hidden="true" class="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="min-w-44">
            <For each={tabs()} keyed={(panel) => `${panel.extension}:${panel.id}`}>
              {(panel) => (
                <DropdownMenuItem class="gap-2 py-1.5 font-mono text-[0.75rem]" value={panel().id}>
                  <Show when={panel().icon}>
                    {(icon) => <ContributedIcon class="size-3.5" icon={icon()} />}
                  </Show>
                  {panel().title}
                </DropdownMenuItem>
              )}
            </For>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
    </Show>
  )
}
