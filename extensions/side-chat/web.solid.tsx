import type { ConversationId } from '@earendil-works/pi-durable'
import { GitFork, X } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  closePanel,
  Composer,
  ConversationTranscript,
  defineWebExtension,
  errorMessage,
  notify,
  openPanel,
  provide,
  ScopedConversation,
  useConversationId,
  useConversations,
  useConversationSummary,
  useExtensionUiState,
} from '@/sdk/solid'
import { ConcludeAction } from '../conversations/ui.solid.tsx'
import { Unlisted } from '../sidebar/ui.solid.tsx'
import { OpenAction } from './refs.ts'

const PANEL = 'side-chat'
const LABEL = 'side-chat'

function useForks() {
  const [forks, setForks] = useExtensionUiState<Record<string, number>>('forks', {})
  const shown = useConversationId()
  const fork = () => {
    const id = shown()
    return id === undefined ? undefined : (forks()[id] as ConversationId | undefined)
  }
  const set = (source: ConversationId, id: ConversationId | undefined) => {
    const { [source]: _closed, ...rest } = forks()
    setForks(id === undefined ? rest : { ...rest, [source]: id })
  }
  return { shown, fork, set }
}

function OpenButton() {
  const { shown, fork, set } = useForks()
  const summary = useConversationSummary(shown)
  const open = async () => {
    const source = shown()!
    if (fork() === undefined) set(source, (await api.action(OpenAction, { source })).id)
    openPanel(PANEL)
  }
  return (
    <Show when={shown() !== undefined && summary()?.label !== LABEL}>
      <Button
        aria-label="Open a side chat"
        class="ml-auto h-5 gap-1 rounded-full px-2 font-mono text-[10.5px] font-normal text-muted-foreground hover:text-foreground"
        onClick={() =>
          open().catch((error: unknown) => notify({ level: 'error', message: errorMessage(error) }))
        }
        size={null}
        title="Ask on the side: a read-only fork that leaves this conversation running"
        variant="ghost"
      >
        <GitFork aria-hidden="true" class="size-3 text-brand" />
        side chat
      </Button>
    </Show>
  )
}

function SideChatPanel() {
  const { shown, fork, set } = useForks()
  const close = async () => {
    const id = fork()!
    await api.action(ConcludeAction, { ids: [id] })
    set(shown()!, undefined)
    closePanel()
  }
  return (
    <section aria-label="Side chat" class="flex h-full min-h-0 flex-col bg-background">
      <Show
        when={fork()}
        keyed
        fallback={
          <p class="p-4 text-[13px] text-muted-foreground">
            No side chat here. Open one with side chat above the composer.
          </p>
        }
      >
        {(id) => (
          <ScopedConversation id={id}>
            <header class="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1 pl-3">
              <GitFork class="size-3.5 shrink-0 text-brand" />
              <span class="text-[13px] font-semibold">Side chat</span>
              <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                · #{shown()} keeps running
              </span>
              <Button
                aria-label="Close side chat"
                class="size-7 text-muted-foreground"
                onClick={close}
                size="icon"
                title="Close: concludes the side chat"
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

function sideChats() {
  const conversations = useConversations()
  return createMemo(
    () => new Set(conversations().flatMap((item) => (item.label === LABEL ? [item.id] : []))),
  )
}

export default defineWebExtension({
  slots: { 'composer.top': [OpenButton] },
  panels: [{ id: PANEL, title: 'Side chat', icon: GitFork, component: SideChatPanel, tab: false }],
  provides: [provide(Unlisted, sideChats)],
})
