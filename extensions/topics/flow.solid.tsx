import { ArrowDownLeft, ChevronRight, CornerDownRight, Layers2, RefreshCcwDot } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  Card,
  cn,
  formatAgo,
  renderEntry,
  ROOT,
  showSurface,
  useConversationSummary,
  useDocOf,
  useNow,
  UserText,
  useTranscript,
} from '@/sdk/solid'
import type { SolidEntryProps, SolidToolProps } from '@/sdk/solid'
import { accentOf, AreaName, useOpenArea, useTopic } from './area.solid.tsx'
import { boardOf } from './board.web.ts'
import { KindIcon } from './kind.solid.tsx'
import { AreasEntry, HandedEntry, ReconcileEntry, ReplyEntry, TopicsDoc } from './refs.ts'

const meta = 'font-mono text-[0.6875rem] text-muted-foreground'

function OpenArea(props: { id: string; name: string; class?: string }) {
  const open = useOpenArea()
  return (
    <Button
      aria-label={`Open area ${props.name}`}
      class={cn(
        'h-6 shrink-0 gap-1 rounded-sm px-1.5 font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground',
        props.class,
      )}
      onClick={() => open(props.id)}
      size={null}
      title={`Talk to the ${props.name} area directly`}
      variant="ghost"
    >
      open
      <ChevronRight aria-hidden="true" class="size-3" />
    </Button>
  )
}

export const ReplyCard = renderEntry(ReplyEntry, function TopicReplyCard(props) {
  const topic = useTopic(() => props.entry.data.topic)
  const accent = () => accentOf(topic(), props.entry.data.topic)
  const name = () => topic()?.name ?? props.entry.data.topic
  const now = useNow(60_000)
  const at = () => props.entry.model?.[0]?.timestamp
  return (
    <Card
      class="relative my-1 overflow-hidden border-l-transparent"
      data-topic-reply={props.entry.data.topic}
    >
      <span
        aria-hidden="true"
        class={cn('absolute inset-y-0 left-0 w-0.5 bg-current opacity-70', accent().text)}
      />
      <header class={cn(meta, 'flex min-w-0 items-center gap-2 px-3 pt-2')}>
        <ArrowDownLeft aria-hidden="true" class="size-3 shrink-0 text-muted-foreground/70" />
        <span class="shrink-0">reply from</span>
        <AreaName id={props.entry.data.topic} topic={topic()} />
        <span class="flex-1" />
        <Show when={at()}>
          {(time) => (
            <span class="shrink-0 text-muted-foreground/60 max-sm:hidden">
              {formatAgo(time(), now(), { ago: true })}
            </span>
          )}
        </Show>
        <OpenArea class="-mr-1.5" id={props.entry.data.topic} name={name()} />
      </header>
      <div class="min-w-0 px-3 pt-1 pb-2.5 font-sans text-[0.875rem] leading-relaxed">
        <Markdown text={props.entry.data.text} />
      </div>
    </Card>
  )
})

const handText = (value: unknown) => (typeof value === 'string' ? value : '')

export function HandCall(props: SolidToolProps) {
  const id = () => handText(props.call.args.id)
  const topic = useTopic(id)
  const name = () => topic()?.name ?? id()
  const thread = useConversationSummary(() => topic()?.thread)
  const transcript = useTranscript()
  const answered = createMemo(() =>
    transcript().some(
      (entry) =>
        ReplyEntry.is(entry) &&
        entry.data.topic === id() &&
        (entry.model?.[0]?.timestamp ?? 0) >= (props.call.startedAt ?? 0),
    ),
  )
  const state = () => {
    if (props.call.status === 'error') return 'failed'
    if (props.call.status !== 'done') return 'handing'
    if (answered()) return 'replied'
    return thread()?.busy ? 'working' : 'handed'
  }
  return (
    <Show
      when={handText(props.call.args.action) === 'hand' && props.call.status !== 'interrupted'}
      fallback={props.core}
    >
      <Show when={props.call.status !== 'error'} fallback={props.core}>
        <div
          class={cn(meta, 'flex min-w-0 items-center gap-2 py-0.5')}
          data-topic-handed={id()}
          title={handText(props.call.args.text)}
        >
          <CornerDownRight
            aria-hidden="true"
            class={cn('size-3 shrink-0', accentOf(topic(), id()).text)}
          />
          <span class="shrink-0">handed to</span>
          <AreaName class="shrink" id={id()} topic={topic()} />
          <span
            class={cn(
              'shrink-0',
              state() === 'working' && 'text-brand',
              state() === 'replied' && 'text-muted-foreground/60',
            )}
            data-topic-hand-state={state()}
          >
            · {state() === 'working' ? 'working…' : state()}
          </span>
          <span class="flex-1" />
          <OpenArea class="-my-1" id={id()} name={name()} />
        </div>
      </Show>
    </Show>
  )
}

export const AreasLine = renderEntry(AreasEntry, function TopicAreasLine(props) {
  const state = useDocOf(() => ROOT, TopicsDoc)
  const now = useNow(60_000)
  const board = createMemo(() => boardOf(state(), now()))
  const live = createMemo(() => [...board().week, ...board().earlier].flatMap((g) => g.topics))
  const moved = () => board().week.reduce((n, group) => n + group.topics.length, 0)
  const [open, setOpen] = createSignal(false)
  const openArea = useOpenArea()
  return (
    <Collapsible bind={[open, setOpen]} class="min-w-0" data-topic-areas={props.entry.id}>
      <CollapsibleTrigger
        aria-label={`Areas note at entry ${props.entry.id}`}
        class={cn(
          meta,
          'group/areas flex w-full min-w-0 items-center gap-1.5 text-muted-foreground/70 outline-none hover:text-muted-foreground',
        )}
        data-ui="transcript-meta"
      >
        <Layers2 aria-hidden="true" class="size-3 shrink-0" />
        <span class="shrink-0">
          {live().length === 1 ? '1 area' : `${live().length} areas`}
          <Show when={moved()}> · {moved()} moved this week</Show>
        </span>
        <ChevronRight
          aria-hidden="true"
          class="size-3 shrink-0 transition-transform group-data-open/areas:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul class="mt-1.5 flex flex-col border-l border-border/70 pl-3">
          <For each={live()} keyed={(topic) => topic.id}>
            {(topic) => (
              <li>
                <Button
                  aria-label={`Open area ${topic().name}`}
                  class="flex h-7 w-full min-w-0 items-center justify-start gap-2 rounded-sm px-1 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:bg-muted/50"
                  onClick={() => openArea(topic().id)}
                  size={null}
                  variant={null}
                >
                  <KindIcon kind={topic().kind} />
                  <span class={cn('shrink-0 font-sans font-medium', accentOf(topic(), '').text)}>
                    {topic().name}
                  </span>
                  <span class="min-w-0 truncate font-sans text-muted-foreground/80">
                    {topic().summary ?? ''}
                  </span>
                  <span class="ml-auto shrink-0 text-muted-foreground/60">
                    {formatAgo(topic().movedAt, now())}
                  </span>
                </Button>
              </li>
            )}
          </For>
          <li>
            <Button
              aria-label="Open the areas board"
              class="h-6 px-1 font-mono text-[0.6563rem] font-normal text-muted-foreground/70 hover:text-foreground"
              onClick={() => showSurface('topics')}
              size={null}
              variant={null}
            >
              board ›
            </Button>
          </li>
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
})

function ReconciledDivider(props: { label: string; title: string; entry: number }) {
  return (
    <div
      class={cn(
        meta,
        'flex w-full min-w-0 items-center gap-3 text-muted-foreground/60 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70',
      )}
      data-topic-reconciled={props.entry}
      data-ui="transcript-meta"
      title={props.title}
    >
      <span class="flex shrink-0 items-center gap-1.5">
        <RefreshCcwDot aria-hidden="true" class="size-3 shrink-0" />
        {props.label}
      </span>
    </div>
  )
}

export const ReconcileNote = renderEntry(ReconcileEntry, function TopicReconcileNote(props) {
  return (
    <ReconciledDivider
      entry={props.entry.id}
      label="tidying context while idle"
      title={`Sent while the prompt cache was still warm, at ${Math.round(props.entry.data.tokens / 1000)}k tokens of context`}
    />
  )
})

const RECONCILED = /^You are @ultimate[^\n]*The context you wrote for yourself, reconciled /

export function ReconcileReset(props: SolidEntryProps) {
  const text = () => {
    const message = props.entry.model?.[0]
    if (message?.role !== 'user') return ''
    return typeof message.content === 'string'
      ? message.content
      : message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
  }
  const [open, setOpen] = createSignal(false)
  return (
    <Show when={RECONCILED.test(text())} fallback={props.core}>
      <Collapsible bind={[open, setOpen]} class="min-w-0">
        <CollapsibleTrigger
          aria-label={`Reconciled context at entry ${props.entry.id}`}
          class={cn(
            meta,
            'group/reset flex w-full min-w-0 items-center gap-3 text-muted-foreground/60 outline-none before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70 hover:text-muted-foreground',
          )}
          data-topic-reconciled={props.entry.id}
          data-ui="transcript-meta"
        >
          <span class="flex shrink-0 items-center gap-1.5">
            <RefreshCcwDot aria-hidden="true" class="size-3 shrink-0" />
            reconciled · continues from its own notes
            <ChevronRight
              aria-hidden="true"
              class="size-3 shrink-0 transition-transform group-data-open/reset:rotate-90"
            />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Markdown
            class="mt-2 max-h-96 overflow-y-auto border-l border-border/70 pl-3 text-[0.8125rem] leading-relaxed text-foreground/80"
            text={text().replace(/^[^\n]*\n\n/, '')}
          />
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

export const HandedBubble = renderEntry(HandedEntry, function TopicHandedBubble(props) {
  const at = () => props.entry.model?.[0]?.timestamp
  return (
    <div
      class="mt-3 flex min-w-0 flex-col gap-1 first:mt-0"
      data-topic-from-ultimate={props.entry.id}
    >
      <span class={cn(meta, 'flex items-center gap-1.5')}>
        <CornerDownRight aria-hidden="true" class="size-3 text-brand" />
        from <span class="text-foreground/80">@ultimate</span>
        <span class="text-muted-foreground/50">· routed here for you</span>
      </span>
      <div class="rounded-lg border border-border/70 border-l-2 border-l-brand/50 bg-secondary/40 px-3.5 py-2.5 text-[0.875rem] leading-relaxed">
        <UserText at={at()} text={props.entry.data.text} />
      </div>
    </div>
  )
})

export function AreaStarted(props: SolidEntryProps) {
  const thread = () => {
    if (props.entry.kind !== 'threads.note') return undefined
    const note = props.entry.data as { event?: string; thread?: number } | undefined
    return note?.event === 'started' ? note.thread : undefined
  }
  const state = useDocOf(() => ROOT, TopicsDoc)
  const topic = createMemo(() =>
    Object.values(state()?.topics ?? {}).find((item) => item.thread === thread()),
  )
  return (
    <Show when={thread() !== undefined && topic()} keyed fallback={props.core}>
      {(area) => (
        <div
          class={cn(meta, 'flex min-w-0 items-center gap-2 py-0.5')}
          data-topic-started={area.id}
        >
          <Layers2 aria-hidden="true" class={cn('size-3 shrink-0', accentOf(area, '').text)} />
          <span class="shrink-0">new area</span>
          <AreaName class="shrink" id={area.id} topic={area} />
          <span class="flex-1" />
          <OpenArea class="-my-1" id={area.id} name={area.name} />
        </div>
      )}
    </Show>
  )
}
