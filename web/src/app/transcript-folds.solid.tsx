import type { ConversationId, EntryRecord, LiveState, ToolSlot } from '@earendil-works/pi-durable'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { ChevronRight } from '@lucide/solid'
import { cn } from 'cn'
import { createEffect, createMemo, createSignal, flush, For, Show, untrack } from 'solid-js'

import { Button } from '@/components/ui/button.solid.tsx'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { ToolStatusIcon } from '@/components/ai/tool.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { deadline } from '../../../lib/timers.shared.ts'
import {
  formatDuration,
  ParkedRuns,
  toolLine,
  useCompact,
  useConversation,
  useExtensions,
  useNow,
  WorkNarrator,
} from '../sdk/hooks.ts'
import type { WorkThought } from '../sdk/hooks.ts'
import { Contribution, useProvided } from '../sdk/contribution.solid.tsx'
import { compactRows, partialIsWorkOnly, partKey, partsOf, summarizeWorkRun } from './compact.ts'
import type { ActiveStep, CompactPart, WorkRun } from './compact.ts'
import { ContributionError } from './contribution-error.solid.tsx'
import { AssistantView, EntryView } from './entry.solid.tsx'
import { LiveStatus, partialHasVisibleContent } from './live-status.solid.tsx'
import { indexTools, partialOf, slotsOf, toolCallId } from './model.ts'
import type { ToolResult } from './model.ts'
import { reducedMotion } from './transcript-scroll.ts'
import { textOf } from './user-text.ts'

export type Row = CompactPart | (WorkRun & { key: string; prompt?: string })
export type Item = Row
export const itemParts = (item: Item) => partsOf(item)
export const itemKey = (item: Item) => ('work' in item ? item.key : partKey(item))

const noSlots = new Map<string, ToolSlot>()
const tuckMs = 220
const easedMove = {
  duration: 450,
  easing: 'cubic-bezier(0.4, 0, 0.1, 1)',
  composite: 'add',
} as const
const wordFadeStepMs = 12
const longestFadeStaggerMs = 160
const noThoughts: readonly WorkThought[] = []

type SlotStep = { key: string; step?: ActiveStep; done?: boolean }
type Slot = SlotStep & { previous?: SlotStep }

const wordsOf = (text: string) => text.match(/\S+\s*/g) ?? []

function FadingWords(props: { text: string }) {
  const arrival = createMemo<{ words: readonly string[]; shown: number }>((previous) => ({
    words: wordsOf(props.text),
    shown: previous?.words.length ?? 0,
  }))
  const fadeDelay = (index: number) => {
    const { words, shown } = untrack(arrival)
    const step = Math.min(wordFadeStepMs, longestFadeStaggerMs / (words.length - shown))
    return `${Math.round((index - shown) * step)}ms`
  }
  return (
    <For each={arrival().words} keyed={false}>
      {(word, index) => (
        <span class="animate-fade-in" style={{ 'animation-delay': fadeDelay(index) }}>
          {word()}
        </span>
      )}
    </For>
  )
}

function ThinkingSummary(props: { thoughts: readonly WorkThought[] }) {
  let view!: HTMLDivElement
  let lines!: HTMLDivElement
  let newest: { line: HTMLElement; fromEnd: number } | undefined
  let height: number | undefined
  const fromEnd = (line: HTMLElement) => lines.offsetHeight - line.offsetTop
  createEffect(
    () => props.thoughts,
    () => {
      const risen = newest?.line.isConnected ? fromEnd(newest.line) - newest.fromEnd : 0
      const rolled = Math.min(risen, lines.offsetHeight - view.offsetHeight)
      const line = lines.lastElementChild as HTMLElement | null
      newest = line ? { line, fromEnd: fromEnd(line) } : undefined
      const grown = view.offsetHeight - (height ?? view.offsetHeight)
      height = view.offsetHeight
      if (reducedMotion()) return
      if (rolled > 0)
        lines.animate([{ transform: `translateY(${rolled}px)` }, { transform: 'none' }], easedMove)
      if (grown > 0)
        view.animate([{ marginBottom: `${-grown}px` }, { marginBottom: '0px' }], easedMove)
    },
  )
  return (
    <div class="border-l border-brand/50 pl-3" data-ui="live-work-summary">
      <div
        class="flex max-h-[5lh] flex-col justify-end overflow-hidden [mask-image:linear-gradient(to_top,black_4lh,transparent_5lh)] text-[0.8125rem] leading-5"
        ref={view}
      >
        <div class="relative" ref={lines}>
          <For each={props.thoughts} keyed={(thought) => thought.id}>
            {(thought) => (
              <p
                class={cn(
                  'break-words whitespace-pre-line transition-colors duration-300',
                  thought().id === props.thoughts.at(-1)?.id
                    ? 'text-foreground/90'
                    : 'text-muted-foreground/70',
                )}
              >
                <FadingWords text={thought().text} />
              </p>
            )}
          </For>
        </div>
      </div>
    </div>
  )
}

function StepLine(props: { step?: ActiveStep; done?: boolean; summarized?: boolean }) {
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
                {(!props.summarized && step().detail) || (props.done ? 'reasoned' : 'reasoning…')}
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
  label?: string
  actions?: boolean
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
    thoughts: summary().thoughts,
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
  const working = createMemo(() => props.working)
  const [settled, setSettled] = createSignal(untrack(() => !props.working))
  createEffect(working, (still, was) => {
    if (still || !was || reducedMotion()) {
      setSettled(!still)
      return undefined
    }
    return deadline(tuckMs, () => setSettled(true))
  })
  const live = () => working() || !settled()
  const tucking = () => !working() && !settled()
  const thought = createMemo<readonly WorkThought[] | undefined>((previous) =>
    props.working ? narrative()?.summary : tucking() ? previous : undefined,
  )
  let header!: HTMLButtonElement
  let footer!: HTMLButtonElement
  let liveLine!: HTMLDivElement
  const collapseKeeping = (from: Element, to: Element) => {
    const scroll = scrollParent(header)
    const target = Math.min(
      from.getBoundingClientRect().bottom,
      scroll?.getBoundingClientRect().bottom ?? Infinity,
    )
    props.onOpenChange(false)
    flush()
    if (scroll) scroll.scrollTop += to.getBoundingClientRect().bottom - target
  }
  const where = () =>
    props.runKey === 'work-after:start'
      ? 'at start'
      : `after #${props.runKey.slice('work-after:'.length)}`
  return (
    <Collapsible
      class="group/work relative isolate @container"
      onOpenChange={(open) => props.onOpenChange(open)}
      open={props.open}
    >
      <CollapsibleTrigger
        aria-label={`${props.open ? 'Hide' : 'Show'} work ${props.label ?? where()}`}
        class={cn(
          'group/meta flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-sm text-left font-mono text-[0.6875rem] text-muted-foreground/70 transition-colors hover:text-muted-foreground focus-visible:text-muted-foreground',
          !props.open && 'after:absolute after:inset-0 after:z-10',
        )}
        data-ui="transcript-meta"
        ref={header}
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
            <span class="min-w-0 basis-full truncate pl-[18px] font-sans text-[0.7813rem] text-foreground/75 transition-colors group-hover/meta:text-foreground/90 @lg:flex-1 @lg:basis-0 @lg:pl-2">
              {line()}
            </span>
          )}
        </Show>
      </CollapsibleTrigger>
      <CollapsibleContent
        class="relative mt-3 ml-[5px] flex flex-col gap-3 border-l border-border/70 pl-3 transition-colors has-[[data-ui=work-collapse]:hover]:border-muted-foreground/60"
        data-ui="transcript-steps"
      >
        <For each={props.run.work} keyed={partKey}>
          {(part) => (
            <div class="empty-row" data-entry-id={part().entry.id}>
              <EntryView
                actions={props.actions}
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
        <Button
          aria-label={`Collapse work ${props.label ?? where()}`}
          class="absolute inset-y-0 -left-[6.5px] h-auto w-3 items-end rounded-sm p-0 pb-1 has-[>svg]:px-0 text-muted-foreground/70 hover:bg-transparent hover:text-muted-foreground focus-visible:text-muted-foreground focus-visible:ring-0 dark:hover:bg-transparent"
          data-ui="work-collapse"
          ref={footer}
          onClick={() => collapseKeeping(footer, header)}
          variant="ghost"
        >
          <ChevronRight aria-hidden="true" class="size-3 -rotate-90 bg-background" />
        </Button>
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
              <div class="border-l border-border/70 pl-3 font-mono text-[0.6875rem] leading-[1.125rem] text-muted-foreground/65">
                <div class="relative h-[1.125rem] overflow-hidden">
                  <Show when={slot().previous} keyed>
                    {(previous) => (
                      <div
                        aria-hidden="true"
                        class="absolute inset-0 flex min-w-0 animate-step-out items-center gap-1.5 motion-reduce:hidden"
                      >
                        <StepLine done step={previous.step} summarized={!!thought()} />
                      </div>
                    )}
                  </Show>
                  <Show when={slot().key} keyed>
                    {(key) => (
                      <div
                        class="absolute inset-0 flex min-w-0 animate-step-in items-center gap-1.5"
                        data-step={key}
                      >
                        <StepLine done={slot().done} step={slot().step} summarized={!!thought()} />
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </Show>
            <div
              class={cn(
                'flex h-6 min-w-0 items-center gap-2 border-l border-brand/50 pl-3',
                props.open && 'cursor-pointer',
              )}
              onClick={() => props.open && collapseKeeping(liveLine, liveLine)}
              ref={liveLine}
              role="presentation"
            >
              <span class="shrink-0 rounded-full bg-brand/12 px-1.5 text-[0.6563rem] leading-4 font-medium text-brand">
                {phase()}
              </span>
              <Show when={(props.open || !thought()) && narrative()?.line} keyed>
                {(line) => (
                  <span class="min-w-0 animate-fade-in truncate text-[0.8125rem] text-foreground/90">
                    {line}
                  </span>
                )}
              </Show>
            </div>
            <Show when={!props.open && props.runKey} keyed>
              {(_run) => <ThinkingSummary thoughts={thought() ?? noThoughts} />}
            </Show>
          </div>
        </div>
      </Show>
    </Collapsible>
  )
}

const scrollParent = (element: Element) => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement)
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  return undefined
}

const neverKeep = () => false
const hasReplyText = (message: AssistantMessage | undefined) =>
  !!message?.content.some((block) => block.type === 'text' && !!block.text.trim())

export function useWorkRows(options: {
  id: () => ConversationId | undefined
  entries: () => readonly EntryRecord[]
  busy: () => boolean
  live: () => LiveState
  always?: boolean
}) {
  const indexed = createMemo(() => indexTools(options.entries()))
  const tools = createMemo(() => options.live().tools)
  const slots = createMemo(() => slotsOf(tools()))
  const partial = createMemo(() => partialOf(options.live()))
  const visible = createMemo(() => {
    const id = options.id()
    const calls = indexed().calls
    return options
      .entries()
      .filter(
        (entry) =>
          entry.conversationId === id &&
          !(entry.kind === 'pi.tool-result' && calls.has(toolCallId(entry) ?? '')),
      )
  })
  const compact = useCompact(options.always ? { always: true } : undefined)
  const keeps = () => (options.always ? neverKeep : compact()?.keeps)
  const workOnly = createMemo(() => {
    const keep = keeps()
    return !!keep && partialIsWorkOnly(partial(), keep)
  })
  const parked = useProvided(ParkedRuns, () => null)
  const running = createMemo(
    () =>
      options.busy() &&
      !(options.id() !== undefined && parked()?.has(options.id()!)) &&
      !options.live().generation?.retry &&
      !options.live().generation?.deferred,
  )
  const parts = createMemo(() => {
    const keep = keeps()
    if (!keep) return visible().map((entry) => ({ entry }))
    const folding = compact()
    const all = options.entries()
    return compactRows(
      visible(),
      keep,
      workOnly(),
      folding?.quiet,
      folding ? (entry) => folding.work(entry, all) : undefined,
    )
  })
  const [unanchoredStart, setUnanchoredStart] = createSignal(false)
  createEffect(
    () => {
      const first = parts()[0]
      return !!first && 'work' in first && first.work.length === 0
    },
    (leading) => {
      if (leading) setUnanchoredStart(true)
    },
  )
  const rows = createMemo((): Row[] => {
    const folded: Row[] = []
    let prompt: string | undefined
    for (const row of parts()) {
      if ('work' in row) {
        const previous = folded.at(-1)
        const after = previous
          ? itemKey(previous)
          : row.work[0] && !unanchoredStart()
            ? partKey(row.work[0])
            : 'start'
        folded.push({ ...row, prompt, key: `work-after:${after}` })
      } else {
        const message = row.entry.model?.[0]
        if (message?.role === 'user') prompt = textOf(message.content)
        folded.push(row)
      }
    }
    return folded
  })
  return { results: () => indexed().results, slots, partial, visible, workOnly, running, rows }
}

export function LiveWork(props: { class?: string }) {
  const conversation = useConversation()
  const id = createMemo(() => conversation().id)
  const busy = createMemo(() => conversation().busy)
  const live = createMemo(() => conversation().live)
  const entries = createMemo(() => conversation().entries)
  const work = useWorkRows({ id, entries, busy, live, always: true })
  const latest = createMemo(() => {
    const tail = work.rows().at(-1)
    return tail && 'work' in tail ? tail : undefined
  })
  const [open, setOpen] = createSignal(false)
  const writing = () => work.running() && hasReplyText(work.partial()) && !work.workOnly()
  const active = () =>
    work.running() &&
    !!latest() &&
    (!work.partial() || work.workOnly() || !partialHasVisibleContent(work.partial()))
  const run = () => (conversation().loading ? undefined : latest())
  const status = () =>
    conversation().loading
      ? 'Starting…'
      : writing()
        ? 'Writing reply…'
        : !run() && !busy()
          ? 'Working…'
          : undefined
  return (
    <div class={cn('flex min-w-0 flex-col gap-1.5', props.class)} data-ui="live-work-inlay">
      <Show when={run()}>
        {(current) => (
          <WorkRow
            actions={false}
            busy={busy()}
            conversationId={id()}
            label={id() !== undefined ? `of #${id()}` : undefined}
            onOpenChange={setOpen}
            open={open()}
            partial={work.workOnly() ? work.partial() : undefined}
            prompt={current().prompt}
            results={work.results()}
            run={current()}
            runKey={current().key}
            slots={work.slots()}
            working={active()}
          />
        )}
      </Show>
      <Show when={status()}>
        {(label) => (
          <span
            class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground/70"
            data-ui="live-work-status"
          >
            <span class="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-brand" />
            <Shimmer class="leading-none">{label()}</Shimmer>
          </span>
        )}
      </Show>
      <Show when={!conversation().loading && busy() && !writing() && (!run() || !work.running())}>
        <LiveStatus
          busy={busy()}
          id={id()}
          live={live()}
          partial={run() ? work.partial() : undefined}
          suppressWorking={!!run()}
        />
      </Show>
    </div>
  )
}
