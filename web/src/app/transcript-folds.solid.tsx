import type { ConversationId, ToolSlot } from '@earendil-works/pi-durable'
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai'
import { ChevronRight } from '@lucide/solid'
import { cn } from 'cn'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'

import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { ToolStatusIcon } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { deadline } from '../../../lib/timers.shared.ts'
import { formatDuration, toolLine, useExtensions, useNow, WorkNarrator } from '../sdk/hooks.ts'
import { Contribution, useProvided } from '../sdk/contribution.solid.tsx'
import { partKey, partsOf, summarizeWorkRun } from './compact.ts'
import type { ActiveStep, BetweenGroup, CompactPart, WorkRun } from './compact.ts'
import { ContributionError } from './contribution-error.solid.tsx'
import { AssistantView, EntryView } from './entry.solid.tsx'
import { foldKey, readFold, writeFold } from './fold-state.ts'
import type { ToolResult } from './model.ts'
import { reducedMotion } from './transcript-scroll.ts'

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
const tuckMs = 220

type SlotStep = { key: string; step?: ActiveStep; done?: boolean }
type Slot = SlotStep & { previous?: SlotStep }

function StepLine(props: { step?: ActiveStep; done?: boolean }) {
  const extensions = useExtensions()
  const line = createMemo(() => {
    const name = props.step?.toolCall?.name
    return name ? toolLine(extensions(), name) : undefined
  })
  const plain = () => (
    <>
      <span class="text-muted-foreground">{props.step?.label}</span>
      <Show when={props.step?.detail !== props.step?.label}> {props.step?.detail}</Show>
    </>
  )
  return (
    <Show when={props.step} fallback={<Shimmer class="leading-none">starting…</Shimmer>}>
      {(step) => (
        <>
          <ToolStatusIcon
            aria-hidden="true"
            class="size-3"
            state={props.done ? 'done' : step().status}
          />
          <Show
            when={step().kind === 'tool'}
            fallback={
              <span class="min-w-0 truncate italic">
                {step().detail || (props.done ? 'reasoned' : 'reasoning…')}
              </span>
            }
          >
            <span class="min-w-0 truncate">
              <Show when={step().toolCall} fallback={plain()}>
                {(call) => (
                  <Show when={line()} fallback={plain()}>
                    {(item) => (
                      <Contribution
                        fallback={(extension, error) => (
                          <ContributionError error={error} extension={extension} inline>
                            {plain()}
                          </ContributionError>
                        )}
                        item={item()}
                        props={{
                          get call() {
                            return call()
                          },
                        }}
                      />
                    )}
                  </Show>
                )}
              </Show>
            </span>
          </Show>
        </>
      )}
    </Show>
  )
}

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
  const slot = createMemo<Slot>((previous) => {
    if (!props.working && previous) return previous
    const step = summary().activeStep
    if (!step && previous?.step) return { ...previous, done: true }
    const key = step?.id ?? 'idle'
    if (previous?.key === key) return { key, step, previous: previous.previous }
    return {
      key,
      step,
      previous: previous && { ...previous, previous: undefined },
    }
  })
  const phase = createMemo<string>((previous) =>
    props.working ? (summary().activeStep?.phase ?? 'Thinking') : (previous ?? summary().phase),
  )
  const [tucking, setTucking] = createSignal(false)
  const working = createMemo(() => props.working)
  createEffect(working, (still, was) => {
    if (still) {
      setTucking(false)
      return undefined
    }
    if (!was || reducedMotion()) return undefined
    setTucking(true)
    return deadline(tuckMs, () => setTucking(false))
  })
  const live = () => props.working || tucking()
  const where = () =>
    props.runKey === 'work-after:start'
      ? 'at start'
      : `after #${props.runKey.slice('work-after:'.length)}`
  return (
    <Collapsible
      class="group/work @container"
      onOpenChange={(open) => props.onOpenChange(open)}
      open={props.open}
    >
      <CollapsibleTrigger
        aria-label={`${props.open ? 'Hide' : 'Show'} work ${where()}`}
        class="group/meta flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-sm text-left font-mono text-[11px] text-muted-foreground/70 transition-colors hover:text-muted-foreground focus-visible:text-muted-foreground"
        data-ui="transcript-meta"
      >
        <span class="relative flex size-3 shrink-0 items-center justify-center">
          <Show when={props.working && !props.open}>
            <span class="size-1.5 animate-pulse-dot rounded-full bg-brand transition-opacity group-hover/meta:opacity-0" />
          </Show>
          <ChevronRight
            aria-hidden="true"
            class={cn(
              'absolute size-3 transition-[transform,opacity] duration-200 group-data-open/work:rotate-90',
              props.working && !props.open && 'opacity-0 group-hover/meta:opacity-100',
            )}
          />
        </span>
        <span class="flex max-w-[calc(100%-18px)] min-w-0 shrink items-center gap-1.5">
          <Show when={props.working} fallback={<span class="shrink-0">Worked</span>}>
            <Shimmer class="shrink-0 leading-none">Working</Shimmer>
          </Show>
          <span class="min-w-0 truncate">
            <For each={summary().counts} keyed={(count) => count.category}>
              {(count) => (
                <>
                  <span class="text-muted-foreground/40"> · </span>
                  <Show when={count().count} keyed>
                    {(n) => (
                      <span
                        class={cn('inline-block', props.working && 'animate-tick')}
                        data-count={n}
                      >
                        {count().label}
                      </span>
                    )}
                  </Show>
                </>
              )}
            </For>
            <Show when={summary().more}>
              <span class="text-muted-foreground/40"> · </span>+{summary().more} more
            </Show>
          </span>
          <Show when={elapsed() !== undefined}>
            <span class="shrink-0 text-muted-foreground/50 tabular-nums">
              {formatDuration(elapsed()!)}
            </span>
          </Show>
        </span>
        <Show when={!live() && narrative()?.line}>
          {(line) => (
            <span class="min-w-0 basis-full truncate pl-[18px] font-sans text-[12.5px] text-foreground/75 transition-colors group-hover/meta:text-foreground/90 @lg:flex-1 @lg:basis-0 @lg:pl-2">
              {line()}
            </span>
          )}
        </Show>
      </CollapsibleTrigger>
      <CollapsibleContent
        class="mt-3 ml-[5px] flex flex-col gap-3 border-l border-border/70 pl-3"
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
      <Show when={live()}>
        <div
          class={cn('grid grid-rows-[1fr]', tucking() && 'animate-tuck')}
          data-tucking={tucking() ? '' : undefined}
          data-ui="live-work"
        >
          <div
            class={cn(
              'ml-[5px] flex min-h-0 flex-col overflow-hidden',
              props.open ? 'mt-2' : 'mt-1',
            )}
          >
            <Show when={!props.open}>
              <div class="border-l border-border/70 pl-3 font-mono text-[11px] leading-[18px] text-muted-foreground/65">
                <div class="relative h-[18px] overflow-hidden">
                  <Show when={slot().previous} keyed>
                    {(previous) => (
                      <div
                        aria-hidden="true"
                        class="absolute inset-0 flex min-w-0 animate-step-out items-center gap-1.5 motion-reduce:hidden"
                      >
                        <StepLine done step={previous.step} />
                      </div>
                    )}
                  </Show>
                  <Show when={slot().key} keyed>
                    {(key) => (
                      <div
                        class="absolute inset-0 flex min-w-0 animate-step-in items-center gap-1.5"
                        data-step={key}
                      >
                        <StepLine done={slot().done} step={slot().step} />
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </Show>
            <div class="flex h-6 min-w-0 items-center gap-2 border-l border-brand/50 pl-3">
              <span class="shrink-0 rounded-full bg-brand/12 px-1.5 text-[10.5px] leading-4 font-medium text-brand">
                {phase()}
              </span>
              <Show when={narrative()?.line} keyed>
                {(line) => (
                  <span class="min-w-0 animate-fade-in truncate text-[13px] text-foreground/90">
                    {line}
                  </span>
                )}
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </Collapsible>
  )
}
