import { ChevronRight } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  cn,
  formatAgo,
  ROOT,
  showSurface,
  useConversationsById,
  useDocOf,
  useNow,
  useSurface,
} from '@/sdk/solid'
import { accentOf, useOpenArea, useOpenTopic } from './area.solid.tsx'
import { boardOf, movedThisWeek } from './board.web.ts'
import { KindIcon } from './kind.solid.tsx'
import { TopicsDoc } from './refs.ts'

const SHOWN = 6

export function SidebarAreas() {
  const state = useDocOf(() => ROOT, TopicsDoc)
  const now = useNow(60_000)
  const surface = useSurface()
  const [open, setOpen] = useOpenTopic()
  const openArea = useOpenArea()
  const conversations = useConversationsById()
  const live = createMemo(() =>
    Object.values(state()?.topics ?? {})
      .filter((topic) => !topic.archived)
      .toSorted((a, b) => b.movedAt - a.movedAt || a.id.localeCompare(b.id)),
  )
  const total = () => boardOf(state(), now()).total
  const onBoard = () => surface() === 'topics' && open() === null
  return (
    <Show when={total() > 0}>
      <div class="flex min-w-0 flex-col pt-0.5" data-sidebar-areas>
        <For each={live().slice(0, SHOWN)} keyed={(topic) => topic.id}>
          {(topic) => {
            const current = () => surface() === 'topics' && open() === topic().id
            const busy = () => conversations().get(topic().thread)?.busy
            return (
              <Button
                aria-current={current() ? 'true' : undefined}
                aria-label={`Open area ${topic().name}`}
                class={cn(
                  'mx-2 flex h-6 w-[calc(100%-1rem)] min-w-0 items-center gap-1.5 rounded-md pr-2 pl-9 text-left font-normal hover:bg-sidebar-accent/50 focus-visible:ring-1',
                  current() && 'bg-sidebar-accent',
                )}
                data-sidebar-area={topic().id}
                onClick={() => openArea(topic().id)}
                size={null}
                variant={null}
              >
                <KindIcon class="text-muted-foreground/70" kind={topic().kind} />
                <span
                  class={cn(
                    'min-w-0 flex-1 truncate font-sans text-[0.75rem]',
                    current() ? 'text-foreground' : 'text-foreground/75',
                  )}
                >
                  {topic().name}
                </span>
                <Show
                  when={busy()}
                  fallback={
                    <span
                      class={cn(
                        'shrink-0 font-mono text-[0.625rem]',
                        movedThisWeek(topic(), now())
                          ? accentOf(topic(), '').text
                          : 'text-muted-foreground/50',
                      )}
                    >
                      {formatAgo(topic().movedAt, now())}
                    </span>
                  }
                >
                  <Shimmer class="shrink-0 font-mono text-[0.625rem]">working</Shimmer>
                </Show>
              </Button>
            )
          }}
        </For>
        <Button
          aria-current={onBoard() ? 'true' : undefined}
          aria-label="Open the areas board"
          class={cn(
            'mx-2 flex h-6 w-[calc(100%-1rem)] items-center gap-1 rounded-md pr-2 pl-9 text-left font-mono text-[0.625rem] font-normal text-muted-foreground/70 hover:bg-sidebar-accent/50 hover:text-foreground focus-visible:ring-1',
            onBoard() && 'bg-sidebar-accent text-foreground',
          )}
          data-sidebar-board
          onClick={() => {
            setOpen(null)
            showSurface('topics')
          }}
          size={null}
          variant={null}
        >
          <Show when={total() > SHOWN} fallback="all areas">
            all {total()} areas
          </Show>
          <ChevronRight aria-hidden="true" class="size-3" />
        </Button>
      </div>
    </Show>
  )
}
