import { Check, ExternalLink, MessageSquare } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button, buttonVariants } from '@/components/ui/button.solid.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  formatAgo,
  showSurface,
  switchConversation,
  useNow,
} from '@/sdk/solid'
import { SeenAction } from './refs.ts'
import type { Source, UnreadAnswer } from './refs.ts'
import { inboxSource } from './sources.web.ts'

export function AnswerPane(props: {
  answer: UnreadAnswer
  source?: Source
  refetch: () => Promise<unknown>
}) {
  const now = useNow(30_000)
  const [error, setError] = createSignal<string>()
  const openLabel = () =>
    props.answer.source === undefined
      ? `Open ${props.answer.name}`
      : `Open in ${props.answer.label}`
  const href = () => {
    if (!props.source || props.source.offline) return undefined
    const url = inboxSource(props.source).open({ conversation: props.answer.conversation })
    return url && /^https?:\/\//.test(url) ? url : undefined
  }
  const openHere = () => {
    showSurface('agent')
    switchConversation(props.answer.conversation)
  }
  const gotIt = async () => {
    const { source, conversation, at } = props.answer
    setError(undefined)
    try {
      await api.action(SeenAction, { ...(source !== undefined && { source }), conversation, at })
      await props.refetch()
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  return (
    <section class="min-w-0 overflow-hidden rounded-lg border border-border/70 bg-card/60">
      <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-4 py-2 font-mono text-[0.6875rem] text-muted-foreground">
        <MessageSquare aria-hidden="true" class="size-3.5 shrink-0 text-brand" />
        <span>Answered</span>
        <time
          class="ml-auto shrink-0 tabular-nums"
          datetime={new Date(props.answer.at).toISOString()}
          title={new Date(props.answer.at).toLocaleString()}
        >
          {formatAgo(props.answer.at, now(), { ago: true })}
        </time>
      </header>
      <Show when={props.answer.asked}>
        {(asked) => (
          <div class="px-4 py-4">
            <div class="font-mono text-[0.6875rem] text-muted-foreground">You asked</div>
            <blockquote class="mt-1 border-l-2 border-border pl-3 text-[0.9375rem] leading-6 break-words text-foreground/90">
              {asked()}
            </blockquote>
          </div>
        )}
      </Show>
      <footer class="flex flex-wrap items-center gap-2 border-t border-border/60 px-3 py-2">
        <Show
          when={props.answer.source !== undefined}
          fallback={
            <Button class="text-muted-foreground" onClick={openHere} size="sm" variant="ghost">
              {openLabel()}
            </Button>
          }
        >
          <Show
            when={href()}
            fallback={
              <Tooltip>
                <TooltipTrigger
                  aria-label={openLabel()}
                  render={(trigger) => (
                    <span
                      {...trigger}
                      aria-disabled="true"
                      class={cn(
                        buttonVariants({ size: 'sm', variant: 'ghost' }),
                        'text-muted-foreground opacity-50',
                      )}
                    />
                  )}
                >
                  <ExternalLink class="size-3.5" /> {openLabel()}
                </TooltipTrigger>
                <TooltipContent side="top">
                  {props.answer.label} cannot be reached from this page
                </TooltipContent>
              </Tooltip>
            }
          >
            {(link) => (
              <Button
                class="text-muted-foreground"
                render={(attrs) => <a {...attrs} aria-label={openLabel()} href={link()} />}
                size="sm"
                variant="ghost"
              >
                <ExternalLink class="size-3.5" /> {openLabel()}
              </Button>
            )}
          </Show>
        </Show>
        <Button onClick={gotIt} size="sm" variant="outline">
          <Check class="size-3.5" /> Got it
        </Button>
        <Show when={error()}>
          <p role="alert" class="w-full font-mono text-[0.6875rem] text-error">
            {error()}
          </p>
        </Show>
      </footer>
    </section>
  )
}
