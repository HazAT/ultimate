import type { ConversationId } from '@earendil-works/pi-durable'
import { GitFork, StickyNote } from '@lucide/solid'
import { Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderEntry, switchConversation, useTranscript, type SolidEntryProps } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { BranchedEntry } from './entries.shared.ts'
import { handoffOf } from './handoff.web.ts'

export const Branched = renderEntry(BranchedEntry, function BranchedLine(props) {
  const branch = () => props.entry.data.branch
  return (
    <Button
      aria-label={`Open #${branch()} (branched at entry ${props.entry.id})`}
      class="@container flex w-full min-w-0 items-center gap-3 font-mono text-[0.6875rem] font-normal text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70 hover:text-foreground"
      data-lineage-branched={branch()}
      onClick={() => switchConversation(branch())}
      size={null}
      title={`Open #${branch()}`}
      type="button"
      variant={null}
    >
      <span class="flex max-w-[70%] min-w-0 items-center gap-1.5 @max-xl:[&_[data-feature]+[data-ref-name]]:hidden">
        <GitFork class="size-3 shrink-0" />
        <span class="shrink-0">Branched →</span>
        <ConversationRef id={branch()} title={props.entry.data.intent} />
      </span>
    </Button>
  )
})

function NoteCard(props: {
  label: string
  id?: ConversationId | string
  text: string
  note: 'received' | 'left'
  card: string
}) {
  const conversation = () => (typeof props.id === 'number' ? props.id : undefined)
  return (
    <section
      class="min-w-0 rounded-md border border-l-2 border-note/25 border-l-note/60 bg-note/6"
      data-lineage-note={props.note}
    >
      <header class="flex min-w-0 items-center gap-2 border-b border-note/15 px-3 py-2 font-mono text-[0.6875rem] text-foreground">
        <StickyNote class="size-3.5 shrink-0 text-note" />
        {props.label}
        <Show when={conversation()} fallback={props.id}>
          {(id) => (
            <Button
              aria-label={`Open #${id()} (note ${props.card})`}
              class="min-w-0 shrink font-mono text-[0.6875rem] font-normal hover:underline"
              onClick={() => switchConversation(id())}
              size={null}
              title={`Open #${id()}`}
              type="button"
              variant={null}
            >
              <ConversationRef id={id()} />
            </Button>
          )}
        </Show>
      </header>
      <div class="min-w-0 px-3 py-2.5 text-[0.8125rem] leading-relaxed">
        <Markdown text={props.text} />
      </div>
    </section>
  )
}

export function Note(props: SolidEntryProps) {
  const data = () => props.entry.data as { from?: ConversationId; text?: string } | undefined
  return (
    <NoteCard
      card={`at entry ${props.entry.id}`}
      id={data()?.from}
      label="Note from"
      note="received"
      text={data()?.text ?? ''}
    />
  )
}

export function HandoffReset(props: SolidEntryProps) {
  const transcript = useTranscript()
  const inHandoff = () =>
    handoffOf(transcript(), props.entry.conversationId)?.reset.id === props.entry.id
  return <Show when={!inHandoff()}>{props.core}</Show>
}
