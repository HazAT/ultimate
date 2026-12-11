import type { ConversationId } from '@earendil-works/pi-durable'
import { BookOpen, ChevronRight, StickyNote, X } from '@lucide/solid'
import { createEffect, createSignal, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible.solid.tsx'
import {
  ROOT,
  api,
  dismissMissingConversation,
  errorMessage,
  getState,
  keepLast,
  renderEntry,
  switchConversation,
  useAction,
  useStore,
  writingAs,
} from '@/sdk/solid'
import { ChapterOfAction, ContinueAction, ContinuedEntry } from './refs.ts'

export const Continued = renderEntry(ContinuedEntry, function ContinuedRow(props) {
  const reference = () => `${props.entry.data.chapter}#${props.entry.data.from}`
  const text = () => {
    const message = props.entry.model?.[0]
    return message?.role === 'user' && typeof message.content === 'string' ? message.content : ''
  }
  return (
    <Collapsible class="group/recap min-w-0 rounded-md border border-l-2 border-note/25 border-l-note/60 bg-note/6">
      <CollapsibleTrigger
        aria-label={`Continued from ${reference()}`}
        class="flex w-full min-w-0 items-center gap-2 border-b border-note/15 px-3 py-2 text-left font-mono text-[0.6875rem] text-foreground"
      >
        <StickyNote class="size-3.5 shrink-0 text-note" />
        <span class="min-w-0 flex-1 truncate">Continued from {reference()}</span>
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-open/recap:rotate-90" />
      </CollapsibleTrigger>
      <div class="min-w-0 px-3 py-2.5 text-[0.8125rem] leading-relaxed">
        <div class="max-h-[4.5em] overflow-hidden group-data-open/recap:max-h-none">
          <Markdown text={text()} />
        </div>
      </div>
    </Collapsible>
  )
})

export function ChapterNotice() {
  const missing = useStore((state) => (state.requested === undefined ? state.missing : undefined))
  return (
    <Show when={missing()} keyed>
      {(id) => <ClosedChapter id={id} />}
    </Show>
  )
}

function ClosedChapter(props: { id: ConversationId }) {
  const found = useAction(ChapterOfAction, () => ({ id: props.id }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const [continueError, setContinueError] = createSignal<string>()
  const dismiss = () => dismissMissingConversation(props.id)
  createEffect(
    () => !found.error() && found.data() === null,
    (absent) => {
      if (absent) dismiss()
    },
  )
  const continueConversation = async (
    _event: unknown,
    { source }: { source: Parameters<typeof writingAs>[0] },
  ) => {
    const from = props.id
    setContinueError(undefined)
    try {
      const id = await api.action(ContinueAction, { id: from })
      const { requested, missing } = getState()
      if (requested === undefined && missing === from)
        writingAs(source, () => switchConversation(id))
    } catch (error) {
      setContinueError(errorMessage(error))
    }
  }
  return (
    <Show when={found.error() || found.data()}>
      <div class="pointer-events-auto min-w-0 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground">
        <div class="flex min-w-0 items-center gap-2">
          <BookOpen class="size-3.5 shrink-0" />
          <output class="min-w-0 flex-1 wrap-break-word">
            <Show when={!found.error() && found.data()} fallback="Could not check the chapter">
              {(result) => (
                <>
                  <span class="font-mono text-foreground">#{props.id}</span>
                  {result().title ? ` ${result().title}` : ''} lives in chapter{' '}
                  <span class="font-mono text-foreground">{result().chapter}</span>
                </>
              )}
            </Show>
          </output>
          <Show
            when={found.error()}
            fallback={
              <Button size="sm" variant="outline" onClick={continueConversation}>
                Continue
              </Button>
            }
          >
            <Button size="sm" variant="outline" onClick={() => found.refetch()}>
              Retry
            </Button>
          </Show>
          <Button
            size="icon"
            variant="ghost"
            class="size-7 shrink-0"
            aria-label="Dismiss chapter notice"
            onClick={dismiss}
          >
            <X class="size-3.5" />
          </Button>
        </div>
        <Show when={continueError()}>
          {(message) => (
            <p class="mt-1 wrap-break-word text-error" role="alert">
              {message()}
            </p>
          )}
        </Show>
      </div>
    </Show>
  )
}
