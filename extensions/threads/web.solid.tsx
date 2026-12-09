import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createMemo, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  closePanel,
  Composer,
  ComposerRedirect,
  ConversationScope,
  ConversationTranscript,
  defineWebExtension,
  events,
  provide,
  ScopedConversation,
  showSurface,
  switchConversation,
  TranscriptMark,
  TranscriptMarks,
  useConversationId,
  useConversationSummary,
  useExtensionUiState,
  useDoc,
  useTranscript,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget, SolidComposerProps, SolidEntryProps } from '@/sdk/solid'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ConcludeAction } from '../conversations/ui.solid.tsx'
import { ThreadDoc } from '../conversations/refs.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ThreadStartCard } from '../messages/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { NoteEntry } from './entries.shared.ts'
import { StartAction } from './refs.ts'
import { NoteRow } from './note.solid.tsx'
import { RepliesMark, SidebarThreads } from './rows.solid.tsx'
import { PANEL, threadIds, useThreadsByEntry, useOpenThread } from './state.solid.tsx'

function useComposerMode() {
  const [modes, setModes] = useExtensionUiState<Record<string, 'thread'>>('mode', {})
  const shown = useConversationId()
  const thread = () => {
    const id = shown()
    return id !== undefined && modes()[id] === 'thread'
  }
  const set = (on: boolean) => {
    const id = shown()
    if (id === undefined) return
    const { [id]: _reply, ...rest } = modes()
    setModes(on ? { ...rest, [id]: 'thread' } : rest)
  }
  return { shown, thread, set }
}

function ThreadComposer(props: SolidComposerProps) {
  const { shown, thread, set } = useComposerMode()
  const { open } = useOpenThread()
  const scoped = useContext(ConversationScope) !== null
  const summary = useConversationSummary(shown)
  const target = createMemo((): ComposerTarget | undefined =>
    thread()
      ? {
          placeholder: 'Start a new thread: the reply comes there, this conversation carries on…',
          name: `a new thread of #${shown()}`,
          images: true,
          send: async (text, images) => {
            const source = shown()!
            const who = writerNow()
            const { id } = await api.action(StartAction, { source, text, images: [...images] })
            writingAs(who, () => {
              set(false)
              open(source, { thread: id })
            })
          },
        }
      : undefined,
  )
  return (
    <Show
      when={!scoped && !props.dock && shown() !== undefined && summary()?.label !== 'thread'}
      fallback={props.core}
    >
      <ComposerRedirect value={target}>{props.core}</ComposerRedirect>
    </Show>
  )
}

function ModeSwitch() {
  const { shown, thread, set } = useComposerMode()
  const scoped = useContext(ConversationScope) !== null
  const summary = useConversationSummary(shown)
  return (
    <Show when={!scoped && shown() !== undefined && summary()?.label !== 'thread'}>
      <SegmentedControl
        aria-label="Send as"
        bind={[() => (thread() ? 'thread' : 'reply'), (value) => set(value === 'thread')]}
        class="h-7 border-transparent p-px"
      >
        <SegmentedControlItem title="Reply here: this conversation answers" value="reply">
          reply
        </SegmentedControlItem>
        <SegmentedControlItem
          aria-label="new thread"
          class="data-checked:bg-brand/15 data-checked:text-brand"
          title="Start a new thread: it answers beside this conversation, which carries on"
          value="thread"
        >
          <MessagesSquare aria-hidden="true" class="size-3" />
          <span class="max-sm:hidden">new thread</span>
          <span class="sm:hidden">thread</span>
        </SegmentedControlItem>
      </SegmentedControl>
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
  slots: { 'composer.toolbar': { component: ModeSwitch, order: -1 } },
  composer: ThreadComposer,
  compact: {
    when: (conversation, docs) =>
      (docs[StandingDoc.kind] as Record<string, number> | null | undefined)?.ultimate ===
      conversation.id,
    docs: [StandingDoc.kind],
    thread: (row) =>
      (NoteEntry.is(row.entry) &&
        row.entry.data.event === 'started' &&
        row.entry.data.message !== undefined) ||
      'hidden',
  },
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
