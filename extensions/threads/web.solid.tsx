import type { ModelThinkingLevel } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createMemo, createSignal, Show, useContext } from 'solid-js'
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
  useAgent,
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
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { ConcludeAction, FeatureTag, useConcluded } from '../conversations/ui.solid.tsx'
import { ThreadDoc } from '../conversations/refs.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ThreadStartCard } from '../messages/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { FamilyDoc } from '../models/refs.ts'
import { PickContext } from '../models/ui.solid.tsx'
import type { ModelPick } from '../models/ui.solid.tsx'
import { StartAction } from './refs.ts'
import { NoteRow } from './note.solid.tsx'
import { RepliesMark, SidebarThreads, ThreadedMessage } from './rows.solid.tsx'
import {
  PANEL,
  threadIds,
  useInlineThreadHosts,
  useThreadFeature,
  useThreadsByEntry,
  useOpenThread,
} from './state.solid.tsx'

const isStandingAgent = (label: string | undefined) => label === 'agent'

function useComposerMode() {
  const [modes, setModes] = useExtensionUiState<Record<string, 'thread'>>('mode', {})
  const shown = useConversationId()
  const summary = useConversationSummary(shown)
  const allowed = () => shown() !== undefined && isStandingAgent(summary()?.label)
  const thread = () => {
    const id = shown()
    return id !== undefined && allowed() && modes()[id] === 'thread'
  }
  const set = (on: boolean) => {
    const id = shown()
    if (id === undefined || !allowed()) return
    const { [id]: _reply, ...rest } = modes()
    setModes(on ? { ...rest, [id]: 'thread' } : rest)
  }
  return { shown, allowed, thread, set }
}

function ThreadComposer(props: SolidComposerProps) {
  const { shown, allowed, thread } = useComposerMode()
  const { open } = useOpenThread()
  const scoped = useContext(ConversationScope) !== null
  const agent = useAgent()
  const recorded = useDoc(FamilyDoc)
  const [choice, setChoice] = createSignal<{
    model: { provider: string; modelId: string }
    thinkingLevel?: ModelThinkingLevel
    family: string | null
  }>()
  const pick: ModelPick = {
    name: 'Thread',
    active: thread,
    ref: () => choice()?.model ?? agent().model,
    thinking: () => choice()?.thinkingLevel ?? agent().thinkingLevel,
    family: () => (choice() ? (choice()!.family ?? undefined) : (recorded()?.name ?? undefined)),
    pickFamily: async () => undefined,
    pickModel: async (model, family) => {
      setChoice({ model, family })
    },
    setThinking: async (level) => {
      const current = pick.ref()
      if (current)
        setChoice({ model: current, thinkingLevel: level, family: choice()?.family ?? null })
    },
  }
  const target = createMemo((): ComposerTarget | undefined =>
    thread()
      ? {
          placeholder: 'Start a new thread…',
          name: `a new thread of #${shown()}`,
          images: true,
          send: async (text, images) => {
            const source = shown()!
            const who = writerNow()
            const picked = choice()
            const { id } = await api.action(StartAction, {
              source,
              text,
              images: [...images],
              ...(picked
                ? {
                    model: picked.model,
                    thinkingLevel: picked.thinkingLevel,
                    family: picked.family,
                  }
                : {}),
            })
            setChoice(undefined)
            writingAs(who, () => open(source, { thread: id }))
          },
        }
      : undefined,
  )
  return (
    <Show when={!scoped && !props.dock && allowed()} fallback={props.core}>
      <div
        class={cn(
          'contents',
          thread() &&
            '[&_[data-ui=prompt-box]]:border-brand/60! [&_[data-ui=prompt-box]]:bg-brand/4',
        )}
        data-thread-mode={thread() ? '' : undefined}
      >
        <ComposerRedirect value={target}>
          <PickContext value={pick}>{props.core}</PickContext>
        </ComposerRedirect>
      </div>
    </Show>
  )
}

const TOGGLE_MODE = 'threads:toggle-mode'

function ModeToggle() {
  const { allowed, thread, set } = useComposerMode()
  useEvent(TOGGLE_MODE, () => set(!thread()))
  return (
    <Show when={allowed()}>
      <Toggle
        aria-label="Start conversations in a thread"
        bind={[thread, set]}
        class="ml-auto h-5 min-w-0 max-w-full shrink-[0.01] gap-1.5 rounded-full px-2 font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground data-pressed:bg-brand/15 data-pressed:text-brand"
        size={null}
        title="While on, messages sent here start new threads beside this conversation, which carries on. Tab in the prompt box switches it (plain Tab only, not inside a menu)."
        variant="ghost"
      >
        <MessagesSquare aria-hidden="true" class="size-3 shrink-0" />
        <span class="truncate">Start conversations in a thread</span>
        <Kbd class="h-4 bg-transparent px-0 font-mono text-[0.625rem] text-muted-foreground/70 max-sm:hidden! pointer-coarse:hidden!">
          ⇥ Tab
        </Kbd>
      </Toggle>
    </Show>
  )
}

function ThreadAction(props: { entry: EntryRecord; text: string }) {
  const { open } = useOpenThread()
  const summary = useConversationSummary(() => props.entry.conversationId)
  const byEntry = useThreadsByEntry(() => props.entry.conversationId)
  const existing = () => byEntry().get(props.entry.id)?.[0]
  const docked = useContext(ConversationScope) !== null || useContext(AnchorScope) !== null
  return (
    <Show
      when={!docked && props.entry.kind !== 'threads.note' && isStandingAgent(summary()?.label)}
    >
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
          <p class="p-4 text-[0.8125rem] text-muted-foreground">
            No thread open. Switch on Start conversations in a thread and send, or use Thread on any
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
  const featureOf = useThreadFeature()
  const concluded = useConcluded()
  const feature = () => (props.thread !== undefined ? featureOf(props.thread) : undefined)
  const accent = () => (feature() ? featureAccent(feature()!) : undefined)
  const closed = () => props.thread !== undefined && concluded().includes(props.thread)
  return (
    <header
      class="flex h-10 min-w-0 shrink-0 items-center gap-2 border-b border-border/60 pr-1 pl-3"
      data-feature={feature()}
      data-thread-header={props.thread ?? 'draft'}
    >
      <MessagesSquare
        aria-hidden="true"
        class={cn('size-3.5 shrink-0', accent()?.text ?? 'text-brand', closed() && 'opacity-60')}
      />
      <Show when={feature()}>
        {(tag) => (
          <FeatureTag
            class={cn('max-w-[40%] shrink-0', closed() && 'opacity-60')}
            feature={tag()}
          />
        )}
      </Show>
      <span class="min-w-0 truncate text-[0.8125rem] font-semibold" data-thread-title>
        {props.title}
      </span>
      <Button
        aria-label={`Open source conversation #${props.source}`}
        class="h-auto shrink-0 p-0 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:text-foreground"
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
      <Button
        aria-label={props.thread ? `Close thread #${props.thread}` : 'Discard new thread'}
        class="ml-auto size-7 shrink-0 text-muted-foreground"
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
            class="font-mono text-[0.6875rem] text-muted-foreground/70"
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
  const anchor = () => props.entry.data.replyTo
  const start = useThreadStart(() => props.entry)
  const replies = useReplyCount(() => props.entry.conversationId)
  const featureOf = useThreadFeature()
  const feature = () => featureOf(props.entry.conversationId)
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
          <ThreadAnchor feature={feature()} id={id()} source={props.entry.data.source} />
          <RepliesDivider count={replies()} feature={feature()} />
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
      title: 'Toggle starting conversations in a thread',
      keys: 'tab',
      whileTyping: true,
      when: (context) => {
        const id = context.conversationId
        if (id === undefined || id !== getState().view?.conversation.id) return false
        return isStandingAgent(getState().conversations.find((item) => item.id === id)?.label)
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
      when: (conversation) =>
        isStandingAgent(conversation.label) ||
        getState().conversations.some(
          (item) => item.label === 'thread' && item.forkOf?.conversationId === conversation.id,
        ),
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
