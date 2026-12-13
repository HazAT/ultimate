import { ArrowLeft, Bot, ExternalLink, GitBranch } from '@lucide/solid'
import { createMemo, createSignal, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button, buttonVariants } from '@/components/ui/button.solid.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  cn,
  column,
  errorMessage,
  events,
  formatAgo,
  showSurface,
  switchConversation,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { Answers, Body, MessageImages, MessageSource } from '../messages/ui.solid.tsx'
import type { Message } from '../messages/refs.ts'
import type { JSX } from '@solidjs/web'
import {
  amber,
  asOneParagraph,
  knownShape,
  late,
  lead,
  lookOf,
  messageText,
  placeOf,
  previewUrl,
  senderOf,
  since,
  tagOf,
  titleOf,
} from './items.web.ts'
import {
  ItemActions,
  LookIcon,
  SourceName,
  UrgentMark,
  askSource,
  opensNewTab,
  looks,
  readOnlyOf,
} from './item.solid.tsx'
import type { Entry, Look, Place } from './items.web.ts'
import type { InboxSource } from './points.web.ts'
import type { Item } from './refs.ts'

function OpenIn(props: {
  href: string | undefined
  label: string
  name: string
  icon?: JSX.Element
  class?: string
}) {
  const reachable = () => (props.href && /^https?:\/\//.test(props.href) ? props.href : undefined)
  return (
    <Show
      when={reachable()}
      fallback={
        <Tooltip>
          <TooltipTrigger
            aria-label={props.name}
            render={(trigger) => (
              <span
                {...trigger}
                aria-disabled="true"
                class={cn(
                  buttonVariants({ size: 'sm', variant: 'ghost' }),
                  'text-muted-foreground opacity-50',
                  props.class,
                )}
              />
            )}
          >
            {props.icon}
            {props.name}
          </TooltipTrigger>
          <TooltipContent side="top">{props.label} cannot be reached from this page</TooltipContent>
        </Tooltip>
      }
    >
      {(href) => (
        <Button
          class={cn('text-muted-foreground', props.class)}
          render={(attrs) => (
            <a {...attrs} aria-label={props.name} href={href()} rel="noreferrer" />
          )}
          size="sm"
          variant="ghost"
        >
          {props.icon}
          {props.name}
        </Button>
      )}
    </Show>
  )
}

function Where(props: { place: Place | undefined; fallback: JSX.Element }) {
  return (
    <Show when={props.place} fallback={props.fallback}>
      {(place) => (
        <>
          <SourceName place={place()} />
          <Show when={place().offline}>
            <span>offline</span>
          </Show>
          <span>·</span>
        </>
      )}
    </Show>
  )
}

function OwnCard(props: {
  item: Item
  source: InboxSource | undefined
  place: Place | undefined
  urgent: boolean
  dismissed: boolean
  look: Look
  now: number
  branch: () => JSX.Element
}) {
  const time = () => new Date(props.item.at)
  return (
    <section
      class={cn(
        'min-w-0 rounded-md border border-border border-l-2 bg-muted/20',
        looks[props.look].rule,
      )}
      data-inbox-look={props.look}
    >
      <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-4 py-2 font-mono text-[0.6875rem] text-muted-foreground">
        <LookIcon look={props.look} />
        <Where fallback={null} place={props.place} />
        <span class="truncate">{props.dismissed ? 'Dismissed' : looks[props.look].word}</span>
        <Show when={props.urgent}>
          <UrgentMark />
        </Show>
        <time
          class="ml-auto shrink-0 tabular-nums"
          datetime={time().toISOString()}
          title={since(props.look, props.item.at)}
        >
          {formatAgo(props.item.at, props.now, { ago: true })}
        </time>
      </header>
      <Markdown
        class="px-4 py-4 text-[0.9375rem] leading-6 text-foreground/90"
        text={asOneParagraph(props.item.text)}
        without={['img']}
      />
      <Show
        when={!props.dismissed}
        fallback={<div class="px-3 pb-2 empty:hidden">{props.branch()}</div>}
      >
        <footer class="border-t border-border/60 px-3 py-2">
          <ItemActions item={props.item} source={props.source}>
            {props.branch()}
          </ItemActions>
        </footer>
      </Show>
    </section>
  )
}

export function Reading(props: { entry: Entry; now: number; phone: boolean; onBack: () => void }) {
  const message = () => props.entry.message
  const source = () => props.entry.source
  const place = createMemo(() => placeOf(props.entry))
  const known = createMemo(() => !source() || !message() || knownShape(message()!))
  const text = createMemo(() => {
    const item = props.entry
    return item.message ? lead(messageText(item.message)) : { title: titleOf(item), body: '' }
  })
  const preview = createMemo(() => message() && previewUrl(messageText(message()!)))
  const images = createMemo(() => {
    const item = message()
    return !source() && item?.images && typeof item.from === 'number'
      ? { from: item.from, entry: item.images.entry }
      : undefined
  })
  const sourceImages = () => (source() && message()?.images?.count) || 0
  const sender = createMemo(() => senderOf(props.entry))
  const transport: MessageSource = {
    get key() {
      return props.entry.source!.key
    },
    answer: (reply, keepalive) =>
      props.entry.source!.answer(props.entry.message!.id, reply, keepalive),
    dismiss: () => props.entry.source!.dismiss(props.entry.message!.id),
    get readOnly() {
      return readOnlyOf(props.entry.source)
    },
  }
  const [askError, setAskError] = createSignal<string>()
  const askAbout = (from: InboxSource, item: Message, newTab: boolean) => {
    const { conversation } = sender()
    const asker = conversation === undefined ? '' : ` from #${conversation}`
    const asked = (item.questions ?? []).map(
      (question) =>
        `- ${question.text}${(question.options ?? []).map((option, index) => `${index ? ';' : ':'} (${option.key ?? index + 1}) ${option.label}`).join('')}`,
    )
    setAskError(undefined)
    return askSource(
      from,
      [
        `About your open question to me, message ${item.id}${asker}:`,
        messageText(item),
        ...(asked.length ? [`Its questions:\n${asked.join('\n')}`] : []),
      ]
        .filter(Boolean)
        .join('\n\n'),
      newTab,
    ).catch((cause: unknown) => setAskError(errorMessage(cause)))
  }
  const time = createMemo(() => new Date(props.entry.at))
  const openBranch = () => {
    const { conversation } = sender()
    if (conversation === undefined) return
    const item = message()
    if (item) events.emit('messages:open', { conversation, message: item.id })
    showSurface('agent')
    switchConversation(conversation)
  }
  const branchButton = () => (
    <Show
      when={!props.entry.item && sender().conversation}
      fallback={
        <Show when={props.entry.dismissed && source()}>
          {(from) => (
            <OpenIn
              href={from().open({ key: props.entry.key.slice(from().key.length + 1) })}
              label={from().label}
              name={`Open in ${from().label}`}
            />
          )}
        </Show>
      }
    >
      {(conversation) => (
        <Show
          when={source()}
          fallback={
            <Button class="text-muted-foreground" onClick={openBranch} size="sm" variant="ghost">
              <GitBranch class="size-3.5" /> Open in branch #{conversation()}
            </Button>
          }
        >
          {(from) => (
            <OpenIn
              href={from().open({ conversation: conversation() })}
              icon={<GitBranch class="size-3.5" />}
              label={from().label}
              name={`Open in ${from().label} #${conversation()}`}
            />
          )}
        </Show>
      )}
    </Show>
  )
  const plainCard = (from: InboxSource, question: Message) => (
    <div
      class="overflow-hidden rounded-lg border border-border/70 bg-card/60"
      data-inbox-plain={question.id}
    >
      <Body text={messageText(question)} />
      <div class="border-t border-border/60 px-3 py-2.5">
        <OpenIn
          href={from.open({ key: `message:${question.id}` })}
          icon={<ExternalLink class="size-3.5" />}
          label={from.label}
          name={`Open in ${from.label} to answer`}
        />
      </div>
    </div>
  )
  const questionView = () => (
    <>
      <header class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <Where
          fallback={
            <Show when={sender().conversation} fallback={sender().from}>
              {(conversation) => (
                <>
                  <ConversationRef id={conversation()} />
                  <span>·</span>
                </>
              )}
            </Show>
          }
          place={place()}
        />
        <span class="shrink-0 rounded border border-border/70 px-1 font-mono text-[0.625rem] leading-4 text-muted-foreground">
          {tagOf(props.entry)}
        </span>
        <Show when={props.entry.urgent}>
          <UrgentMark />
        </Show>
        <span class="ml-auto flex items-center gap-1">
          <Show when={!props.entry.dismissed && !props.entry.item?.quiet}>waited</Show>
          <time
            class={cn(
              'shrink-0 font-mono text-[0.6875rem] tabular-nums',
              !props.entry.dismissed &&
                !props.entry.item?.quiet &&
                late(lookOf(props.entry), props.entry.at, props.now) &&
                amber,
            )}
            datetime={time().toISOString()}
            title={
              props.entry.dismissed
                ? `Dismissed ${time().toLocaleString()}`
                : since(lookOf(props.entry), props.entry.at)
            }
          >
            {formatAgo(props.entry.at, props.now)}
          </time>
        </span>
      </header>
      <Show when={known() || props.entry.dismissed}>
        <h2 class="mt-3 text-[1.0625rem] leading-7 font-semibold tracking-[-0.01em]">
          <Markdown text={asOneParagraph(text().title)} without={['img']} />
        </h2>
        <Show when={text().body}>
          {(body) => <Body class="mt-1 px-0 py-0 text-[0.9375rem] leading-6" text={body()} />}
        </Show>
      </Show>
      <Show when={images()}>
        {(image) => (
          <div class="mt-4 overflow-hidden rounded-lg border border-border/70 bg-card/60 [&>div]:border-t-0">
            <MessageImages conversation={image().from} entry={image().entry} />
          </div>
        )}
      </Show>
      <Show when={sourceImages() > 0 && source()}>
        {(from) => (
          <p class="mt-4 flex items-center gap-1 font-mono text-[0.6875rem] text-muted-foreground">
            {sourceImages() === 1 ? '1 image' : `${sourceImages()} images`} ·
            <OpenIn
              class="h-auto px-1 py-0 font-mono text-[0.6875rem]"
              href={from().open({ conversation: sender().conversation })}
              label={from().label}
              name={`Open in ${from().label}`}
            />
          </p>
        )}
      </Show>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <Show when={!props.entry.dismissed && preview()}>
          {(url) => (
            <Button
              render={(attrs) => (
                <a
                  {...attrs}
                  aria-label="Open preview"
                  href={url()}
                  rel="noreferrer"
                  target="_blank"
                />
              )}
              size="sm"
              variant="outline"
            >
              <ExternalLink class="size-3.5" /> Open preview
            </Button>
          )}
        </Show>
        {branchButton()}
        <Show when={!props.entry.dismissed && source()}>
          {(from) => (
            <Button
              aria-label={`Ask ${from().label}'s @ultimate about message ${message()!.id}`}
              class="text-muted-foreground"
              onClick={(event) => askAbout(from(), message()!, opensNewTab(event))}
              size="sm"
              variant="ghost"
            >
              <Bot class="size-3.5" /> Ask {from().label}'s @ultimate about it
            </Button>
          )}
        </Show>
        <Show when={askError()}>
          <p role="alert" class="w-full font-mono text-[0.6875rem] text-error">
            {askError()}
          </p>
        </Show>
      </div>
      <Show when={!props.entry.dismissed}>
        <div class={props.phone ? 'mt-5' : 'mt-6'}>
          <Show when={message()} fallback={props.entry.item?.pane}>
            {(question) => (
              <Show when={known()} fallback={plainCard(source()!, question())}>
                <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
                  <Show
                    when={source()}
                    fallback={<Answers keys={!props.phone} message={question()} />}
                  >
                    <MessageSource value={transport}>
                      <Answers keys={!props.phone} message={question()} />
                    </MessageSource>
                  </Show>
                </div>
              </Show>
            )}
          </Show>
        </div>
      </Show>
    </>
  )
  return (
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col"
      data-inbox-item={source() ? props.entry.key : (message()?.id ?? props.entry.key)}
    >
      <Show when={props.phone}>
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2">
          <Button
            aria-label="Back to the inbox"
            onClick={() => props.onBack()}
            size="icon"
            variant="ghost"
          >
            <ArrowLeft class="size-4" />
          </Button>
          <span class="section-label">Inbox</span>
        </div>
      </Show>
      <div class="relative min-h-0 flex-1 overflow-y-auto">
        <div
          class={
            props.phone
              ? 'px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
              : cn(column(), 'pt-8 pb-12')
          }
        >
          <Show when={props.entry.own} fallback={questionView()}>
            {(item) => (
              <OwnCard
                branch={branchButton}
                dismissed={!!props.entry.dismissed}
                item={item()}
                look={lookOf(props.entry)!}
                now={props.now}
                place={place()}
                source={source()}
                urgent={!!props.entry.urgent}
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}
