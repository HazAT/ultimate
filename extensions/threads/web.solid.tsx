import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createContext, createMemo, Show, useContext } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  closePanel,
  Composer,
  ComposerRedirect,
  ConversationScope,
  column,
  ConversationTranscript,
  defineWebExtension,
  events,
  getState,
  provide,
  renderEntry,
  ScopedConversation,
  showSurface,
  switchConversation,
  TranscriptMark,
  TranscriptMarks,
  useConversationId,
  useConversationSummary,
  useExtensionUiState,
  useDoc,
  useEvent,
  useTranscript,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget, SolidComposerProps } from '@/sdk/solid'
import { AnchorScope, RepliesDivider, ThreadAnchor } from './anchor.solid.tsx'
import { StartEntry } from './entries.shared.ts'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { ConcludeAction } from '../conversations/ui.solid.tsx'
import { ThreadDoc } from '../conversations/refs.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ThreadStartCard } from '../messages/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { StartAction } from './refs.ts'
import { NoteRow } from './note.solid.tsx'
import { RepliesMark, SidebarThreads, ThreadedMessage } from './rows.solid.tsx'
import {
  PANEL,
  threadIds,
  useComposerStarts,
  useInlineThreadHosts,
  useThreadsByEntry,
  useOpenThread,
} from './state.solid.tsx'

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
          placeholder: 'Start a new thread…',
          name: `a new thread of #${shown()}`,
          images: true,
          send: async (text, images) => {
            const source = shown()!
            const who = writerNow()
            const { id } = await api.action(StartAction, {
              source,
              text,
              images: [...images],
            })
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
      <div
        class={cn(
          'contents',
          thread() &&
            '[&_[data-ui=prompt-box]]:border-brand/60! [&_[data-ui=prompt-box]]:bg-brand/4',
        )}
        data-thread-mode={thread() ? '' : undefined}
      >
        <ComposerRedirect value={target}>{props.core}</ComposerRedirect>
      </div>
    </Show>
  )
}

const TOGGLE_MODE = 'threads:toggle-mode'

function ModeToggle() {
  const { shown, thread, set } = useComposerMode()
  useEvent(TOGGLE_MODE, () => set(!thread()))
  const summary = useConversationSummary(shown)
  return (
    <Show when={shown() !== undefined && summary()?.label !== 'thread'}>
      <Toggle
        aria-label="New thread"
        bind={[thread, set]}
        class="ml-auto h-5 shrink-0 gap-1.5 rounded-full px-2 font-mono text-[10.5px] font-normal text-muted-foreground hover:text-foreground data-pressed:bg-brand/15 data-pressed:text-brand"
        size={null}
        title="Send the next message as a new thread: it answers beside this conversation, which carries on. Tab in the prompt box switches it (plain Tab only, not inside a menu)."
        variant="ghost"
      >
        <MessagesSquare aria-hidden="true" class="size-3" />
        new thread
        <Kbd class="h-4 bg-transparent px-0 font-mono text-[10px] text-muted-foreground/70 pointer-coarse:hidden!">
          ⇥ Tab
        </Kbd>
      </Toggle>
    </Show>
  )
}

function ThreadAction(props: { entry: EntryRecord; text: string }) {
  const { open } = useOpenThread()
  const byEntry = useThreadsByEntry(() => props.entry.conversationId)
  const existing = () => byEntry().get(props.entry.id)?.[0]
  const docked = useContext(ConversationScope) !== null || useContext(AnchorScope) !== null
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

const PostedThreads = createContext<Accessor<ReadonlySet<ConversationId>> | null>(null)

function ThreadPanel() {
  const { shown, current, open, close } = useOpenThread()
  const posted = useComposerStarts()
  const conclude = async (id: ConversationId) => {
    await api.action(ConcludeAction, { ids: [id] })
    close(shown()!)
    closePanel()
  }
  return (
    <PostedThreads value={posted}>
      <section aria-label="Thread" class="flex h-full min-h-0 flex-col bg-background">
        <Show
          when={current()}
          keyed
          fallback={
            <p class="p-4 text-[13px] text-muted-foreground">
              No thread open. Switch the prompt box to new thread and send, or use Thread on any
              message.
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
    </PostedThreads>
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
      <div class="min-h-0 flex-1 overflow-y-auto md:[scrollbar-gutter:stable_both-edges]">
        <div class={cn(column(true), 'flex flex-col gap-3 pt-6 pb-10')} data-thread-draft>
          <ThreadAnchor id={props.at} source={props.source} />
          <RepliesDivider count={0} />
          <p
            class="font-mono text-[11px] text-muted-foreground/70"
            data-thread-draft-status
            title={`Forks #${props.source} after message #${props.at}`}
          >
            Your first message starts the thread; #{props.source} carries on undisturbed.
          </p>
        </div>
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
    const found = handoffOf(transcript(), entry().conversationId, true)
    const reset = found?.reset.data as { source?: ConversationId; at?: EntryId } | undefined
    const source = thread()?.source ?? reset?.source
    if (!found || source === undefined) return undefined
    return {
      handoff: found,
      source,
      at: thread()?.at ?? reset?.at,
      summary: thread()?.summary,
    }
  })
}

function useReplyCount(thread: () => ConversationId) {
  const transcript = useTranscript()
  return createMemo(
    () =>
      transcript().filter((entry) => {
        if (entry.conversationId !== thread()) return false
        const message = entry.model?.[0]
        if (entry.kind === 'pi.user') return true
        return (
          entry.kind === 'pi.assistant' &&
          message?.role === 'assistant' &&
          message.stopReason !== 'toolUse'
        )
      }).length,
  )
}

const ThreadStart = renderEntry(StartEntry, function ThreadStartRow(props) {
  const posted = useContext(PostedThreads)
  const anchor = () => {
    const data = props.entry.data
    if (data.posted) return undefined
    if (data.replyTo !== undefined) return data.replyTo
    return posted?.().has(props.entry.conversationId) ? undefined : data.at
  }
  const start = useThreadStart(() => props.entry)
  const replies = useReplyCount(() => props.entry.conversationId)
  const context = () => (
    <Show when={start()?.handoff.reset.id === props.entry.id && start()}>
      {(found) => (
        <ThreadStartCard
          handoff={found().handoff}
          onOpenSource={() => {
            const { source, at } = found()
            const entry = anchor() ?? at
            if (entry !== undefined) events.emit('messages:open', { conversation: source, entry })
            showSurface('agent')
            switchConversation(source)
          }}
          source={found().source}
          summary={found().summary}
        />
      )}
    </Show>
  )
  return (
    <Show when={anchor()} fallback={context()}>
      {(id) => (
        <div class="flex min-w-0 flex-col gap-3" data-thread-head={props.entry.conversationId}>
          {context()}
          <ThreadAnchor id={id()} source={props.entry.data.source} />
          <RepliesDivider count={replies()} />
        </div>
      )}
    </Show>
  )
})

export default defineWebExtension({
  slots: { 'composer.top': [ModeToggle] },
  commands: [
    {
      id: 'threads.mode',
      title: 'Switch between reply and new thread',
      keys: 'tab',
      whileTyping: true,
      when: (context) => {
        const id = context.conversationId
        if (id === undefined || id !== getState().view?.conversation.id) return false
        return getState().conversations.find((item) => item.id === id)?.label !== 'thread'
      },
      run: () => events.emit(TOGGLE_MODE, null),
    },
  ],
  composer: ThreadComposer,
  messageActions: [ThreadAction],
  entries: {
    'threads.note': NoteRow,
    'threads.start': ThreadStart,
    'pi.user': ThreadedMessage,
    'pi.assistant': ThreadedMessage,
  },
  panels: [
    {
      id: PANEL,
      title: 'Thread',
      icon: MessagesSquare,
      component: ThreadPanel,
      tab: false,
    },
  ],
  provides: [
    provide(Unlisted, threadIds),
    provide(TranscriptMarks, (source) => {
      const byEntry = useThreadsByEntry(source)
      const hosts = useInlineThreadHosts()
      return createMemo(() => [...byEntry().keys()].filter((entry) => !hosts().has(entry)))
    }),
    provide(TranscriptMark, RepliesMark),
    provide(UnderRow, SidebarThreads),
  ],
})
