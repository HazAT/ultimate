import type { EntryRecord } from '@earendil-works/pi-durable'
import { ArrowUpRight, ChevronRight, Lightbulb, RefreshCcwDot } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Markdown, MentionText } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  api,
  Card,
  cn,
  formatAgo,
  renderEntry,
  useConversationId,
  useNow,
  useTranscript,
  writingAs,
} from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ReconcileEntry, SuggestionsEntry } from './refs.ts'
import type { MapLine, Suggestion } from './refs.ts'

const meta = 'font-mono text-[0.6875rem] text-muted-foreground'
const rule =
  'flex w-full min-w-0 items-center gap-3 text-muted-foreground/60 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70'

export const ReconcileNote = renderEntry(ReconcileEntry, function TopicReconcileNote(props) {
  const full = () => props.entry.data.reason === 'full'
  return (
    <div
      class={cn(meta, rule)}
      data-topic-reconcile={props.entry.data.reason ?? 'idle'}
      data-ui="transcript-meta"
      title={
        full()
          ? `Sent instead of compacting, at ${Math.round(props.entry.data.tokens / 1000)}k tokens of context`
          : `Sent while the prompt cache was still warm, at ${Math.round(props.entry.data.tokens / 1000)}k tokens of context`
      }
    >
      <span class="flex shrink-0 items-center gap-1.5">
        <RefreshCcwDot aria-hidden="true" class="size-3 shrink-0" />
        {full()
          ? 'context filling up · tidying instead of compacting'
          : 'tidying context while idle'}
      </span>
    </div>
  )
})

const RECONCILED = /^You are @ultimate, continuing from the context you wrote for yourself/

const textOf = (entry: EntryRecord) => {
  const message = entry.model?.[0]
  if (message?.role !== 'user') return ''
  return typeof message.content === 'string'
    ? message.content
    : message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
}

function useMapBefore(reset: () => EntryRecord) {
  const transcript = useTranscript()
  return createMemo((): MapLine[] => {
    const before = transcript().filter((entry) => entry.id < reset().id)
    for (const entry of before.toReversed()) {
      const message = entry.model?.[0]
      if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') continue
      const call = message.content.findLast(
        (part) => part.type === 'toolCall' && part.name === 'reconcile',
      )
      const map = call?.type === 'toolCall' ? call.arguments.map : undefined
      return Array.isArray(map) ? (map as MapLine[]) : []
    }
    return []
  })
}

function MapLines(props: { map: MapLine[] }) {
  return (
    <ul class="flex flex-col gap-1" data-topic-map>
      <For each={props.map} keyed={false}>
        {(line) => (
          <li class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 text-[0.8125rem] leading-relaxed max-sm:grid-cols-1">
            <span class="min-w-0 text-foreground/85">{line().subject}</span>
            <span class="min-w-0 font-mono text-[0.6875rem] text-muted-foreground [&_a]:text-muted-foreground [&_a]:hover:text-foreground">
              <MentionText text={line().refs.join('  ')} />
            </span>
          </li>
        )}
      </For>
    </ul>
  )
}

export function ReconcileReset(props: SolidEntryProps) {
  const text = () => textOf(props.entry)
  const map = useMapBefore(() => props.entry)
  const [open, setOpen] = createSignal(false)
  const brief = () =>
    text()
      .replace(/^[^\n]*\n\n/, '')
      .split('\n\n## Map of the stretch before this reconcile')[0]
  return (
    <Show when={RECONCILED.test(text())} fallback={props.core}>
      <Collapsible bind={[open, setOpen]} class="min-w-0" data-topic-reconciled={props.entry.id}>
        <CollapsibleTrigger
          aria-label={`Reconciled context at entry ${props.entry.id}`}
          class={cn(meta, rule, 'group/reset outline-none hover:text-muted-foreground')}
          data-ui="transcript-meta"
        >
          <span class="flex shrink-0 items-center gap-1.5">
            <RefreshCcwDot aria-hidden="true" class="size-3 shrink-0" />
            reconciled
            <Show when={map().length}>
              {(n) => (
                <span class="text-muted-foreground/50">
                  · {n() === 1 ? '1 subject' : `${n()} subjects`}
                </span>
              )}
            </Show>
            <ChevronRight
              aria-hidden="true"
              class="size-3 shrink-0 transition-transform group-data-open/reset:rotate-90"
            />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div class="mt-2 flex flex-col gap-3 border-l border-border/70 pl-3">
            <Show when={map().length}>
              <section class="flex flex-col gap-1.5">
                <h4 class={cn(meta, 'text-muted-foreground/70')}>what happened, and where</h4>
                <MapLines map={map()} />
              </section>
            </Show>
            <section class="flex flex-col gap-1.5">
              <h4 class={cn(meta, 'text-muted-foreground/70')}>the context it continues from</h4>
              <Markdown
                class="max-h-96 overflow-y-auto text-[0.8125rem] leading-relaxed text-foreground/80"
                text={brief()}
              />
            </section>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

const KIND = { memory: 'memory', project: 'project · harness' } as const

function SuggestionRow(props: { suggestion: Suggestion; from: number }) {
  const conversation = useConversationId()
  return (
    <li
      class="group/suggestion flex min-w-0 items-start gap-3 border-t border-border/50 px-3 py-2 first:border-t-0"
      data-topic-suggestion={props.suggestion.kind}
    >
      <span
        class={cn(
          'mt-0.5 shrink-0 rounded-sm px-1.5 py-px font-mono text-[0.6563rem]',
          props.suggestion.kind === 'memory' ? 'bg-note/15 text-note' : 'bg-brand/10 text-brand',
        )}
      >
        {KIND[props.suggestion.kind]}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="text-[0.8125rem] leading-relaxed text-foreground/90">
          <MentionText text={props.suggestion.text} />
        </p>
        <Show when={props.suggestion.refs.length}>
          <span class="font-mono text-[0.6563rem] text-muted-foreground/70 [&_a]:text-muted-foreground/80 [&_a]:hover:text-foreground">
            <MentionText text={props.suggestion.refs.join('  ')} />
          </span>
        </Show>
      </div>
      <Button
        aria-label={`Act on: ${props.suggestion.text}`}
        class="h-6 shrink-0 gap-1 rounded-sm px-1.5 font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground"
        onClick={(_event, { source }) => {
          const id = conversation()
          const text = `Act on this suggestion from the reconcile of #${props.from}: ${props.suggestion.text}`
          return writingAs(source, () => api.submit(text, 'followUp', id))
        }}
        size={null}
        title="Ask @ultimate to act on it"
        variant="ghost"
      >
        act on it
        <ArrowUpRight aria-hidden="true" class="size-3" />
      </Button>
    </li>
  )
}

export const SuggestionsCard = renderEntry(SuggestionsEntry, function TopicSuggestions(props) {
  const now = useNow(60_000)
  const at = () => props.entry.model?.[0]?.timestamp
  const count = () => props.entry.data.suggestions.length
  return (
    <Card class="my-1 overflow-hidden" data-topic-suggestions={props.entry.id}>
      <header class={cn(meta, 'flex min-w-0 items-center gap-2 px-3 pt-2 pb-1.5')}>
        <Lightbulb aria-hidden="true" class="size-3 shrink-0 text-brand" />
        <span class="shrink-0">{count() === 1 ? '1 suggestion' : `${count()} suggestions`}</span>
        <span class="shrink-0 text-muted-foreground/60">from the reconcile of</span>
        <ConversationRef class="min-w-0" id={props.entry.data.from} />
        <span class="flex-1" />
        <Show when={at()}>
          {(time) => (
            <span class="shrink-0 text-muted-foreground/60 max-sm:hidden">
              {formatAgo(time(), now(), { ago: true })}
            </span>
          )}
        </Show>
      </header>
      <ul class="flex flex-col border-t border-border/50 bg-card/40">
        <For each={props.entry.data.suggestions} keyed={false}>
          {(suggestion) => <SuggestionRow from={props.entry.data.from} suggestion={suggestion()} />}
        </For>
      </ul>
    </Card>
  )
})

export const RETIRED = [
  'topics.areas',
  'topics.catchup',
  'topics.handed',
  'topics.handoff-ask',
  'topics.reply',
]

export function RetiredNote(props: SolidEntryProps) {
  const [open, setOpen] = createSignal(false)
  return (
    <Collapsible bind={[open, setOpen]} class="min-w-0" data-topic-retired={props.entry.kind}>
      <CollapsibleTrigger
        aria-label={`Areas note at entry ${props.entry.id}`}
        class={cn(
          meta,
          'group/retired flex items-center gap-1.5 text-muted-foreground/60 outline-none',
        )}
        data-ui="transcript-meta"
      >
        from when this project had areas
        <ChevronRight
          aria-hidden="true"
          class="size-3 shrink-0 transition-transform group-data-open/retired:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Markdown
          class="mt-2 border-l border-border/70 pl-3 text-[0.8125rem] text-foreground/80"
          text={textOf(props.entry)}
        />
      </CollapsibleContent>
    </Collapsible>
  )
}
