import type { ConversationId } from '@earendil-works/pi-durable'
import { GitFork, StickyNote, Sunrise } from '@lucide/solid'
import { Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderEntry, switchConversation, type SolidEntryProps } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { BranchedEntry } from './entries.shared.ts'

export const Branched = renderEntry(BranchedEntry, function BranchedLine(props) {
  const branch = () => props.entry.data.branch
  return (
    <Button
      aria-label={`Open #${branch()} (branched at entry ${props.entry.id})`}
      class="flex w-full min-w-0 items-center gap-3 font-mono text-[11px] font-normal text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70 hover:text-foreground"
      data-lineage-branched={branch()}
      onClick={() => switchConversation(branch())}
      size={null}
      title={`Open #${branch()}`}
      type="button"
      variant={null}
    >
      <span class="flex max-w-[70%] min-w-0 items-center gap-1.5">
        <GitFork class="size-3 shrink-0" />
        <span class="shrink-0">Branched →</span>
        <ConversationRef id={branch()} title={props.entry.data.intent} />
      </span>
    </Button>
  )
})

export function Woken(_props: SolidEntryProps) {
  return (
    <div
      class="flex items-center gap-3 font-mono text-[11px] text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70"
      data-lineage-woken="true"
    >
      <span class="flex items-center gap-1.5">
        <Sunrise class="size-3 shrink-0" />
        woke after compaction
      </span>
    </div>
  )
}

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
      <header class="flex min-w-0 items-center gap-2 border-b border-note/15 px-3 py-2 font-mono text-[11px] text-foreground">
        <StickyNote class="size-3.5 shrink-0 text-note" />
        {props.label}
        <Show when={conversation()} fallback={props.id}>
          {(id) => (
            <Button
              aria-label={`Open #${id()} (note ${props.card})`}
              class="min-w-0 shrink font-mono text-[11px] font-normal hover:underline"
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
      <div class="min-w-0 px-3 py-2.5 text-[13px] leading-relaxed">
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
      label={props.entry.kind === 'lineage.finished' ? 'Finished' : 'Note from'}
      note="received"
      text={data()?.text ?? ''}
    />
  )
}
