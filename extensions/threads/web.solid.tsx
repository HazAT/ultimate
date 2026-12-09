import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createMemo, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  closePanel,
  Composer,
  composerDraft,
  ComposerRedirect,
  ConversationScope,
  ConversationTranscript,
  defineWebExtension,
  errorMessage,
  events,
  notify,
  provide,
  ScopedConversation,
  showSurface,
  switchConversation,
  TranscriptMark,
  TranscriptMarks,
  useConversationSummary,
  useDoc,
  useTranscript,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget, SolidEntryProps } from '@/sdk/solid'
import { ConcludeAction } from '../conversations/ui.solid.tsx'
import { ThreadDoc } from '../conversations/refs.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ThreadStartCard } from '../messages/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { StartAction } from './refs.ts'
import { NoteRow } from './note.solid.tsx'
import { RepliesMark, SidebarThreads } from './rows.solid.tsx'
import { PANEL, threadIds, useThreadsByEntry, useOpenThread } from './state.solid.tsx'

function StartButton() {
  const { shown, open } = useOpenThread()
  const summary = useConversationSummary(shown)
  const start = async () => {
    const source = shown()!
    const draft = composerDraft(source)
    if (!draft.text.trim() && !draft.images.length)
      throw new Error('Type the first message of the thread, then start it')
    const done = draft.reserve()
    if (!done) return
    const who = writerNow()
    try {
      const { id } = await api.action(StartAction, {
        source,
        text: draft.text,
        images: draft.images,
      })
      done('all')
      writingAs(who, () => open(source, { thread: id }))
    } catch (error) {
      done()
      throw error
    }
  }
  return (
    <Show when={shown() !== undefined && summary()?.label !== 'thread'}>
      <Button
        aria-label="Start new thread"
        class="ml-auto h-5 shrink-0 gap-1 rounded-full px-2 font-mono text-[10.5px] font-normal text-muted-foreground hover:text-foreground"
        onClick={() =>
          start().catch((error: unknown) =>
            notify({ level: 'error', message: errorMessage(error) }),
          )
        }
        size={null}
        title="Post what you typed into a new thread: a fork of this conversation that answers there, while this one carries on"
        variant="ghost"
      >
        <MessagesSquare aria-hidden="true" class="size-3 text-brand" />
        start new thread
      </Button>
    </Show>
  )
}

function ThreadAction(props: { entry: EntryRecord; text: string }) {
  const { open } = useOpenThread()
  const byEntry = useThreadsByEntry(() => props.entry.conversationId)
  const existing = () => byEntry().get(props.entry.id)?.[0]
  const docked = useContext(ConversationScope) !== null
  return (
    <Show when={!docked && props.entry.kind !== 'threads.note'}>
      <Button
        aria-label={`Thread on message #${props.entry.id}`}
        class="h-auto rounded p-0.5 font-normal hover:text-foreground [&_svg]:size-3"
        data-thread-action={props.entry.id}
        onClick={() =>
          open(
            props.entry.conversationId,
            existing() ? { thread: existing()!.id } : { at: props.entry.id },
          )
        }
        size={null}
        title={existing() ? 'Open its thread' : 'Reply in a thread forked here'}
        variant={null}
      >
        <MessagesSquare />
      </Button>
    </Show>
  )
}

function ThreadPanel() {
  const { shown, current, open, close } = useOpenThread()
  const conclude = async (id: ConversationId) => {
    await api.action(ConcludeAction, { ids: [id] })
    close(shown()!)
    closePanel()
  }
  return (
    <section aria-label="Thread" class="flex h-full min-h-0 flex-col bg-background">
      <Show
        when={current()}
        keyed
        fallback={
          <p class="p-4 text-[13px] text-muted-foreground">
            No thread open. Type a message and press start new thread above the composer, or use
            Thread on any message.
          </p>
        }
      >
        {(item) => (
          <Show
            when={'thread' in item ? item.thread : undefined}
            keyed
            fallback={
              <DraftThread
                at={(item as { at: EntryId }).at}
                onCancel={() => close(shown()!)}
                onStarted={(id) => open(shown()!, { thread: id })}
                source={shown()!}
              />
            }
          >
            {(id) => (
              <ScopedConversation id={id}>
                <PanelHeader
                  onClose={() => conclude(id)}
                  source={shown()!}
                  thread={id}
                  title={<ThreadTitle id={id} />}
                />
                <ConversationTranscript dock />
                <Composer dock />
              </ScopedConversation>
            )}
          </Show>
        )}
      </Show>
    </section>
  )
}

function ThreadTitle(props: { id: ConversationId }) {
  const summary = useConversationSummary(() => props.id)
  return <>{summary()?.title ?? 'Thread'}</>
}

function PanelHeader(props: {
  source: ConversationId
  thread?: ConversationId
  title: string | ReturnType<typeof ThreadTitle>
  onClose: () => Promise<unknown> | void
}) {
  return (
    <header class="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 pr-1 pl-3">
      <MessagesSquare aria-hidden="true" class="size-3.5 shrink-0 text-brand" />
      <span class="min-w-0 truncate text-[13px] font-semibold" data-thread-title>
        {props.title}
      </span>
      <Button
        aria-label={`Open source conversation #${props.source}`}
        class="h-auto shrink-0 p-0 font-mono text-[11px] font-normal text-muted-foreground hover:text-foreground"
        onClick={() => {
          showSurface('agent')
          switchConversation(props.source)
        }}
        size={null}
        title={`Open #${props.source}`}
        variant={null}
      >
        of #{props.source}
      </Button>
      <span class="flex-1" />
      <Button
        aria-label={props.thread ? `Close thread #${props.thread}` : 'Discard new thread'}
        class="size-7 shrink-0 text-muted-foreground"
        onClick={() => props.onClose()}
        size="icon"
        title={
          props.thread
            ? `Close: concludes the thread; its branches report to #${props.source} from then on`
            : 'Discard: nothing was sent'
        }
        variant="ghost"
      >
        <X class="size-3.5" />
      </Button>
    </header>
  )
}

function DraftThread(props: {
  source: ConversationId
  at: EntryId
  onStarted: (id: ConversationId) => void
  onCancel: () => void
}) {
  const target = createMemo((): ComposerTarget => ({
    placeholder: 'Reply in a thread…',
    name: `the new thread on message #${props.at}`,
    draft: `thread:${props.source}:${props.at}`,
    images: true,
    send: async (text, images) => {
      const who = writerNow()
      const started = props.onStarted
      const { id } = await api.action(StartAction, {
        source: props.source,
        at: props.at,
        text,
        images: [...images],
      })
      writingAs(who, () => started(id))
    },
  }))
  return (
    <ScopedConversation id={props.source}>
      <PanelHeader onClose={props.onCancel} source={props.source} title="New thread" />
      <div class="flex min-h-0 flex-1 flex-col justify-end gap-2 px-4 pb-3 font-mono text-[11px] text-muted-foreground">
        <p class="flex items-center gap-3" data-ui="transcript-meta">
          <span class="h-px min-w-4 flex-1 border-t border-dashed border-border" />
          <span class="shrink-0">
            forks #{props.source} after message #{props.at}
          </span>
          <span class="h-px min-w-4 flex-1 border-t border-dashed border-border" />
        </p>
        <p class="text-center text-muted-foreground/70">
          Your first message starts the thread; #{props.source} carries on undisturbed.
        </p>
      </div>
      <ComposerRedirect value={target}>
        <Composer dock />
      </ComposerRedirect>
    </ScopedConversation>
  )
}

function useThreadStart(entry: () => EntryRecord) {
  const transcript = useTranscript()
  const thread = useDoc(ThreadDoc)
  return createMemo(() => {
    const source = thread()?.source
    if (source === undefined) return undefined
    const found = handoffOf(transcript(), entry().conversationId, true)
    return found && { handoff: found, source, at: thread()?.at, summary: thread()?.summary }
  })
}

function ThreadStart(props: SolidEntryProps) {
  const start = useThreadStart(() => props.entry)
  return (
    <Show when={start()?.handoff.reset.id === props.entry.id && start()}>
      {(found) => (
        <ThreadStartCard
          handoff={found().handoff}
          onOpenSource={() => {
            const { source, at } = found()
            if (at !== undefined) events.emit('messages:open', { conversation: source, entry: at })
            showSurface('agent')
            switchConversation(source)
          }}
          source={found().source}
          summary={found().summary}
        />
      )}
    </Show>
  )
}

function FirstMessage(props: SolidEntryProps) {
  const start = useThreadStart(() => props.entry)
  return <Show when={start()?.handoff.brief.id !== props.entry.id}>{props.core}</Show>
}

export default defineWebExtension({
  slots: { 'composer.top': [StartButton] },
  messageActions: [ThreadAction],
  entries: { 'threads.note': NoteRow, 'threads.start': ThreadStart, 'pi.user': FirstMessage },
  panels: [
    { id: PANEL, title: 'Thread', icon: MessagesSquare, component: ThreadPanel, tab: false },
  ],
  provides: [
    provide(Unlisted, threadIds),
    provide(TranscriptMarks, (source) => {
      const byEntry = useThreadsByEntry(source)
      return createMemo(() => [...byEntry().keys()])
    }),
    provide(TranscriptMark, RepliesMark),
    provide(UnderRow, SidebarThreads),
  ],
})
