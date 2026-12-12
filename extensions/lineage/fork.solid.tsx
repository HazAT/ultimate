import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { GitFork } from '@lucide/solid'
import { createMemo, For, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ConversationScope,
  events,
  showSurface,
  switchConversation,
  useConversationId,
  useConversations,
  useConversationSummary,
  useDoc,
  useTranscript,
} from '@/sdk/solid'
import { ThreadDoc } from '../conversations/refs.ts'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ForkLine } from './fork-line.solid.tsx'
import { forksOf, forkStart } from './fork.web.ts'
import { handoffOf } from './handoff.web.ts'

export function forkPoints(source: () => ConversationId | undefined) {
  const conversations = useConversations()
  return createMemo(() => {
    const id = source()
    if (id === undefined) return []
    return forksOf(conversations(), id).map((fork) => fork.forkOf!.at)
  })
}

export function ForkedHere(props: { conversation: ConversationId; entry: EntryId }) {
  const conversations = useConversations()
  const forks = createMemo(() => forksOf(conversations(), props.conversation, props.entry))
  const scoped = useContext(ConversationScope) !== null
  return (
    <Show when={forks().length > 0}>
      <div
        class="flex min-w-0 items-center gap-3 font-mono text-[0.6875rem] text-muted-foreground"
        data-forked-here={props.entry}
        data-ui="transcript-meta"
      >
        <hr class="h-px min-w-4 flex-1 border-0 border-t border-dashed border-border" />
        <span class="flex min-w-0 items-center gap-1.5">
          <GitFork class="size-3 shrink-0 text-brand" />
          <For each={forks()}>
            {(fork, index) => (
              <>
                <Show when={index() > 0}>
                  <span class="shrink-0">·</span>
                </Show>
                <Button
                  aria-label={`Open fork #${fork.id} of #${props.conversation}${scoped ? ' (docked)' : ''}`}
                  class="flex h-auto min-w-0 items-center gap-1.5 rounded-none p-0 font-mono text-[0.6875rem] font-normal text-foreground/80 hover:text-foreground"
                  onClick={() => {
                    showSurface('agent')
                    switchConversation(fork.id)
                  }}
                  size={null}
                  title={`Open #${fork.id}`}
                  variant={null}
                >
                  <ConversationRef class="gap-1" id={fork.id} />
                </Button>
              </>
            )}
          </For>
          <span class="shrink-0">forked here</span>
        </span>
        <hr
          aria-hidden="true"
          class="h-px min-w-4 flex-1 border-0 border-t border-dashed border-border"
        />
      </div>
    </Show>
  )
}

export function ForkMarker() {
  const id = useConversationId()
  const entries = useTranscript()
  const summary = useConversationSummary(id)
  const forkOf = () => summary()?.forkOf
  const scoped = useContext(ConversationScope) !== null
  const start = createMemo(() => {
    const fork = forkOf()
    const own = id()
    return fork && own !== undefined ? forkStart(entries(), own, fork.at) : undefined
  })
  const fresh = createMemo(() => handoffOf(entries(), id()) !== undefined)
  const thread = useDoc(ThreadDoc)
  const open = () => {
    const fork = forkOf()!
    const { entry, call } = start()!.reveal
    showSurface('agent')
    switchConversation(fork.conversationId)
    events.emit('messages:open', {
      conversation: fork.conversationId,
      entry,
      ...(call ? { call } : {}),
    })
  }
  return (
    <Show when={summary()?.label !== 'thread' && thread()?.source === undefined && start()}>
      {(point) => (
        <ForkLine
          at={point().at}
          fresh={fresh()}
          label={`Open fork source #${forkOf()!.conversationId} of #${id()}${scoped ? ' (docked)' : ''}`}
          onOpen={open}
          source={forkOf()!.conversationId}
          title={`Open #${forkOf()!.conversationId} at entry ${forkOf()!.at}`}
        />
      )}
    </Show>
  )
}
