import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, For, Show } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { formatAgo } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { Body, MessageImages, SettledAnswer } from '../messages/ui.solid.tsx'
import {
  asOneParagraph,
  closedWords,
  lead,
  sectionOf,
  sections,
  senderOf,
  toRow,
} from './items.web.ts'
import type { Entry, Section } from './items.web.ts'
import { InboxRow } from './list.solid.tsx'

const labels: Record<Section, string> = {
  answered: 'Answered questions',
  completed: 'Completed to-dos',
  dismissed: 'Dismissed items',
}

export function History(props: {
  entries: readonly Entry[]
  current?: string
  now: number
  onSelect: (key: string) => void
  unfolded: readonly [Accessor<readonly Section[]>, (sections: readonly Section[]) => void]
}) {
  return (
    <div class="mt-3 border-t border-border/50 pt-2 empty:hidden" data-inbox-history>
      <For each={sections}>
        {(section) => {
          const rows = createMemo(() =>
            props.entries.filter((entry) => sectionOf(entry) === section).map(toRow),
          )
          const open = () => props.unfolded[0]().includes(section)
          const setOpen = (next: boolean) => {
            const others = props.unfolded[0]().filter((other) => other !== section)
            props.unfolded[1](next ? [...others, section] : others)
          }
          return (
            <Show when={rows().length > 0}>
              <Collapsible bind={[open, setOpen]}>
                <CollapsibleTrigger class="group/history flex w-full items-center gap-1 rounded-md px-3 py-1.5 section-label outline-none hover:text-foreground focus-visible:text-foreground max-md:min-h-11">
                  <ChevronRight class="size-3 transition-transform group-data-open/history:rotate-90" />
                  {labels[section]} · {rows().length}
                </CollapsibleTrigger>
                <CollapsibleContent class="pb-2">
                  <For each={rows()} keyed={(row) => row.key}>
                    {(row) => (
                      <InboxRow
                        current={row().key === props.current}
                        now={props.now}
                        row={row()}
                        select={({ key }) => props.onSelect(key)}
                      />
                    )}
                  </For>
                </CollapsibleContent>
              </Collapsible>
            </Show>
          )
        }}
      </For>
    </div>
  )
}

export function PastQuestion(props: { entry: Entry; now: number; branch: () => JSX.Element }) {
  const message = () => props.entry.message!
  const text = createMemo(() => lead(message().text))
  const word = () => closedWords[sectionOf(props.entry)]
  const time = () => new Date(props.entry.closed!.at)
  const images = createMemo(() => {
    const { from, images: forwarded } = message()
    return forwarded && typeof from === 'number' ? { from, entry: forwarded.entry } : undefined
  })
  return (
    <>
      <header class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <Show when={senderOf(props.entry).conversation} fallback={senderOf(props.entry).from}>
          {(conversation) => <ConversationRef id={conversation()} />}
        </Show>
        <time
          class="ml-auto shrink-0 tabular-nums"
          datetime={time().toISOString()}
          title={`${word()} ${time().toLocaleString()}`}
        >
          {word()} {formatAgo(time().getTime(), props.now, { ago: true })}
        </time>
      </header>
      <h2 class="mt-3 text-[1.0625rem] leading-7 font-semibold tracking-[-0.01em]">
        <Markdown text={asOneParagraph(text().title)} without={['img']} />
      </h2>
      <div class="mt-4 overflow-hidden rounded-lg border border-border/70 bg-card/60 [&>:first-child]:border-t-0">
        <SettledAnswer
          answer={props.entry.closed!.reply}
          closed={message().state === 'dismissed'}
          id={message().id}
          questions={message().questions ?? []}
        />
      </div>
      <Show when={text().body || images()}>
        <section class="mt-6 border-t border-border/60 pt-4">
          <h3 class="section-label">Original message</h3>
          <Show when={text().body}>
            {(body) => <Body class="mt-2 px-0 py-0 text-[0.8125rem] leading-6" text={body()} />}
          </Show>
          <Show when={images()}>
            {(image) => (
              <div class="mt-4 overflow-hidden rounded-lg border border-border/70 bg-card/60 [&>div]:border-t-0">
                <MessageImages conversation={image().from} entry={image().entry} />
              </div>
            )}
          </Show>
        </section>
      </Show>
      <div class="mt-4 -ml-2">{props.branch()}</div>
    </>
  )
}
