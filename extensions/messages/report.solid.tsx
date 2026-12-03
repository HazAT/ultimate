import type { EntryRecord } from '@earendil-works/pi-durable'
import { Send } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show, createMemo } from 'solid-js'
import { Card, ROOT, cn, useDocOf } from '@/sdk/solid'
import { Navigate, openMessage } from './card-parts.solid.tsx'
import { outgoingState } from './data.web.ts'
import { MessagesDoc } from './refs.ts'
import { Address } from './ui.solid.tsx'

export function ReportText(props: { entry: EntryRecord; core: JSX.Element }) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const sent = createMemo(() =>
    log()?.messages.find(
      (m) => m.from === props.entry.conversationId && m.routed === props.entry.id,
    ),
  )
  return (
    <Show fallback={props.core} when={sent()}>
      {(message) => {
        const state = () => outgoingState(message(), false, false)
        const target = () => {
          const to = message().to
          return typeof to === 'number' && message().entry !== undefined ? to : undefined
        }
        return (
          <Card data-message-report={message().id}>
            <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
              <Send class="size-3.5 text-brand" />
              <span>{message().report ? 'Report to' : 'Note to'}</span>
              <span class="flex min-w-0 text-foreground">
                <Address id={message().to} remote={message().remote} />
              </span>
              <Show when={state()}>
                {(value) => (
                  <span class={cn(value() === 'failed' && 'text-destructive')}>· {value()}</span>
                )}
              </Show>
              <Show when={target()}>
                {(destination) => (
                  <Navigate
                    aria-label={`Open #${destination()}'s report ${message().id}`}
                    class="ml-auto"
                    onClick={() => openMessage(destination(), { entry: message().entry! })}
                  >
                    Open
                  </Navigate>
                )}
              </Show>
            </header>
            <div
              class="min-w-0 px-3 py-3 [&_.code-block_pre]:break-words [&_.code-block_pre]:whitespace-pre-wrap"
              data-message-body
            >
              {props.core}
            </div>
          </Card>
        )
      }}
    </Show>
  )
}
