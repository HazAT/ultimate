import type { ConversationId } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  closePanel,
  Composer,
  composerDraft,
  ConversationTranscript,
  defineWebExtension,
  errorMessage,
  notify,
  openPanel,
  provide,
  ScopedConversation,
  useConversationId,
  useConversations,
  useExtensionUiState,
} from '@/sdk/solid'
import { ConcludeAction } from '../conversations/ui.solid.tsx'
import { Unlisted } from '../sidebar/ui.solid.tsx'
import { StartAction } from './refs.ts'

const PANEL = 'threads'
const LABEL = 'thread'

function useOpenThread() {
  const [open, setOpen] = useExtensionUiState<Record<string, number>>('open', {})
  const shown = useConversationId()
  const thread = () => {
    const id = shown()
    return id === undefined ? undefined : (open()[id] as ConversationId | undefined)
  }
  const set = (source: ConversationId, id: ConversationId | undefined) => {
    const { [source]: _closed, ...rest } = open()
    setOpen(id === undefined ? rest : { ...rest, [source]: id })
  }
  return { shown, thread, set }
}

function StartButton() {
  const { shown, set } = useOpenThread()
  const start = async () => {
    const source = shown()!
    const draft = composerDraft(source)
    if (!draft.text.trim() && !draft.images.length)
      throw new Error('Type the first message of the thread, then start it')
    const done = draft.reserve()
    if (!done) return
    try {
      const { id } = await api.action(StartAction, {
        source,
        text: draft.text,
        images: draft.images,
      })
      done('all')
      set(source, id)
      openPanel(PANEL)
    } catch (error) {
      done()
      throw error
    }
  }
  return (
    <Show when={shown() !== undefined}>
      <Button
        aria-label="Start new thread"
        class="ml-auto h-5 gap-1 rounded-full px-2 font-mono text-[10.5px] font-normal text-muted-foreground hover:text-foreground"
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

function ThreadPanel() {
  const { shown, thread, set } = useOpenThread()
  const close = async () => {
    await api.action(ConcludeAction, { ids: [thread()!] })
    set(shown()!, undefined)
    closePanel()
  }
  return (
    <section aria-label="Thread" class="flex h-full min-h-0 flex-col bg-background">
      <Show
        when={thread()}
        keyed
        fallback={
          <p class="p-4 text-[13px] text-muted-foreground">
            No thread open. Type a message and press start new thread above the composer.
          </p>
        }
      >
        {(id) => (
          <ScopedConversation id={id}>
            <header class="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1 pl-3">
              <MessagesSquare class="size-3.5 shrink-0 text-brand" />
              <span class="text-[13px] font-semibold">Thread</span>
              <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                · #{id} of #{shown()}
              </span>
              <Button
                aria-label="Close thread"
                class="size-7 text-muted-foreground"
                onClick={close}
                size="icon"
                title="Close: concludes the thread; its branches report to this conversation"
                variant="ghost"
              >
                <X class="size-3.5" />
              </Button>
            </header>
            <ConversationTranscript dock />
            <Composer dock />
          </ScopedConversation>
        )}
      </Show>
    </section>
  )
}

function threadIds() {
  const conversations = useConversations()
  return createMemo(
    () => new Set(conversations().flatMap((item) => (item.label === LABEL ? [item.id] : []))),
  )
}

export default defineWebExtension({
  slots: { 'composer.top': [StartButton] },
  panels: [
    { id: PANEL, title: 'Thread', icon: MessagesSquare, component: ThreadPanel, tab: false },
  ],
  provides: [provide(Unlisted, threadIds)],
})
