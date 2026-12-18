import type { ConversationId } from '@earendil-works/pi-durable'
import { Layers, Timer, X } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, column, errorMessage, useConversationId, useDoc, writingAs } from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import { DismissAction, PromptsDoc } from './refs.ts'
import type { ShownPrompt } from './types.shared.ts'

const NUDGE = 'compaction-nudge'

export function PromptBar(props: { prompt: ShownPrompt; conversation: ConversationId }) {
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const dismiss = (id: string, conversation: ConversationId) =>
    api.action(DismissAction, { id }, { conversationId: conversation })
  const run = async (work: () => Promise<unknown>) => {
    setPending(true)
    setError(undefined)
    try {
      await work()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }
  const press = (text: string | undefined, source: string) => {
    const { id } = props.prompt
    const conversation = props.conversation
    return run(async () => {
      if (text !== undefined)
        await writingAs(source, () => api.submit(text, 'followUp', conversation))
      await writingAs(source, () => dismiss(id, conversation))
    })
  }
  return (
    <div
      class="rounded-md border border-border/80 bg-card/60 font-mono text-[0.6875rem] text-muted-foreground"
      data-prompt-bar={props.prompt.id}
    >
      <div class="flex min-w-0 items-center gap-2 px-3 pt-2">
        {props.prompt.id === NUDGE ? (
          <Layers aria-hidden="true" class="size-3 shrink-0 text-brand" />
        ) : (
          <Timer aria-hidden="true" class="size-3 shrink-0 text-brand" />
        )}
        <span class="min-w-0 truncate text-foreground/90">{props.prompt.title}</span>
        <span class="shrink-0 truncate max-sm:hidden">
          ·{' '}
          {props.prompt.id === NUDGE ? props.prompt.id : `${props.prompt.id} ${props.prompt.name}`}
        </span>
        <span class="flex-1" />
        <Button
          aria-label={`Later: ${props.prompt.title}`}
          class="size-5 shrink-0 text-muted-foreground hover:text-foreground"
          disabled={pending()}
          onClick={(_, details) => press(undefined, details.source)}
          size={null}
          title="Later"
          variant={null}
        >
          <X class="size-3" />
        </Button>
      </div>
      <Show when={props.prompt.body}>
        <p class="px-3 pt-1 font-sans text-[0.8125rem] leading-relaxed text-foreground/80">
          {props.prompt.body}
        </p>
      </Show>
      <div class="flex flex-wrap items-center gap-1.5 px-3 pt-1.5 pb-2">
        <For each={props.prompt.actions}>
          {(action, index) => (
            <Button
              disabled={pending()}
              onClick={(_, details) => press(action.text, details.source)}
              size="xs"
              title={action.text}
              variant={index() === 0 ? 'default' : 'ghost'}
            >
              {action.label}
            </Button>
          )}
        </For>
        <Show when={error()}>
          {(message) => (
            <span class="min-w-0 truncate text-destructive" role="alert">
              {message()}
            </span>
          )}
        </Show>
      </div>
    </div>
  )
}

export function PromptBars(props: SolidComposerProps) {
  const prompts = useDoc(PromptsDoc)
  const conversation = useConversationId()
  return (
    <>
      <Show when={!props.dock && conversation() !== undefined && prompts()?.prompts.length}>
        <div class={cn(column(props.dock), 'flex flex-col gap-1.5 pb-1.5')}>
          <For each={prompts()?.prompts ?? []} keyed={(prompt) => `${prompt.id}:${prompt.at}`}>
            {(prompt) => <PromptBar conversation={conversation()!} prompt={prompt()} />}
          </For>
        </div>
      </Show>
      {props.core}
    </>
  )
}
