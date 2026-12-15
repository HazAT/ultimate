import { ChevronRight, NotebookPen, ScrollText } from '@lucide/solid'
import { createSignal, For } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, formatAgo, renderEntry, useNow } from '@/sdk/solid'
import { CatchUpEntry, HandoffAskEntry } from './refs.ts'
import type { CatchUp } from './refs.ts'

const SECTIONS = [
  ['here', 'this topic'],
  ['elsewhere', 'elsewhere'],
  ['open', 'still open'],
] as const

export function CatchUpSections(props: { note: CatchUp; class?: string }) {
  return (
    <dl
      class={cn(
        'grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5 text-[0.8125rem] leading-relaxed max-sm:grid-cols-[4.5rem_1fr] max-sm:gap-x-2 max-sm:text-[0.75rem]',
        props.class,
      )}
    >
      <For each={SECTIONS}>
        {([key, label]) => (
          <>
            <dt class="pt-0.5 font-mono text-[0.6563rem] text-muted-foreground/70">{label}</dt>
            <dd class="min-w-0 text-foreground/85" data-catchup-section={key}>
              {props.note[key]}
            </dd>
          </>
        )}
      </For>
    </dl>
  )
}

const line =
  'flex w-full min-w-0 items-center gap-1.5 font-mono text-[0.6875rem] font-normal text-muted-foreground/70'

export const CatchUpRow = renderEntry(CatchUpEntry, function TopicCatchUpRow(props) {
  const [open, setOpen] = createSignal(false)
  const now = useNow(60_000)
  return (
    <Collapsible bind={[open, setOpen]} class="min-w-0" data-topic-catchup={props.entry.id}>
      <CollapsibleTrigger
        aria-label={`Catch-up note at entry ${props.entry.id}`}
        class={cn(line, 'group/catchup outline-none hover:text-muted-foreground')}
        data-ui="transcript-meta"
      >
        <NotebookPen aria-hidden="true" class="size-3 shrink-0 text-brand" />
        <span class="shrink-0">catch-up read</span>
        <span class="shrink-0 text-muted-foreground/50">
          · written {formatAgo(props.entry.data.at, now(), { ago: true })}
        </span>
        <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/catchup:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <CatchUpSections class="mt-2 border-l border-border/70 pl-3" note={props.entry.data} />
      </CollapsibleContent>
    </Collapsible>
  )
})

export const HandoffAskRow = renderEntry(HandoffAskEntry, function TopicHandoffAskRow(props) {
  return (
    <div
      class={line}
      data-topic-handoff-ask={props.entry.id}
      data-ui="transcript-meta"
      title="This thread was asked to write its own handoff for the topic, replacing its inherited history"
    >
      <ScrollText aria-hidden="true" class="size-3 shrink-0 text-brand" />
      <span class="min-w-0 truncate">asked to write its own handoff for this topic</span>
    </div>
  )
})
