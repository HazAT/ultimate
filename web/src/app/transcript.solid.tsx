import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { ArrowDown } from '@lucide/solid'
import { cn } from 'cn'
import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'

import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  createTranscriptFrame,
  EmptyTranscript,
  ParkedRuns,
  Transcript as TranscriptScope,
  TranscriptMark,
  TranscriptMarks,
  useCompact,
  useConversation,
  useEvent,
  useStore,
} from '../sdk/hooks.ts'
import { RenderedPoint, Slot, useAllProvided, useProvided } from '../sdk/contribution.solid.tsx'
import { Provided } from '../sdk/parts.solid.tsx'
import {
  compactRows,
  groupBetween,
  isOpenIn,
  openIn,
  partialIsWorkOnly,
  partKey,
  placeMarks,
  runOf,
} from './compact.ts'
import type { BetweenGroup, CompactPart, WorkRun } from './compact.ts'
import { ContributionError } from './contribution-error.solid.tsx'
import { EmptyState } from './empty-state.solid.tsx'
import { AssistantView, EntryView } from './entry.solid.tsx'
import { reportedFailure } from './error-stack.solid.tsx'
import { createHistory } from './history.solid.tsx'
import { column } from './layout.ts'
import { LiveStatus } from './live-status.solid.tsx'
import { indexTools, partialOf, slotsOf, toolCallId } from './model.ts'
import {
  BetweenLine,
  itemKey,
  itemParts,
  readBetween,
  recedeRow,
  shownCalls,
  shownKey,
  WorkRow,
  writeBetween,
} from './transcript-folds.solid.tsx'
import type { Item, Row, Shown } from './transcript-folds.solid.tsx'
import { createScrollKeeper, reducedMotion } from './transcript-scroll.ts'
import { textOf } from './user-text.ts'
import { TranscriptSkeleton } from './transcript-skeleton.solid.tsx'

export function Transcript(props: { dock?: boolean }) {
  const conversation = useConversation()
  const id = createMemo(() => conversation().id)
  const loading = createMemo(() => conversation().loading)
  return (
    <div class="relative flex min-h-0 flex-1 flex-col">
      <For each={[id()]}>
        {(shown) => <TranscriptView dock={props.dock} initialId={shown} loading={loading()} />}
      </For>
      <SkeletonUntilLoaded dock={props.dock} loading={loading()} />
    </div>
  )
}

function SkeletonUntilLoaded(props: { dock?: boolean; loading: boolean }) {
  const requested = useStore((state) => state.requested)
  const conversations = useStore((state) => state.conversations)
  const hasPriorMessages = createMemo(() => {
    const shown = conversations().find((row) => row.id === requested())
    return shown?.inputAt !== undefined || shown?.answerAt !== undefined
  })
  const [shown, setShown] = createSignal(false)
  createEffect(
    () => props.loading && hasPriorMessages(),
    (placeholder) => {
      if (placeholder) setShown(true)
    },
  )
  let skeleton: HTMLDivElement | undefined
  createEffect(
    () => !props.loading && shown(),
    (fading) => {
      if (!fading) return undefined
      if (!skeleton || reducedMotion()) {
        setShown(false)
        return undefined
      }
      const fade = skeleton.animate([{ opacity: 0 }], {
        duration: 300,
        easing: 'ease-out',
        fill: 'forwards',
      })
      fade.finished.then(
        () => setShown(false),
        () => {},
      )
      return () => fade.cancel()
    },
  )
  return (
    <Show when={shown()}>
      <TranscriptSkeleton
        dock={props.dock}
        ref={(element) => {
          skeleton = element
        }}
      />
    </Show>
  )
}

function TranscriptView(props: {
  dock?: boolean
  loading: boolean
  initialId: ConversationId | undefined
}) {
  const conversation = useConversation()
  const id = props.initialId
  const busy = createMemo(() => conversation().busy)
  const live = createMemo(() => conversation().live)
  const history = createHistory(
    id,
    createMemo(() => conversation().entries),
    createMemo(() => conversation().older),
  )
  const transcript = createTranscriptFrame(history.entries)

  const keeper = createScrollKeeper({
    id,
    history,
    loading: () => props.loading,
    transcript,
  })
  const hasRows = () => history.entries().length > 0

  const indexed = createMemo(() => indexTools(history.entries()))
  const results = () => indexed().results
  const tools = createMemo(() => live().tools)
  const slots = createMemo(() => slotsOf(tools()))
  const partial = createMemo(() => partialOf(live()))
  const visible = createMemo(() =>
    history
      .entries()
      .filter(
        (entry) =>
          entry.conversationId === id &&
          !(entry.kind === 'pi.tool-result' && indexed().calls.has(toolCallId(entry) ?? '')),
      ),
  )
  const compact = useCompact()
  const workOnly = createMemo(() => {
    const folding = compact()
    return !!folding && partialIsWorkOnly(partial(), folding.keeps)
  })
  const parked = useProvided(ParkedRuns, () => null)
  const running = createMemo(
    () =>
      busy() &&
      !(id !== undefined && parked()?.has(id)) &&
      !live().generation?.retry &&
      !live().generation?.deferred,
  )
  const parts = createMemo(() => {
    const entries = visible()
    const folding = compact()
    return folding
      ? compactRows(entries, folding.keeps, workOnly(), folding.quiet)
      : entries.map((entry) => ({ entry }))
  })
  const leadingLiveWork = createMemo(() => {
    const first = parts()[0]
    return first && 'work' in first && first.work.length === 0
  })
  const [unanchoredStart, setUnanchoredStart] = createSignal(false)
  createEffect(leadingLiveWork, (leading) => {
    if (leading) setUnanchoredStart(true)
  })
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
        if (message?.role === 'user') prompt = textOf(message.content).slice(0, 300)
        folded.push(row)
      }
    }
    return folded
  })
  const hasLiveWorkSection = () => {
    const last = rows().at(-1)
    return running() && !!last && 'work' in last && (!partial() || workOnly())
  }
  const threaded = createMemo((): Shown[] => {
    const thread = compact()?.thread
    return thread
      ? groupBetween(
          rows(),
          (row) => !('work' in row) && thread({ entry: row.entry, calls: shownCalls(row) }),
        )
      : rows()
  })
  const markLists = useAllProvided(TranscriptMarks, () => id)
  const marks = createMemo(() =>
    placeMarks(
      threaded(),
      (item) =>
        ('between' in item ? item.between.flatMap(itemParts) : itemParts(item)).map(
          (part) => part.entry.id,
        ),
      markLists().flat(),
    ),
  )

  const [shownBetween, setShownBetween] = createSignal(0)
  const [openedParts, setOpenedParts] = createSignal<ReadonlySet<string>>(new Set())
  const isOpen = (run: WorkRun & { key?: string }) =>
    (run.key !== undefined && openedParts().has(run.key)) || isOpenIn(openedParts(), run)
  const open = (run: WorkRun & { key?: string }, value: boolean) =>
    setOpenedParts((keys) => {
      const next = openIn(keys, run, value)
      if (run.key !== undefined) {
        if (value) next.add(run.key)
        else next.delete(run.key)
      }
      return next
    })
  const betweenOpen = (group: BetweenGroup<Item>) => {
    shownBetween()
    return readBetween(id, group)
  }
  const setBetween = (group: BetweenGroup<Item>, value: boolean) => {
    writeBetween(id, group, value)
    setShownBetween((count) => count + 1)
  }

  const [reveal, setReveal] = createSignal<{ entry: EntryId; call?: string }>()
  useEvent('ultimate:reveal-entry', (value) => {
    const target = value as
      | {
          conversationId?: ConversationId
          entryId?: EntryId
          toolCallId?: string
        }
      | undefined
    const entryId = target?.entryId
    if (target?.conversationId === id && entryId !== undefined && Number.isSafeInteger(entryId))
      setReveal({ entry: entryId, call: target?.toolCallId })
  })
  createEffect(
    () => ({
      target: reveal(),
      waiting: props.loading || history.pending() || !keeper.placed(),
      error: history.error(),
      entries: history.entries(),
      filling: history.filling(),
      threaded: threaded(),
      opened: openedParts(),
      between: shownBetween(),
    }),
    ({ target, waiting, error, entries, filling }) => {
      if (target === undefined || waiting) return
      if (error) {
        setReveal(undefined)
        return
      }
      const { entry: revealed, call } = target
      if (!entries.some((entry) => entry.id === revealed)) {
        const cursor = history.cursor()
        if (cursor !== undefined && revealed < cursor) {
          void history.loadDown(revealed, keeper.stop)
          return
        }
        if (filling) return
      }
      const between = threaded().find(
        (row): row is BetweenGroup<Item> =>
          'between' in row &&
          row.between.some((inner) => itemParts(inner).some((part) => part.entry.id === revealed)),
      )
      if (between && !readBetween(id, between)) {
        setBetween(between, true)
        return
      }
      const run = compact() && runOf(rows(), revealed)
      if (run && !isOpen(run)) {
        open(run, true)
        return
      }
      const row = `[data-entry-id="${revealed}"]`
      const block =
        call === undefined
          ? undefined
          : keeper.content().querySelector(`${row} [data-tool-call-id="${CSS.escape(call)}"]`)
      const element =
        block && block.getBoundingClientRect().height > 0
          ? block
          : keeper.content().querySelector(row)
      if (element) keeper.holdInView(element)
      setReveal(undefined)
    },
  )

  const RowView = (row: { row: Row; last: boolean; faded?: string }) => (
    <Show
      when={'work' in row.row ? row.row : undefined}
      fallback={
        <div
          class={cn('empty-row', row.faded)}
          data-conversation-id={id}
          data-entry-id={(row.row as CompactPart).entry.id}
        >
          <EntryView
            blocks={(row.row as CompactPart).blocks}
            busy={busy()}
            entry={(row.row as CompactPart).entry}
            results={results()}
            slots={slots()}
          />
        </div>
      }
    >
      {(run) => (
        <div
          class={cn('empty-row', row.faded)}
          data-conversation-id={id}
          data-entry-id={run().work[0]?.entry.id}
          data-run-last={run().work.at(-1)?.entry.id}
        >
          <WorkRow
            busy={busy()}
            conversationId={id}
            partial={row.last && workOnly() ? partial() : undefined}
            prompt={run().prompt}
            runKey={run().key}
            onOpenChange={(value) => open(run(), value)}
            open={isOpen(run())}
            results={results()}
            run={run()}
            slots={slots()}
            working={row.last && hasLiveWorkSection()}
          />
        </div>
      )}
    </Show>
  )
  const ItemView = (item: { item: Item; last: boolean; faded?: string }) => (
    <RowView faded={item.faded} last={item.last} row={item.item} />
  )

  return (
    <TranscriptScope value={transcript.frame}>
      <div class="relative min-h-0 flex-1 overflow-y-hidden" role="log">
        <div
          class="h-full w-full overflow-y-auto md:[scrollbar-gutter:stable_both-edges]"
          ref={keeper.refs.scroll}
        >
          <div
            class={cn(column(props.dock), 'flex flex-col gap-3 pt-6 pb-10')}
            data-ui="transcript"
            ref={keeper.refs.content}
          >
            <div class="pointer-events-none sticky top-0 z-10 -mb-3 h-0 [overflow-anchor:none]">
              <div ref={keeper.refs.pinned}>
                <Slot
                  fallback={(extension, error, trace) => (
                    <div class="pointer-events-auto">
                      {reportedFailure(extension, error, trace)}
                    </div>
                  )}
                  name="transcript.top"
                />
              </div>
            </div>
            <Show when={!props.loading && hasRows() && history.cursor() !== undefined}>
              <div
                class="flex min-h-5 items-center justify-center font-mono text-[11px] text-muted-foreground/70"
                ref={keeper.refs.sentinel}
              >
                <Switch>
                  <Match when={history.pending()}>
                    <Shimmer>loading earlier messages…</Shimmer>
                  </Match>
                  <Match when={history.error()}>
                    <span class="flex items-center gap-2" role="alert">
                      <span class="text-error">Could not load earlier messages</span>
                      <Button
                        class="h-6 px-2 font-mono text-[11px]"
                        onClick={history.retry}
                        size="sm"
                        variant="ghost"
                      >
                        Retry
                      </Button>
                    </span>
                  </Match>
                </Switch>
              </div>
            </Show>
            <Show when={!props.loading && history.cursor() === undefined}>
              <Slot fallback={reportedFailure} name="transcript.start" />
            </Show>
            <Show when={!props.loading && visible().length === 0 && !partial()}>
              <Show when={id !== undefined} fallback={<EmptyState />}>
                <RenderedPoint
                  core={() => <EmptyState />}
                  fallback={(extension, error, inner) => (
                    <ContributionError error={error} extension={extension} inline>
                      {inner()}
                    </ContributionError>
                  )}
                  input={{ conversation: id! }}
                  point={EmptyTranscript}
                />
              </Show>
            </Show>
            <For each={threaded()} keyed={shownKey}>
              {(item, index) => {
                const last = () => index() === threaded().length - 1
                return (
                  <>
                    <Show
                      when={'between' in item() ? (item() as BetweenGroup<Item>) : undefined}
                      fallback={<ItemView item={item() as Item} last={last()} />}
                    >
                      {(group) => {
                        const shown = () => (busy() && last()) || betweenOpen(group())
                        const [keepRows, setKeepRows] = createSignal(false)
                        createEffect(
                          () => last() && hasLiveWorkSection(),
                          (working) => {
                            if (working) setKeepRows(true)
                          },
                        )
                        return (
                          <>
                            <BetweenLine
                              group={group()}
                              onOpen={() => setBetween(group(), !shown())}
                              open={shown()}
                              summary={compact()?.summary}
                              working={busy() && last()}
                            />
                            <Show when={shown() || keepRows()}>
                              <For each={group().between} keyed={itemKey}>
                                {(inner, inside) => (
                                  <ItemView
                                    faded={cn(recedeRow, !shown() && 'hidden')}
                                    item={inner()}
                                    last={last() && inside() === group().between.length - 1}
                                  />
                                )}
                              </For>
                              <Show when={shown() && !last()}>
                                <div aria-hidden="true" class="my-1 h-px bg-border/50" />
                              </Show>
                            </Show>
                          </>
                        )
                      }}
                    </Show>
                    <For each={marks().get(item()) ?? []}>
                      {(entry) => (
                        <Provided input={{ conversation: id!, entry }} point={TranscriptMark} />
                      )}
                    </For>
                  </>
                )
              }}
            </For>
            <Show when={!workOnly() && partial()}>
              {(message) => (
                <div class="contents" data-image-group="">
                  <AssistantView
                    busy
                    message={message()}
                    results={results()}
                    slots={slots()}
                    streaming
                  />
                </div>
              )}
            </Show>
            <Slot fallback={reportedFailure} name="transcript.end" />
            <LiveStatus
              busy={busy()}
              id={id}
              live={live()}
              partial={partial()}
              suppressWorking={hasLiveWorkSection()}
            />
            <div
              aria-hidden="true"
              class="-mt-3 shrink-0"
              data-history-anchor-space
              ref={keeper.refs.tail}
            />
          </div>
        </div>
        <Show when={!keeper.following()}>
          <Button
            aria-label="Scroll to bottom"
            class="absolute bottom-3 left-1/2 size-7 -translate-x-1/2 rounded-full bg-popover shadow-md"
            onClick={() => keeper.toEnd()}
            size="icon"
            variant="outline"
          >
            <ArrowDown aria-hidden="true" class="size-3.5" />
          </Button>
        </Show>
      </div>
    </TranscriptScope>
  )
}
