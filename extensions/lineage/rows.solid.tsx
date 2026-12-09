import type { ConversationId } from '@earendil-works/pi-durable'
import { CircleCheck, GitFork, StickyNote, Sunrise } from '@lucide/solid'
import { Match, Show, Switch } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  renderEntry,
  switchConversation,
  type SolidEntryProps,
  type SolidToolProps,
} from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { NoteEntry } from '../entries/refs.ts'
import { BranchedEntry } from './entries.shared.ts'
import { FinishedEntry } from './refs.ts'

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

export function Finished(props: SolidEntryProps) {
  const data = () => {
    const entry = props.entry
    return FinishedEntry.is(entry) || NoteEntry.is(entry) ? entry.data : undefined
  }
  return (
    <Show when={data()?.from}>
      {(from) => (
        <section
          class="min-w-0 rounded-md border border-l-2 border-border border-l-success/70 bg-muted/20"
          data-lineage-finished={from()}
        >
          <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            <CircleCheck class="size-3.5 shrink-0 text-success" />
            <Button
              aria-label={`Open #${from()} (finished at entry ${props.entry.id})`}
              class="flex min-w-0 shrink items-center gap-1.5 text-left font-mono text-[11px] font-normal text-foreground hover:underline"
              onClick={() => switchConversation(from())}
              size={null}
              title={`Open #${from()}`}
              type="button"
              variant={null}
            >
              <ConversationRef id={from()} title={data()?.title} />
              <span class="shrink-0">finished</span>
            </Button>
          </header>
          <div class="min-w-0 px-3 py-2.5 text-[13px] leading-relaxed">
            <Markdown text={data()?.text ?? ''} />
          </div>
        </section>
      )}
    </Show>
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

export const Note = renderEntry(NoteEntry, function NoteRow(props) {
  const data = () => props.entry.data
  return (
    <Switch
      fallback={
        <NoteCard
          card={`at entry ${props.entry.id}`}
          id={data().from}
          label="Note from"
          note="received"
          text={data().text}
        />
      }
    >
      <Match when={data().source === 'finished'}>
        <Finished entry={props.entry} core={props.core} />
      </Match>
    </Switch>
  )
})

export function NoteCall(props: SolidToolProps) {
  const destination = () => {
    const left = /^Left a note in #(\d+)\.$/.exec(props.call.output)
    const to = left ? Number(left[1]) : props.call.args.to
    return typeof to === 'number'
      ? parseConversationId(to)
      : typeof to === 'string'
        ? to
        : undefined
  }
  return (
    <Show
      when={props.call.status !== 'error' && props.call.status !== 'interrupted'}
      fallback={props.core}
    >
      <NoteCard
        card={`in call ${props.call.id}`}
        id={destination()}
        label="Note →"
        note="left"
        text={typeof props.call.args.text === 'string' ? props.call.args.text : ''}
      />
    </Show>
  )
}
