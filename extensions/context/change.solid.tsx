import { ChevronRight, RefreshCw, ScrollText, Shrink } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import type { ConversationId, TaskGraphNode } from '@earendil-works/pi-durable'
import { createMemo, For, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  cn,
  events,
  formatDuration,
  formatTime,
  formatTokens,
  keepLast,
  ParkedRuns,
  plural,
  RunStart,
  useAction,
  useConversation,
  useConversationId,
  useDoc,
  useNow,
  useProvided,
  useTasks,
  useTranscript,
} from '@/sdk/solid'
import type { EntryRecord, SolidEntryProps } from '@/sdk/solid'
import { Diff, parsePatch } from '../coding-tools/ui.solid.tsx'
import { promptTokens } from '../../lib/context-usage.shared.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ContextDoc } from '../conversations/refs.ts'
import { ChangeAction, CompactionAction } from './refs.ts'

export const OPEN_BREAKDOWN = 'context:open-breakdown'
import type { Changes, PromptChange } from './refs.ts'

const counted = (changes: Changes, noun: string) =>
  [
    changes.added.length && `+${plural(changes.added.length, noun)}`,
    changes.removed.length && `−${plural(changes.removed.length, noun)}`,
    changes.changed.length && `${plural(changes.changed.length, noun)} changed`,
  ].filter((part) => typeof part === 'string')

export function changeSummary(change: PromptChange) {
  const names = change.sections.map((section) => section.name)
  const shown = names.length > 3 ? [...names.slice(0, 2), `+${names.length - 2} more`] : names
  const parts = [
    ...(shown.length ? [shown.join(', ')] : []),
    ...counted(change.tools, 'tool'),
    ...counted(change.skills, 'skill'),
  ]
  return parts.length ? parts.join(' · ') : 'nothing changed'
}

function Names(props: { label: string; changes: Changes }) {
  const rows = () =>
    [
      ['+', 'text-diff-add', props.changes.added],
      ['−', 'text-diff-del', props.changes.removed],
      ['~', 'text-muted-foreground', props.changes.changed],
    ] as const
  return (
    <Show
      when={
        props.changes.added.length + props.changes.removed.length + props.changes.changed.length
      }
    >
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1">
        <span class="section-label w-16 shrink-0">{props.label}</span>
        <For each={rows()} keyed={(row) => row[0]}>
          {(row) => (
            <For each={row()[2]} keyed={(name) => name}>
              {(name) => (
                <span class={row()[1]}>
                  {row()[0]}
                  {name()}
                </span>
              )}
            </For>
          )}
        </For>
      </div>
    </Show>
  )
}

export function PromptChangeView(props: { change: PromptChange }) {
  return (
    <div class="flex min-w-0 flex-col py-1 font-mono text-[0.7188rem]" data-prompt-change>
      <For each={props.change.sections} keyed={(section) => section.name}>
        {(section) => (
          <Collapsible class="group/section min-w-0">
            <CollapsibleTrigger
              aria-label={`Section ${section().name}`}
              class="flex h-6 w-full items-center gap-2 px-3 text-left hover:bg-accent/40"
            >
              <ChevronRight class="size-3 shrink-0 text-muted-foreground/70 transition-transform group-data-open/section:rotate-90" />
              <span class="min-w-0 truncate text-foreground/85">{section().name}</span>
              <span
                class={
                  section().change === 'added'
                    ? 'text-diff-add'
                    : section().change === 'removed'
                      ? 'text-diff-del'
                      : 'text-muted-foreground'
                }
              >
                {section().change}
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Diff class="mx-3 my-1 max-h-80 rounded-sm" rows={parsePatch(section().patch)} />
            </CollapsibleContent>
          </Collapsible>
        )}
      </For>
      <Names changes={props.change.tools} label="tools" />
      <Names changes={props.change.skills} label="skills" />
    </div>
  )
}

function Rule(props: { children: JSX.Element }) {
  return (
    <span class="flex min-w-0 items-center gap-3 before:h-px before:min-w-4 before:flex-1 before:bg-border/70 after:h-px after:min-w-4 after:flex-1 after:bg-border/70">
      {props.children}
    </span>
  )
}

function entrySummary(entry: EntryRecord) {
  const message = entry.model?.[0]
  if (message?.role !== 'system') return undefined
  const removed = new Set((message.toolsRemoved ?? []).map((tool) => tool.name))
  const added = new Set((message.toolsAdded ?? []).map((tool) => tool.name))
  return changeSummary({
    rebuilt: false,
    sections: Object.keys(message.sections ?? {}).map((name) => ({
      name,
      change: 'changed',
      patch: '',
    })),
    tools: {
      added: [...added].filter((name) => !removed.has(name)),
      removed: [...removed].filter((name) => !added.has(name)),
      changed: [...added].filter((name) => removed.has(name)),
    },
    skills: { added: [], removed: [], changed: [] },
  })
}

function ChangeBody(props: { entry: number }) {
  const change = useAction(ChangeAction, () => ({ entry: props.entry }), { onError: keepLast })
  return (
    <Show
      when={change.data()}
      fallback={
        <p class="px-3 py-2 font-mono text-[0.7188rem] text-muted-foreground/70">
          {change.error() ? 'Could not read the change' : 'Reading the change…'}
        </p>
      }
    >
      {(shown) => <PromptChangeView change={shown()} />}
    </Show>
  )
}

export function rebuiltAfterCompaction(entries: readonly EntryRecord[], entry: EntryRecord) {
  const at = entries.indexOf(entry)
  for (let index = at - 1; index >= 0; index--) {
    const earlier = entries[index]
    if (earlier.conversationId !== entry.conversationId) continue
    if (earlier.kind === 'pi.system') return false
    if (earlier.kind === 'pi.compaction') return true
    if (earlier.kind === 'pi.reset') return false
  }
  return false
}

export function firstPrompt(
  entries: readonly EntryRecord[],
  entry: EntryRecord,
  allLoaded: boolean,
) {
  return (
    allLoaded && !entries.some((earlier) => earlier.kind === 'pi.system' && earlier.id < entry.id)
  )
}

export function SystemChange(props: SolidEntryProps) {
  const transcript = useTranscript()
  const conversation = useConversation()
  const summary = createMemo(() => entrySummary(props.entry))
  const inHandoff = () =>
    handoffOf(transcript(), props.entry.conversationId)?.system?.id === props.entry.id
  const hidden = () =>
    inHandoff() ||
    rebuiltAfterCompaction(transcript(), props.entry) ||
    firstPrompt(transcript(), props.entry, conversation().older === undefined)
  return (
    <Show when={summary() && !hidden()}>
      <Collapsible class="group/system min-w-0" data-system-change={props.entry.id}>
        <CollapsibleTrigger
          aria-label={`System prompt change #${props.entry.id}`}
          class="w-full font-mono text-[0.6875rem] text-muted-foreground/70 hover:text-muted-foreground"
          data-ui="transcript-meta"
        >
          <Rule>
            <span class="flex min-w-0 items-center gap-1.5">
              <ScrollText class="size-3 shrink-0" />
              <span class="shrink-0">system prompt changed</span>
              <span class="min-w-0 truncate">· {summary()}</span>
              <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/system:rotate-90" />
            </span>
          </Rule>
        </CollapsibleTrigger>
        <CollapsibleContent class="mt-2 rounded-md border border-border/70 bg-muted/20">
          <ChangeBody entry={props.entry.id} />
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

const summaryOf = (entry: EntryRecord) => {
  const message = entry.model?.[0]
  const wrapped = message?.role === 'user' ? textOf(message.content) : ''
  const start = wrapped.indexOf('<summary>\n')
  const end = wrapped.lastIndexOf('\n</summary>')
  return start >= 0 && end > start ? wrapped.slice(start + '<summary>\n'.length, end) : wrapped
}

const textOf = (content: string | readonly { type: string; text?: string }[]) =>
  typeof content === 'string'
    ? content
    : content
        .flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
        .join('\n')

const percentOf = (tokens: number, window?: number) =>
  window
    ? `${Math.max(tokens / window < 0.01 ? 0 : 1, Math.round((tokens / window) * 100))}%`
    : undefined

function Meter(props: { tokens: number; window: number; tone: string }) {
  return (
    <span class="relative h-1.5 w-16 overflow-hidden rounded-full bg-muted max-sm:w-10">
      <span
        class={cn('absolute inset-y-0 left-0 rounded-full', props.tone)}
        style={{ width: `${Math.min(100, Math.max(2, (props.tokens / props.window) * 100))}%` }}
      />
    </span>
  )
}

export function CompactionCard(props: SolidEntryProps) {
  const reason = () => (props.entry.data as { reason?: string } | undefined)?.reason
  const at = () => props.entry.model?.[0]?.timestamp
  const transcript = useTranscript()
  const settled = () =>
    transcript().find(
      (entry) =>
        entry.id > props.entry.id &&
        entry.conversationId === props.entry.conversationId &&
        entry.kind === 'pi.assistant' &&
        entry.model?.[0]?.role === 'assistant' &&
        promptTokens(entry.model[0].usage) > 0,
    )?.id
  const change = useAction(CompactionAction, () => ({ entry: props.entry.id }), {
    onError: keepLast,
    on: settled,
  })
  const rebuilt = () => change.data()?.system
  return (
    <section
      class="min-w-0 rounded-md border border-brand/40 bg-brand/5 font-mono text-[0.7188rem] shadow-[0_0_0_4px_color-mix(in_oklab,var(--brand)_6%,transparent)]"
      data-compaction={reason() ?? 'unknown'}
    >
      <header class="flex min-w-0 items-center gap-2 border-b border-brand/20 px-3 py-2 text-foreground">
        <Shrink class="size-3.5 shrink-0 text-brand" />
        <span class="shrink-0 font-medium">Context compacted</span>
        <Show when={reason()}>
          {(shown) => (
            <span class="shrink-0 rounded-sm bg-brand/15 px-1.5 text-[0.6563rem] text-brand">
              {shown()}
            </span>
          )}
        </Show>
        <span class="min-w-0 flex-1 truncate text-muted-foreground max-sm:hidden">
          · context starts fresh here
        </span>
        <span class="flex-1 sm:hidden" />
        <Show when={at()}>
          {(time) => <span class="shrink-0 text-muted-foreground/70">{formatTime(time())}</span>}
        </Show>
      </header>
      <div class="flex min-w-0 flex-col gap-1.5 px-3 py-2.5">
        <Show
          when={change.data()}
          fallback={
            <span class="text-muted-foreground/70">
              {change.error() ? 'Could not read the context sizes' : 'Reading the context sizes…'}
            </span>
          }
        >
          {(sizes) => (
            <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              <span class="flex items-center gap-2 text-[0.8125rem] text-foreground">
                <Show when={sizes().before !== undefined} fallback={<span>?</span>}>
                  <span class="text-muted-foreground line-through decoration-muted-foreground/40">
                    {formatTokens(sizes().before!)}
                  </span>
                </Show>
                <span class="text-brand">→</span>
                <span>
                  {sizes().estimated ? '~' : ''}
                  {formatTokens(sizes().after)}
                </span>
                <span class="text-[0.6875rem] text-muted-foreground">tokens</span>
              </span>
              <Show when={sizes().window}>
                {(window) => (
                  <span class="flex items-center gap-2 text-muted-foreground">
                    <Show when={sizes().before !== undefined}>
                      <Meter
                        tokens={sizes().before!}
                        tone="bg-muted-foreground/50"
                        window={window()}
                      />
                      <span>{percentOf(sizes().before!, window())}</span>
                      <span class="text-brand">→</span>
                    </Show>
                    <Meter tokens={sizes().after} tone="bg-brand/80" window={window()} />
                    <span>
                      {percentOf(sizes().after, window())} of {formatTokens(window())}
                    </span>
                  </span>
                )}
              </Show>
            </div>
          )}
        </Show>
        <span class="font-sans text-xs text-muted-foreground">
          Earlier messages were condensed into the summary below; they stay readable above.
        </span>
      </div>
      <Collapsible class="group/rebuilt min-w-0 border-t border-brand/15">
        <div class="flex min-w-0 items-center gap-2 pr-2">
          <CollapsibleTrigger
            aria-label={`Rebuilt prompt of compaction #${props.entry.id}`}
            class="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-muted-foreground hover:text-foreground"
            disabled={!rebuilt() || changeSummary(rebuilt()!) === 'nothing changed'}
          >
            <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/rebuilt:rotate-90" />
            <RefreshCw class="size-3 shrink-0 text-brand" />
            <span class="min-w-0 shrink-0 truncate text-foreground/85 max-sm:shrink">
              <span class="max-sm:hidden">System prompt, skills and tools rebuilt</span>
              <span class="sm:hidden">Prompt rebuilt</span>
            </span>
            <span class="min-w-0 truncate max-sm:hidden">
              ·{' '}
              {rebuilt()
                ? changeSummary(rebuilt()!) === 'nothing changed'
                  ? 'same sections, skills and tools as before'
                  : changeSummary(rebuilt()!)
                : 'on the next turn'}
            </span>
          </CollapsibleTrigger>
          <Button
            class="h-6 shrink-0 px-2 font-mono text-[0.6875rem] text-muted-foreground"
            onClick={() => events.emit(OPEN_BREAKDOWN, null)}
            size="sm"
            title="Open the context breakdown as of now"
            variant="ghost"
          >
            Context now
          </Button>
        </div>
        <CollapsibleContent class="border-t border-brand/10">
          <Show when={rebuilt()}>{(shown) => <PromptChangeView change={shown()} />}</Show>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible class="group/summary min-w-0 border-t border-brand/15">
        <CollapsibleTrigger
          aria-label={`Summary of compaction #${props.entry.id}`}
          class="flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-muted-foreground hover:text-foreground"
        >
          <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/summary:rotate-90" />
          <span class="text-foreground/85">Summary</span>
          <span class="min-w-0 truncate">
            · {plural(summaryOf(props.entry).split(/\s+/).filter(Boolean).length, 'word')}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent class="border-t border-brand/10 px-3.5 py-2.5 font-sans text-[0.8125rem]">
          <Markdown text={summaryOf(props.entry)} />
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}

type Stage = 'running' | 'queued' | 'paused' | 'retrying' | 'stopping' | 'blocked'

const stages: Record<Stage, readonly [string, string, string]> = {
  running: [
    'Compacting context…',
    'Summarizing earlier messages into a fresh context; this conversation wakes when done.',
    'text-brand',
  ],
  queued: [
    'Compaction queued',
    'Starts once the current step settles; earlier messages then become a summary.',
    'text-brand',
  ],
  paused: ['Compaction paused', 'Held by Pause; it resumes on Play.', 'text-warning'],
  retrying: [
    'Compaction retrying',
    'The summary attempt failed; it tries again shortly.',
    'text-warning',
  ],
  stopping: ['Stopping compaction', 'Stopping; the context stays as it was.', 'text-brand'],
  blocked: [
    'Compaction blocked',
    'This build cannot run this compaction task; it waits for a fix.',
    'text-error',
  ],
}

const stageOf = (task: TaskGraphNode, parked: boolean): Stage => {
  if (task.blocked) return 'blocked'
  if (task.abortRequested) return 'stopping'
  if (task.state.status !== 'running' && task.state.status !== 'completing' && parked)
    return 'paused'
  if (task.state.status === 'sleeping') return 'retrying'
  if (task.state.status === 'pending' || task.state.status === 'waiting') return 'queued'
  return 'running'
}

function Compacting(props: { id: ConversationId; task: TaskGraphNode }) {
  const parked = useProvided(ParkedRuns, () => null)
  const conversation = useConversation()
  const usage = useDoc(ContextDoc)
  const started = useProvided(RunStart, () => props.task.id)
  const stage = () => stageOf(props.task, parked()?.has(props.id) === true)
  const active = () => stage() === 'running'
  const status = () =>
    conversation().live.compactions?.find((item) => item.taskId === props.task.id)
  const phase = () => ('phase' in props.task.state ? props.task.state.phase : undefined)
  const pill = () => status()?.trigger ?? phase()
  const detail = () =>
    [
      status()?.trigger && phase(),
      status() && status()!.attempt > 1 ? `attempt ${status()!.attempt}` : undefined,
    ]
      .filter((part): part is string => Boolean(part))
      .join(' · ')
  const seen = createMemo<{ id: number; at?: number }>((prev) =>
    prev?.id === props.task.id && prev.at !== undefined
      ? prev
      : { id: props.task.id, at: props.task.state.status === 'pending' ? undefined : Date.now() },
  )
  const now = useNow(1000, () => active() || stage() === 'retrying')
  const elapsed = () => now() - (started() ?? seen().at ?? now())
  const until = () => (props.task.state.status === 'sleeping' ? props.task.state.until : undefined)
  return (
    <section
      class="min-w-0 rounded-md border border-dashed border-brand/40 bg-brand/5 font-mono text-[0.7188rem]"
      data-compacting={stage()}
    >
      <header class="flex min-w-0 items-center gap-2 px-3 pt-2 text-foreground">
        <Shrink class={cn('size-3.5 shrink-0', stages[stage()][2])} />
        <Show
          when={active()}
          fallback={<span class="shrink-0 font-medium">{stages[stage()][0]}</span>}
        >
          <Shimmer class="shrink-0 font-medium">{stages[stage()][0]}</Shimmer>
        </Show>
        <Show when={pill()}>
          {(shown) => (
            <span class="shrink-0 rounded-sm bg-brand/15 px-1.5 text-[0.6563rem] text-brand">
              {shown()}
            </span>
          )}
        </Show>
        <Show when={props.task.blocked}>
          {(reason) => (
            <span class="min-w-0 truncate text-error">· {reason().replaceAll('_', ' ')}</span>
          )}
        </Show>
        <Show when={!props.task.blocked && detail()}>
          {(shown) => (
            <span class="min-w-0 truncate text-muted-foreground max-sm:hidden">· {shown()}</span>
          )}
        </Show>
        <span class="flex-1" />
        <Show when={active() && elapsed() >= 1000}>
          <span class="shrink-0 text-muted-foreground/70 tabular-nums">
            {formatDuration(elapsed())}
          </span>
        </Show>
        <Show when={until() !== undefined && until()! > now()}>
          <span class="shrink-0 text-warning tabular-nums">
            in {formatDuration(until()! - now())}
          </span>
        </Show>
      </header>
      <div class="flex min-w-0 flex-col gap-1.5 px-3 pt-1.5 pb-2.5">
        <Show when={usage()?.tokens !== undefined}>
          <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
            <span>
              <span class="text-foreground">
                {usage()!.estimated ? '~' : ''}
                {formatTokens(usage()!.tokens!)}
              </span>{' '}
              tokens in context
            </span>
            <Show when={usage()?.window}>
              {(window) => (
                <span class="flex items-center gap-2">
                  <Meter tokens={usage()!.tokens!} tone="bg-brand/65" window={window()} />
                  {percentOf(usage()!.tokens!, window())} of {formatTokens(window())}
                </span>
              )}
            </Show>
          </div>
        </Show>
        <span class="font-sans text-xs text-muted-foreground">{stages[stage()][1]}</span>
      </div>
    </section>
  )
}

export function CompactingCard() {
  const id = useConversationId()
  const graph = useTasks()
  const task = createMemo(() =>
    Object.values(graph()?.tasks ?? {}).find(
      (node) => node.conversationId === id() && node.kind === 'pi.compaction',
    ),
  )
  return <Show when={task()}>{(shown) => <Compacting id={id()!} task={shown()} />}</Show>
}
