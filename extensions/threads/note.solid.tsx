import { GitBranch, GitMerge, MessagesSquare } from '@lucide/solid'
import type { UserMessage } from '@earendil-works/pi-ai'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { createMemo, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderEntry, showSurface, switchConversation, UserView } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { NoteEntry } from './entries.shared.ts'
import type { ThreadNote } from './refs.ts'
import { useOpenThread } from './state.solid.tsx'

export const NoteRow = renderEntry(NoteEntry, function ThreadNoteRow(props) {
  const posted = () => {
    const data = props.entry.data
    return data.event === 'started' ? data.message : undefined
  }
  return (
    <Show when={posted()} fallback={<NoteLine entry={props.entry} />}>
      {(message) => <Posted entry={props.entry} message={message()} />}
    </Show>
  )
})

function Posted(props: {
  entry: EntryRecord
  message: { text: string; images?: { data: string; mimeType: string }[] }
}) {
  const message = createMemo((): UserMessage => ({
    role: 'user',
    content: props.message.images?.length
      ? [
          ...(props.message.text ? [{ type: 'text' as const, text: props.message.text }] : []),
          ...props.message.images.map((image) => ({ type: 'image' as const, ...image })),
        ]
      : props.message.text,
    timestamp: props.entry.model?.[0]?.timestamp ?? 0,
  }))
  return (
    <div data-thread-posted={props.entry.id}>
      <UserView entry={props.entry} message={message()} text={props.message.text} />
    </div>
  )
}

function NoteLine(props: { entry: EntryRecord & { data: ThreadNote } }) {
  const note = () => props.entry.data
  const { open } = useOpenThread()
  const title = () => {
    const data = note()
    return data.event === 'landed' ? undefined : data.title
  }
  const target = () => {
    const data = note()
    return data.event === 'closed' || data.event === 'started' ? data.thread : data.branch
  }
  return (
    <Button
      aria-label={`Open #${target()} (thread note at entry ${props.entry.id})`}
      class="flex w-full min-w-0 items-center gap-3 font-mono text-[11px] font-normal text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70 hover:text-foreground"
      data-thread-note={note().event}
      data-ui="transcript-meta"
      onClick={() => {
        const data = note()
        if (data.event === 'closed' || data.event === 'started')
          open(props.entry.conversationId, { thread: data.thread })
        else {
          showSurface('agent')
          switchConversation(data.branch)
        }
      }}
      size={null}
      title={`Open #${target()}`}
      type="button"
      variant={null}
    >
      <span class="flex max-w-[80%] min-w-0 items-center gap-1.5">
        <Switch>
          <Match when={note().event === 'started'}>
            <MessagesSquare class="size-3 shrink-0 text-brand" />
            <span class="shrink-0">thread started →</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
          <Match when={note().event === 'branched'}>
            <GitBranch class="size-3 shrink-0 text-brand" />
            <span class="shrink-0">thread #{note().thread} branched →</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
          <Match when={note().event === 'landed'}>
            <GitMerge class="size-3 shrink-0 text-success" />
            <span class="shrink-0">thread #{note().thread} landed</span>
            <ConversationRef id={target()} />
          </Match>
          <Match when={note().event === 'closed'}>
            <MessagesSquare class="size-3 shrink-0" />
            <span class="shrink-0">thread closed ·</span>
            <ConversationRef id={target()} title={title()} />
          </Match>
        </Switch>
      </span>
    </Button>
  )
}
