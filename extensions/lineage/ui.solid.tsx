/**
 * Lineage for other extensions' browser code: the branch event, the project memory and its Settings section.
 */
import { Brain } from '@lucide/solid'
import { omit } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, useUiState } from '@/sdk/solid'
import { openSettings } from '../settings/ui.solid.tsx'
import { MEMORY_FOCUS, MEMORY_SECTION, memoryChipClass } from './memory-chip.web.ts'

/**
 * `MEMORY_SECTION` is the id of the Memory section of the Settings page (the project memory, grouped by kind);
 * `MEMORY_FOCUS` the UI state key of the memory it shows unfolded and scrolled into view.
 */
export { MEMORY_FOCUS, MEMORY_SECTION } from './memory-chip.web.ts'
export { Branched, MemoryDoc } from './refs.ts'
export type { MemoryItem } from './refs.ts'
/**
 * The "forked from" row a fork's transcript starts with: `source` names the conversation it forked, `at` the time of
 * the fork point, `fresh` when it starts from a handoff instead of the history, `thread` when it is a thread of `source`;
 * the source button carries `label` and `title`.
 */
export { ForkLine } from './fork-line.solid.tsx'
/**
 * A coordinator branch's start, read from its loaded transcript: the reset it starts with, the brief it got as its
 * first input, its first system prompt and first answer; undefined for any other conversation or fork. With `thread`,
 * a thread's start instead: its `threads.start` entry as `reset`, its first `pi.user` entry as `brief`, the system
 * prompt it runs with (its own first, else the source's latest), its first answer, and `inherited`, the source's last
 * answer before the fork; undefined until both entries are loaded.
 */
export { handoffOf } from './handoff.web.ts'
export type { Handoff } from './handoff.web.ts'

/** Opens Settings at its Memory section, on memory `slug` unfolded when given. */
export function useOpenMemory() {
  const [, setFocus] = useUiState<string | null>(MEMORY_FOCUS, null)
  return (slug?: string) => {
    if (slug) setFocus(slug)
    openSettings(MEMORY_SECTION)
  }
}

/**
 * Memory `slug` as a small pill that opens it in Settings → Memory; `name` is its agent name, `title` its hover text,
 * and `data-*` attributes pass through to the button.
 */
export function MemoryChip(
  props: { slug: string; name: string; title?: string; class?: string } & {
    [data: `data-${string}`]: string
  },
) {
  const openMemory = useOpenMemory()
  const data = omit(props, 'slug', 'name', 'title', 'class')
  return (
    <Button
      {...data}
      aria-label={props.name}
      class={cn(memoryChipClass, 'justify-start font-normal', props.class)}
      data-memory-chip={props.slug}
      onClick={() => openMemory(props.slug)}
      size={null}
      title={props.title ?? `Open ${props.slug} in Settings → Memory`}
      variant={null}
    >
      <Brain class="size-3 shrink-0 text-brand" />
      <span class="truncate">{props.slug}</span>
    </Button>
  )
}
