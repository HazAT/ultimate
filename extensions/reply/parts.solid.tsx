import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { Reply, X } from '@lucide/solid'
import { createMemo, Errored, Loading, onCleanup, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  column,
  ComposerRedirect,
  events,
  focusComposer,
  getState,
  setUiState,
  MessageReference,
  useConversation,
  useConversationId,
  useProvided,
  UserView,
  useTranscript,
  switchConversation,
} from '@/sdk/solid'
import type { SolidComposerProps, SolidEntryProps } from '@/sdk/solid'
import { offsetEntryId } from '../../lib/ids.shared.ts'
import { useAuthor } from './author.solid.tsx'
import { excerptOf, quoted } from './quote.web.ts'
import { useReplyTarget } from './target.solid.tsx'

function reveal(conversation: ConversationId, entry: number) {
  if (getState().view?.conversation.id === conversation)
    return events.emit('ultimate:reveal-entry', {
      conversationId: conversation,
      entryId: entry,
    })
  events.emit('messages:open', { conversation, entry })
  switchConversation(conversation)
}

export function ReplyAction(props: { entry: EntryRecord; text: string }) {
  const shown = useConversationId()
  const [, setTarget] = useReplyTarget(() => props.entry.conversationId)
  const author = useAuthor(() => props.entry)
  const reference = useProvided(MessageReference, () => ({
    conversation: props.entry.conversationId,
    id: props.entry.id,
  }))
  return (
    <Show when={shown() === props.entry.conversationId && props.text.trim() && reference()}>
      {(text) => (
        <Button
          aria-label={`Reply to message #${props.entry.id}`}
          class="order-last h-auto rounded p-0.5 font-normal transition-colors hover:text-foreground [&_svg]:size-3"
          data-reply={props.entry.id}
          onClick={() => {
            setTarget({
              entry: props.entry.id,
              author: author(),
              excerpt: excerptOf(props.entry),
              reference: text(),
            })
            focusComposer()
          }}
          size={null}
          title="Reply"
          variant={null}
        >
          <Reply />
        </Button>
      )}
    </Show>
  )
}

export function replyPrefix(input: () => { conversation: ConversationId | undefined }) {
  const [target] = useReplyTarget(() => input().conversation)
  return () => {
    const open = target()
    const key = `ext.reply.${input().conversation}`
    return open ? { text: open.reference, sent: () => setUiState(key, null) } : undefined
  }
}

export function ReplyComposer(props: SolidComposerProps) {
  const conversation = useConversation()
  const redirected = useContext(ComposerRedirect)
  const [target, setTarget] = useReplyTarget(() => conversation().id)
  return (
    <>
      <Show when={!redirected() && conversation().id !== undefined && target()}>
        {(open) => (
          <div class={cn(column(props.dock), 'pb-1.5')} data-reply-pill={open().entry}>
            <div class="flex min-w-0 items-center gap-1 rounded-md border border-l-2 border-border/70 border-l-brand/70 bg-muted/30 pr-1 font-mono text-[11px] text-muted-foreground">
              <Button
                aria-label={`Show message #${open().entry}, which this reply answers`}
                class="h-auto min-w-0 flex-1 justify-start gap-2 py-1.5 pl-2.5 text-left text-[11px] font-normal pointer-coarse:py-2.5"
                onClick={() => reveal(conversation().id!, open().entry)}
                size={null}
                title="Show the message"
                variant={null}
              >
                <Reply class="size-3 shrink-0 text-brand" />
                <span class="shrink-0 text-foreground/80">Replying to {open().author}</span>
                <span class="min-w-0 truncate font-sans text-[12px]">{open().excerpt}</span>
              </Button>
              <Button
                aria-label={`Cancel the reply to message #${open().entry}`}
                class="size-6 shrink-0 rounded-sm hover:bg-accent hover:text-foreground pointer-coarse:size-9"
                onClick={() => setTarget(null)}
                size={null}
                title="Cancel reply"
                variant={null}
              >
                <X class="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Show>
      {props.core}
    </>
  )
}

function useEntry(conversation: () => ConversationId, id: () => EntryId) {
  const transcript = useTranscript()
  const loaded = createMemo(() =>
    transcript().find((item) => item.conversationId === conversation() && item.id === id()),
  )
  return createMemo(() => {
    const found = loaded()
    if (found) return found
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const wanted = id()
    return api
      .history(conversation(), offsetEntryId(wanted, 1), controller.signal, wanted)
      .then((page) => page.entries.find((item) => item.id === wanted))
  })
}

function Quote(props: { conversation: ConversationId; entry: EntryId }) {
  const entry = useEntry(
    () => props.conversation,
    () => props.entry,
  )
  return (
    <Button
      aria-label={`Show message #${props.entry}, which this message replies to`}
      class="h-auto max-w-[min(32rem,100%)] self-start min-w-0 justify-start gap-2 rounded-md border-l-2 border-l-brand/60 bg-muted/30 py-1 pr-2.5 pl-2 text-left font-mono text-[11px] font-normal text-muted-foreground hover:bg-muted/60 hover:text-foreground pointer-coarse:py-2"
      data-reply-quote={props.entry}
      onClick={() => reveal(props.conversation, props.entry)}
      size={null}
      title="Show the message"
      variant={null}
    >
      <Reply class="size-3 shrink-0 text-brand" />
      <Errored fallback={<span class="truncate">message #{props.entry}</span>}>
        <Loading fallback={<span class="truncate">message #{props.entry}</span>}>
          <Show when={entry()} fallback={<span class="truncate">message #{props.entry}</span>}>
            {(found) => <QuoteText entry={found()} />}
          </Show>
        </Loading>
      </Errored>
    </Button>
  )
}

function QuoteText(props: { entry: EntryRecord }) {
  const author = useAuthor(() => props.entry)
  return (
    <>
      <span class="shrink-0 text-foreground/80">{author()}</span>
      <span class="min-w-0 truncate font-sans text-[12px]">{excerptOf(props.entry)}</span>
    </>
  )
}

export function ReplyInput(props: SolidEntryProps) {
  const message = () => {
    const item = props.entry.model?.[0]
    return item?.role === 'user' ? item : undefined
  }
  const reply = createMemo(() => {
    const content = message()?.content
    const first = typeof content === 'string' ? content : content?.find((b) => b.type === 'text')
    const text = typeof first === 'string' ? first : first?.type === 'text' ? first.text : ''
    return quoted(text)
  })
  return (
    <Show when={message() && reply()} fallback={props.core}>
      {(found) => (
        <div
          class="mt-3 flex flex-col gap-1 first:mt-0 [&>[data-from]]:mt-0"
          data-reply-to={found().entry}
        >
          <Quote conversation={found().conversation} entry={found().entry} />
          <UserView entry={props.entry} message={message()!} text={found().rest} />
        </div>
      )}
    </Show>
  )
}
