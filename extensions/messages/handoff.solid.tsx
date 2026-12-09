import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import type { Message } from '@earendil-works/pi-ai'
import {
  estimateMessageTokens,
  estimateTextAndImageContentTokens,
} from '@earendil-works/pi-ai/utils/estimate'
import { Brain, ChevronRight, History, Mail, MessagesSquare, ScrollText } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  cn,
  events,
  formatTime,
  formatTokens,
  Provided,
  ROOT,
  switchConversation,
  useConversationId,
  useDoc,
  useDocOf,
} from '@/sdk/solid'
import { promptTokens } from '../../lib/context-usage.shared.ts'
import { ContextDoc } from '../conversations/refs.ts'
import type { DeliveredMessage } from '../entries/refs.ts'
import type { Handoff } from '../lineage/ui.solid.tsx'
import { MemoryDoc, useOpenMemory } from '../lineage/ui.solid.tsx'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import type { Accent } from './accent.web.ts'
import { accentOf } from './accent.web.ts'
import { Body, Navigate, useAccentOf } from './card-parts.solid.tsx'
import { InputImages } from './message-images.solid.tsx'
import { HandoffPrompt } from './points.web.ts'
import { Address } from './address.solid.tsx'
import { useStandingName } from './standing-name.solid.tsx'

const first = (entry: EntryRecord | undefined): Message | undefined => entry?.model?.[0]

function Section(props: {
  label: string
  name?: string
  icon: JSX.Element
  detail?: JSX.Element
  tokens?: number
  open?: boolean
  children: JSX.Element
}) {
  return (
    <Collapsible class="group/handoff min-w-0 border-t border-border/60" defaultOpen={props.open}>
      <CollapsibleTrigger
        aria-label={`${props.name ?? 'Handoff'} ${props.label}`}
        class="flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left font-mono text-[11.5px] text-muted-foreground hover:text-foreground"
      >
        <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/handoff:rotate-90" />
        {props.icon}
        <span class="shrink-0 text-foreground/85">{props.label}</span>
        <span class="min-w-0 flex-1 truncate">{props.detail}</span>
        <Show when={props.tokens}>
          {(tokens) => <span class="shrink-0 tabular-nums">{formatTokens(tokens())}</span>}
        </Show>
      </CollapsibleTrigger>
      <CollapsibleContent class="border-t border-border/40">{props.children}</CollapsibleContent>
    </Collapsible>
  )
}

export function HandoffCard(props: { handoff: Handoff; message: DeliveredMessage }) {
  const receiver = useConversationId()
  const accent = useAccentOf(() => props.message.from)
  const standing = useStandingName(() => props.message.from)
  const at = () => first(props.handoff.brief)?.timestamp
  function openSource() {
    const from = props.message.from
    const back = receiver()
    if (back === undefined || typeof from !== 'number') return
    events.emit('subagents:source', {
      target: { conversation: from },
      back: { conversation: back },
    })
    switchConversation(from)
  }
  return (
    <StartCard
      accent={accent()}
      brief={{ label: 'Brief', icon: Mail, text: props.message.text }}
      data={{ 'data-handoff': String(props.message.id) }}
      handoff={props.handoff}
      header={
        <>
          <Mail class={cn('size-3.5 shrink-0', accent().name)} />
          <span class="shrink-0 font-medium text-foreground">Handoff</span>
          <span class="shrink-0">· started by</span>
          <span class={cn('flex min-w-0 font-semibold', accent().name)}>
            <Address id={props.message.from} mark remote={props.message.remote} />
          </span>
          <Show when={standing() && typeof props.message.from === 'number'}>
            <span class="shrink-0">#{props.message.from}</span>
          </Show>
          <Show when={at()}>{(time) => <span class="shrink-0">· {formatTime(time())}</span>}</Show>
          <Show when={typeof props.message.from === 'number'}>
            <Navigate
              aria-label={`Source conversation #${props.message.from} of handoff ${props.message.id}`}
              class="ml-auto"
              onClick={openSource}
            >
              Source
            </Navigate>
          </Show>
        </>
      }
    />
  )
}

export function ThreadStartCard(props: {
  handoff: Handoff
  source: ConversationId
  summary?: string
  onOpenSource: () => void
}) {
  const accent = () => accentOf('user')
  const text = () => {
    const message = first(props.handoff.brief)
    if (message?.role !== 'user') return ''
    return typeof message.content === 'string'
      ? message.content
      : message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
  }
  const inherited = () => {
    const answer = props.handoff.inherited?.model?.[0]
    return answer?.role === 'assistant' ? promptTokens(answer.usage) + answer.usage.output : 0
  }
  return (
    <StartCard
      accent={accent()}
      before={
        <Section
          detail={<span>· #{props.source} before the fork</span>}
          icon={<History class="size-3 shrink-0 text-brand" />}
          label="So far"
          name="Thread"
          open
        >
          <Show
            when={props.summary}
            fallback={
              <Shimmer as="p" class="px-3 py-2.5 font-mono text-[11.5px]">
                Summarising what came before…
              </Shimmer>
            }
          >
            {(summary) => <Body class="py-2.5 text-muted-foreground" text={summary()} />}
          </Show>
        </Section>
      }
      brief={{ label: 'First message', icon: MessagesSquare, text: text() }}
      data={{ 'data-thread-start': String(props.handoff.brief.id) }}
      promptAt={props.handoff.system ?? props.handoff.brief}
      estimate={inherited()}
      handoff={props.handoff}
      name="Thread"
      header={
        <>
          <MessagesSquare class={cn('size-3.5 shrink-0', accent().name)} />
          <span class="shrink-0 font-medium text-foreground">Thread</span>
          <span class="shrink-0">· of</span>
          <span class="flex min-w-0 font-semibold text-foreground/85">
            <Address id={props.source} mark />
          </span>
          <Show when={first(props.handoff.brief)?.timestamp}>
            {(time) => <span class="shrink-0">· {formatTime(time())}</span>}
          </Show>
          <Navigate
            aria-label={`Source conversation #${props.source} of thread start ${props.handoff.brief.id}`}
            class="ml-auto"
            onClick={() => props.onOpenSource()}
          >
            Source
          </Navigate>
        </>
      }
    />
  )
}

function StartCard(props: {
  handoff: Handoff
  accent: Accent
  header: JSX.Element
  before?: JSX.Element
  brief: { label: string; icon: typeof Mail; text: string }
  estimate?: number
  promptAt?: EntryRecord
  name?: string
  data: Record<`data-${string}`, string>
}) {
  const usage = useDoc(ContextDoc)
  const memory = useDocOf(() => ROOT, MemoryDoc)
  const openMemory = useOpenMemory()
  const memories = () => Object.keys(memory()?.memories ?? {}).length
  const system = () => first(props.handoff.system)
  const systemTokens = () => (system() ? estimateMessageTokens(system()!) : undefined)
  const briefTokens = () => {
    const brief = first(props.handoff.brief)
    return brief?.role === 'user' ? estimateTextAndImageContentTokens(brief.content) : 0
  }
  const answer = () => first(props.handoff.answer)
  const measured = () => {
    const message = answer()
    return message?.role === 'assistant' && promptTokens(message.usage) > 0
      ? promptTokens(message.usage)
      : undefined
  }
  const atStart = () =>
    measured() ??
    (props.estimate ? props.estimate + briefTokens() : (systemTokens() ?? 0) + briefTokens())
  const systemShown = () => {
    const total = measured()
    return total === undefined || props.estimate
      ? systemTokens()
      : Math.max(0, total - briefTokens())
  }
  const name = () => props.name ?? 'Handoff'
  const Icon = (iconProps: { class: string }) => {
    const Brief = props.brief.icon
    return <Brief class={iconProps.class} />
  }
  return (
    <section
      {...props.data}
      class={cn('min-w-0 rounded-lg border', props.accent.edge, props.accent.fill)}
      data-ui="message-card"
    >
      <header class="flex min-w-0 flex-col px-3 py-2 font-mono text-[11px] text-muted-foreground">
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{props.header}</div>
      </header>
      {props.before}
      <Section
        detail={<span class="max-sm:hidden">· sections, skills and tools</span>}
        icon={<ScrollText class="size-3 shrink-0 text-brand" />}
        label="System prompt"
        name={name()}
        tokens={systemShown()}
      >
        <Show
          when={props.promptAt ?? props.handoff.system}
          fallback={
            <p class="px-3 py-2 font-mono text-[11.5px] text-muted-foreground/70">
              Written at the first request.
            </p>
          }
        >
          {(entry) => (
            <div class="max-h-[60vh] overflow-y-auto pb-2 font-mono text-[11.5px]">
              <Provided input={{ entry: entry().id }} last point={HandoffPrompt} />
            </div>
          )}
        </Show>
      </Section>
      <div class="flex min-w-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 font-mono text-[11.5px] text-muted-foreground">
        <span class="size-3 shrink-0" />
        <Brain class="size-3 shrink-0 text-brand" />
        <span class="shrink-0 text-foreground/85">Project memory</span>
        <span class="min-w-0 flex-1 truncate">
          · {memories() === 1 ? '1 memory' : `${memories()} memories`}
          <span class="max-sm:hidden"> · read on demand with the memory tool</span>
        </span>
        <Navigate class="shrink-0" onClick={() => openMemory()}>
          Open
        </Navigate>
      </div>
      <Section
        detail={<span>· in full</span>}
        icon={<Icon class={cn('size-3 shrink-0', props.accent.name)} />}
        label={props.brief.label}
        name={name()}
        open
        tokens={briefTokens()}
      >
        <Body text={props.brief.text} />
        <InputImages entry={props.handoff.brief} />
      </Section>
      <footer class="flex min-w-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 font-mono text-[11.5px] text-muted-foreground tabular-nums">
        <span class="text-foreground/85">Context at start</span>
        <span>
          {measured() === undefined ? '~' : ''}
          {formatTokens(atStart())}
          <Show when={usage()?.window}>{(window) => <> of {formatTokens(window())}</>}</Show>
        </span>
        <Show when={measured() === undefined}>
          <span class="truncate text-muted-foreground/70">· estimated until the first answer</span>
        </Show>
      </footer>
    </section>
  )
}
