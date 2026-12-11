import type { ConversationId, ToolSlot } from '@earendil-works/pi-durable'
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai'
import { ChevronRight } from '@lucide/solid'
import { cn } from 'cn'
import { createMemo, For, Show } from 'solid-js'

import { ToolStatusIcon } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { formatDuration, useNow, WorkNarrator } from '../sdk/hooks.ts'
import { Contribution, useProvided } from '../sdk/contribution.solid.tsx'
import { partKey, partsOf, summarizeWorkRun } from './compact.ts'
import type { BetweenGroup, CompactPart, WorkRun } from './compact.ts'
import { ContributionError } from './contribution-error.solid.tsx'
import { AssistantView, EntryView } from './entry.solid.tsx'
import { foldKey, readFold, writeFold } from './fold-state.ts'
import type { ToolResult } from './model.ts'

export type Row = CompactPart | (WorkRun & { key: string; prompt?: string })
export type Item = Row
export type Shown = Item | BetweenGroup<Item>

export const recedeRow =
  '-mt-1.5 opacity-45 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100'

export const itemParts = (item: Item) => partsOf(item)
export const itemKey = (item: Item) => ('work' in item ? item.key : partKey(item))
export const shownKey = (item: Shown) =>
  'between' in item ? `between:${itemKey(item.between[0])}` : itemKey(item)

const betweenEndpointKeys = (id: ConversationId | undefined, group: BetweenGroup<Item>) => {
  const parts = group.between.flatMap(itemParts)
  return parts.length
    ? [parts[0], parts.at(-1)!].map((part) => foldKey(id, `between:${partKey(part)}`))
    : [foldKey(id, shownKey(group))]
}
export const readBetween = (id: ConversationId | undefined, group: BetweenGroup<Item>) =>
  betweenEndpointKeys(id, group).some(readFold)
export const writeBetween = (
  id: ConversationId | undefined,
  group: BetweenGroup<Item>,
  open: boolean,
) => {
  for (const key of betweenEndpointKeys(id, group)) writeFold(key, open)
}

export function BetweenLine(props: {
  group: BetweenGroup<Item>
  open: boolean
  onOpen: () => void
  working: boolean
  summary: { extension: string; version: number; component: unknown } | undefined
}) {
  const flat = () => props.group.between
  const rows = createMemo(() =>
    flat().flatMap((row) => ('work' in row ? [] : [{ entry: row.entry, calls: shownCalls(row) }])),
  )
  const steps = () =>
    props.group.between.reduce((sum, row) => sum + ('work' in row ? row.steps : 0), 0)
  const entries = createMemo(() =>
    flat()
      .flatMap((row) => ('work' in row ? row.work : [row]))
      .map((part) => part.entry),
  )
  const fallback = () => <>{rows().length} updates</>
  return (
    <Button
      aria-expanded={props.open ? 'true' : 'false'}
      class="my-1 flex h-auto w-full min-w-0 justify-start gap-3 rounded-none p-0 font-mono text-[11px] font-normal text-muted-foreground/60 before:h-px before:w-6 before:shrink-0 before:bg-border/60 after:h-px after:flex-1 after:bg-border/60 hover:text-muted-foreground"
      data-between={rows().length}
      onClick={() => props.onOpen()}
      size={null}
      variant={null}
    >
      <span class="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
        <Show when={props.summary} fallback={fallback()}>
          {(summary) => (
            <Contribution
              fallback={(extension, error) => (
                <ContributionError error={error} extension={extension} inline>
                  {fallback()}
                </ContributionError>
              )}
              item={summary()}
              props={{
                get entries() {
                  return entries()
                },
                get rows() {
                  return rows()
                },
                get steps() {
                  return steps()
                },
                get working() {
                  return props.working
                },
              }}
            />
          )}
        </Show>
        <ChevronRight
          aria-hidden="true"
          class={cn('size-3 shrink-0 transition-transform', props.open && 'rotate-90')}
        />
      </span>
    </Button>
  )
}

export function shownCalls({ entry, blocks }: CompactPart): ToolCall[] {
  const message = entry.model?.[0]
  if (message?.role !== 'assistant') return []
  return message.content.flatMap((block, index) =>
    block.type === 'toolCall' && (!blocks || blocks.includes(index)) ? [block] : [],
  )
}

const noSlots = new Map<string, ToolSlot>()

export function WorkRow(props: {
  run: WorkRun
  runKey: string
  conversationId: ConversationId | undefined
  prompt?: string
  partial?: AssistantMessage
  working: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  results: Map<string, ToolResult>
  slots: Map<string, ToolSlot>
  busy: boolean
}) {
  const summary = createMemo(() =>
    summarizeWorkRun(
      props.run,
      props.partial,
      props.results,
      props.working ? props.slots : noSlots,
      props.working,
    ),
  )
  const now = useNow(1000, () => props.working)
  const elapsed = () => {
    const { startedAt, elapsedMs } = summary()
    return props.working && startedAt !== undefined ? Math.max(0, now() - startedAt) : elapsedMs
  }
  const narrative = useProvided(WorkNarrator, () => ({
    conversationId: props.conversationId!,
    runKey: props.runKey,
    working: props.conversationId !== undefined && props.working,
    prompt: props.prompt,
    steps: summary().steps,
    thinking: summary().thinking,
    phase: summary().phase,
  }))
  const counts = () =>
    [
      ...summary().counts.map((count) => count.label),
      ...(summary().more ? [`+${summary().more} more`] : []),
    ].join(' · ')
  return (
    <Collapsible
      class="group/work"
      onOpenChange={(open) => props.onOpenChange(open)}
      open={props.open}
    >
      <CollapsibleTrigger
        aria-label={`${props.open ? 'Hide' : 'Show'} work ${props.runKey === 'work-after:start' ? 'at start' : `after #${props.runKey.slice('work-after:'.length)}`}`}
        class="flex w-full min-w-0 items-center gap-1.5 text-left font-mono text-[11px] text-muted-foreground/70 hover:text-muted-foreground"
        data-ui="transcript-meta"
      >
        <span class="shrink-0">{props.working ? 'Working' : 'Worked'}</span>
        <Show when={counts()}>
          <span class="truncate">· {counts()}</span>
        </Show>
        <Show when={elapsed() !== undefined}>
          <span class="shrink-0 tabular-nums">· {formatDuration(elapsed()!)}</span>
        </Show>
        <Show when={!props.working && narrative()?.line}>
          <span class="truncate">· {narrative()?.line}</span>
        </Show>
        <ChevronRight
          aria-hidden="true"
          class="size-3 shrink-0 transition-transform group-data-open/work:rotate-90"
        />
      </CollapsibleTrigger>
      <Show when={props.working && !props.open}>
        <div
          class="mt-1 flex min-w-0 flex-col gap-1 border-l border-border/70 pl-3 font-mono text-[11px] text-muted-foreground"
          data-ui="live-work"
        >
          <Show when={summary().activeStep}>
            {(step) => (
              <div class="flex min-w-0 items-center gap-1.5">
                <ToolStatusIcon class="size-3 shrink-0" state={step().status} />
                <span class="shrink-0">{step().label}</span>
                <Show when={step().detail && step().detail !== step().label}>
                  <span class="truncate">{step().detail}</span>
                </Show>
              </div>
            )}
          </Show>
          <div class="flex min-w-0 items-center gap-2">
            <span class="shrink-0 rounded bg-muted px-1.5 py-0.5">{summary().phase}</span>
            <Show when={narrative()?.line}>
              <span class="truncate">{narrative()?.line}</span>
            </Show>
          </div>
        </div>
      </Show>
      <CollapsibleContent
        class="mt-3 flex flex-col gap-3 border-l border-border/70 pl-3"
        data-ui="transcript-steps"
      >
        <For each={props.run.work} keyed={partKey}>
          {(part) => (
            <div class="empty-row" data-entry-id={part().entry.id}>
              <EntryView
                blocks={part().blocks}
                busy={props.busy}
                entry={part().entry}
                results={props.results}
                slots={props.slots}
              />
            </div>
          )}
        </For>
        <Show when={props.working && props.partial}>
          {(message) => (
            <AssistantView
              busy
              message={message()}
              results={props.results}
              slots={props.slots}
              streaming
            />
          )}
        </Show>
      </CollapsibleContent>
    </Collapsible>
  )
}
