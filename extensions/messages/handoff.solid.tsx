import type { EntryRecord } from '@earendil-works/pi-durable'
import type { Message } from '@earendil-works/pi-ai'
import {
  estimateMessageTokens,
  estimateTextAndImageContentTokens,
} from '@earendil-works/pi-ai/utils/estimate'
import { Brain, ChevronRight, Mail, ScrollText } from '@lucide/solid'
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
import { Body, Navigate, useAccentOf } from './card-parts.solid.tsx'
import { InputImages } from './message-images.solid.tsx'
import { HandoffPrompt } from './points.web.ts'
import { Address } from './address.solid.tsx'
import { useStandingName } from './standing-name.solid.tsx'

const first = (entry: EntryRecord | undefined): Message | undefined => entry?.model?.[0]

function Section(props: {
  label: string
  icon: JSX.Element
  detail?: JSX.Element
  tokens?: number
  open?: boolean
  children: JSX.Element
}) {
  return (
    <Collapsible class="group/handoff min-w-0 border-t border-border/60" defaultOpen={props.open}>
      <CollapsibleTrigger
        aria-label={`Handoff ${props.label}`}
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
  const atStart = () => measured() ?? (systemTokens() ?? 0) + briefTokens()
  const systemShown = () => {
    const total = measured()
    return total === undefined ? systemTokens() : Math.max(0, total - briefTokens())
  }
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
    <section
      class={cn('min-w-0 rounded-lg border', accent().edge, accent().fill)}
      data-handoff={props.message.id}
      data-ui="message-card"
    >
      <header class="flex min-w-0 flex-col gap-1 px-3 py-2 font-mono text-[11px] text-muted-foreground">
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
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
        </div>
        <span class="font-sans text-xs">Starts fresh: no history, only what's below.</span>
      </header>
      <Section
        detail={<span class="max-sm:hidden">· sections, skills and tools</span>}
        icon={<ScrollText class="size-3 shrink-0 text-brand" />}
        label="System prompt"
        tokens={systemShown()}
      >
        <Show
          when={props.handoff.system}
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
        icon={<Mail class={cn('size-3 shrink-0', accent().name)} />}
        label="Brief"
        open
        tokens={briefTokens()}
      >
        <Body text={props.message.text} />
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
