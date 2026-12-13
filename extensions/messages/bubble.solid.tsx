import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { For, Show, createMemo } from 'solid-js'
import { ChevronRight, CornerDownRight } from '@lucide/solid'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { plainLine, plainText } from '@/components/markdown/plain.ts'
import { MessageEntry } from '../entries/refs.ts'
import { answerable } from '../../lib/message-state.shared.ts'
import { choices, position } from './card-state.web.ts'
import {
  MessageActions,
  UserText,
  ROOT,
  cn,
  formatAgo,
  useDocOf,
  useNow,
  useTranscript,
} from '@/sdk/solid'
import { AgentMark, AgentTitle, useConcluded } from '../conversations/ui.solid.tsx'
import { accentOf } from './accent.web.ts'
import { Address } from './address.solid.tsx'
import { Answers, Body, Navigate, openMessage, useAccentOf } from './card-parts.solid.tsx'
import { answerTo, isDismissal, sentStatus } from './data.web.ts'
import { MessageImages } from './message-images.solid.tsx'
import { MessagesDoc } from './refs.ts'
import type { Message, Question } from './refs.ts'
import { useStandingName } from './standing-name.solid.tsx'

export function Bubble(props: {
  from: ConversationId
  message?: Message
  text?: string
  running: boolean
  entry?: EntryRecord
  at?: number
  archived?: Pick<Message, 'id' | 'questions'>
}) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const accent = useAccentOf(() => props.from)
  const status = () => sentStatus(props.message, props.running)
  const writing = () => props.running && !props.message && !props.text
  const transcript = useTranscript()
  const card = () => props.message ?? props.archived
  const answer = createMemo(() => {
    const question = card()
    if (!question) return undefined
    const recent = answerTo(log()?.messages ?? [], question)
    if (recent || !props.archived) return recent
    const entry = transcript().findLast(
      (e) => MessageEntry.is(e) && e.data.from === 'user' && e.data.re === question.id,
    )
    const input = entry?.model?.[0]
    return MessageEntry.is(entry) && input?.role === 'user'
      ? { ...entry.data, at: input.timestamp }
      : undefined
  })
  const concluded = useConcluded()
  const editable = () =>
    props.message && answerable(props.message, !concluded().includes(props.from))
  const folded = () => {
    const reply = answer()
    return (
      props.message?.state === 'dismissed' || (props.archived && (!reply || isDismissal(reply)))
    )
  }
  const label = () => {
    if (status() === 'replaced') return 'Superseded'
    if (answer()?.via) return 'Dismissed by @ultimate'
    return answer() || status() === 'dismissed' ? 'Dismissed' : 'Closed'
  }
  const extra = () => (card()?.questions?.length ?? 0) - 1
  const body = () => (
    <>
      <div class="[&>div]:px-0 [&>div]:pt-1.5 [&>div]:pb-0">
        <Show when={props.text !== undefined && props.text.trim() !== card()?.questions?.[0]?.text}>
          <Body
            pending={writing() ? 'Writing you a message…' : undefined}
            text={props.text ?? ''}
          />
        </Show>
      </div>
      <div
        class="mt-3 overflow-hidden rounded-lg border border-border/70 bg-card/60 empty-row [&>:first-child]:border-t-0"
        data-ui="message-card-body"
      >
        <Show when={props.message?.images}>
          {(images) => <MessageImages conversation={props.from} entry={images().entry} />}
        </Show>
        <Show when={(!folded() || editable()) && props.message}>
          {(item) => <Answers message={item()} />}
        </Show>
        <Show when={answer()?.via || (!editable() && (answer() || folded()))}>
          <History
            questions={editable() ? [] : (card()?.questions ?? [])}
            id={card()!.id}
            answer={answer()}
            closed={!!folded()}
          />
        </Show>
        <Show when={status() === 'failed' || status() === 'stopped' || props.message?.error}>
          <footer class="border-t border-border/60 px-3 py-1.5 font-mono text-[0.6875rem] text-destructive">
            {props.message?.error ?? status()}
          </footer>
        </Show>
      </div>
    </>
  )
  return (
    <section
      class="group/bubble mt-2 w-full min-w-0"
      data-message-outgoing={card()?.id}
      data-compact-bubble
      data-sender={accent() === accentOf('ultimate') ? 'ultimate' : undefined}
      data-ui="message-card"
    >
      <BubbleHeader
        message={card()?.id}
        at={props.at ?? props.message?.at}
        entry={props.entry}
        from={props.from}
        text={props.text}
      />
      <Show when={folded()} fallback={body()}>
        <Collapsible class="mt-1.5">
          <CollapsibleTrigger
            aria-label={`Review ${label().toLowerCase()} question card ${card()?.id}`}
            class="group flex min-h-9 w-full max-md:min-h-11 items-center gap-2 rounded-md border border-border/70 bg-card/60 px-3 py-2 text-left font-mono text-[0.6875rem] text-muted-foreground hover:bg-muted/40 aria-expanded:[&>svg]:rotate-90"
          >
            <ChevronRight class="size-3.5 shrink-0" />
            <span class="shrink-0">{label()}</span>
            <span class="truncate font-sans text-xs text-foreground/80">
              {card()?.questions?.[0]?.text ?? props.text}
            </span>
            <Show when={extra() > 0}>
              <span>+{extra()}</span>
            </Show>
            <Show when={editable()}>
              <span class="ml-auto group-aria-expanded:hidden">Reopen</span>
            </Show>
          </CollapsibleTrigger>
          <CollapsibleContent>{body()}</CollapsibleContent>
        </Collapsible>
      </Show>
    </section>
  )
}

export function BubbleHeader(props: {
  from: ConversationId
  entry?: EntryRecord
  at?: number
  text?: string
  message?: number
}) {
  const name = useStandingName(() => props.from)
  const accent = useAccentOf(() => props.from)
  const time = () => {
    const stored = props.entry?.model?.[0]
    return props.at ?? (stored && 'timestamp' in stored ? stored.timestamp : 0)
  }
  return (
    <header class="flex h-6 min-w-0 items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
      <Show
        when={name()}
        fallback={
          <span class={cn('flex min-w-0 font-semibold', accent().name)}>
            <Address id={props.from} mark />
          </span>
        }
      >
        {(agent) => (
          <span class="flex shrink-0 items-center gap-2" title={`@${agent()}`}>
            <AgentMark name={agent()} />
            <span
              class={cn(
                'font-sans text-[0.8125rem] font-semibold tracking-[-0.005em]',
                accent().name,
              )}
            >
              <AgentTitle name={agent()} />
            </span>
          </span>
        )}
      </Show>
      <Show
        when={props.entry}
        fallback={
          <Show when={props.at !== undefined}>
            <Time at={props.at!} class="ml-auto shrink-0" />
          </Show>
        }
      >
        {(entry) => (
          <MessageActions
            bubble
            class="ml-auto min-w-0 flex-nowrap justify-end overflow-hidden whitespace-nowrap"
            entry={entry()}
            name={props.message === undefined ? undefined : `board message #${props.message}`}
            text={props.text ?? ''}
            timestamp={time()}
          />
        )}
      </Show>
    </header>
  )
}

function Time(props: { at: number; class: string }) {
  const now = useNow(60_000)
  return (
    <time
      class={props.class}
      datetime={new Date(props.at).toISOString()}
      title={new Date(props.at).toLocaleString()}
    >
      {formatAgo(props.at, now())}
    </time>
  )
}

type Receipt = Pick<Message, 'id' | 'at' | 'via' | 'response' | 'text'>

function History(props: { id: number; answer?: Receipt; questions: Question[]; closed: boolean }) {
  const via = () => props.answer?.via
  const response = () => props.answer?.response
  const accent = accentOf('user')
  return (
    <div class="border-t border-border/60 px-3 py-2.5" data-compact-answer={props.answer?.id}>
      <Show when={(!props.closed || via()) && props.answer}>
        {(reply) => (
          <div class="mb-1 flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
            <CornerDownRight class={cn('size-3.5 shrink-0', accent.name)} />
            <span class={cn('font-semibold', accent.name)}>
              {via()
                ? `@ultimate ${props.closed ? 'dismissed it' : 'answered'} for you`
                : 'You answered'}
            </span>
            <Show when={via()?.entry}>
              {(entry) => (
                <Navigate
                  aria-label={`Read your message #${entry()} behind answer ${reply().id}`}
                  data-settled-from={entry()}
                  onClick={() => openMessage(via()!.conversation, { entry: entry() })}
                >
                  from your message
                </Navigate>
              )}
            </Show>
            <Time at={reply().at} class="ml-auto" />
          </div>
        )}
      </Show>
      <For each={props.questions} keyed={false}>
        {(question, index) => {
          const number = () => position(question(), index)
          const selected = () =>
            response()?.answers.find((a) => a.question === question().text.trim())?.answer
          const values = () => [selected() ?? []].flat()
          const scale = () => question().scale
          return (
            <div class="flex gap-2 py-1.5 text-[0.8125rem] leading-snug">
              <span class="min-w-4 pt-0.5 font-mono text-[0.6875rem] text-muted-foreground">
                {number()}
              </span>
              <div class="min-w-0 flex-1 break-words">
                <Show
                  when={question().kind !== 'text'}
                  fallback={<Markdown text={question().text} />}
                >
                  <Collapsible>
                    <CollapsibleTrigger
                      aria-label={`Options for question ${number()} · message ${props.id}`}
                      class="flex w-full items-start justify-between gap-2 text-left hover:text-brand aria-expanded:[&>svg]:rotate-90"
                    >
                      {plainLine(question().text)}
                      <ChevronRight class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    </CollapsibleTrigger>
                    <CollapsibleContent class="my-2 space-y-1.5 border-l border-border pl-3 text-xs text-muted-foreground">
                      <Show when={question().text.includes('\n')}>
                        <Markdown class="mb-2.5 text-foreground/85" text={question().text} />
                      </Show>
                      <For each={choices(question())}>
                        {(option) => (
                          <div>
                            <span
                              class={
                                values().includes(option.label) ? 'font-medium text-brand' : ''
                              }
                            >
                              {option.key && `${option.key}. `}
                              {option.label}
                            </span>
                            {option.label === String(scale()?.min) &&
                              scale()?.low &&
                              ` · ${scale()?.low}`}
                            {option.label === String(scale()?.max) &&
                              scale()?.high &&
                              ` · ${scale()?.high}`}
                            {option.detail && ` · ${plainText(option.detail)}`}
                            {option.recommended && ' · recommended'}
                            {option.preview && <Markdown text={option.preview} />}
                          </div>
                        )}
                      </For>
                    </CollapsibleContent>
                  </Collapsible>
                </Show>
                <Show when={response()}>
                  <Show
                    when={selected()}
                    fallback={
                      <span class="mt-0.5 block text-xs text-muted-foreground">Skipped</span>
                    }
                  >
                    <UserText
                      at={props.answer?.at}
                      class="mt-0.5 text-brand"
                      text={values().join(', ')}
                    />
                  </Show>
                </Show>
              </div>
            </div>
          )
        }}
      </For>
      <Show when={response() ? response()?.note : (!props.closed || via()) && props.answer?.text}>
        {(text) => (
          <UserText
            at={props.answer?.at}
            class="mt-1.5 border-t border-border/60 pt-2 text-[0.8125rem]"
            text={text()}
          />
        )}
      </Show>
    </div>
  )
}
