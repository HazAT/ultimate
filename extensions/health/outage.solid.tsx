import { CloudCheck, CloudOff } from '@lucide/solid'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { formatTime, renderEntry, switchConversation, useConversationId } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { OutageEntry, RecoveredEntry } from './entries.shared.ts'
import type { Outage as OutageData } from './refs.ts'

const whatHappensNext = (outage: OutageData) =>
  outage.cause === 'auth'
    ? `Its login was refused, so runs on it stay stopped: log in to ${outage.provider} again (⌘K → Log in to a provider), then resume them.`
    : outage.cause === 'billing'
      ? `Its account hit a credit or spending limit, so runs on it stay stopped until that is sorted out; then resume them.`
      : `Runs on it stop with this error, and each continues by itself a few times over about 50 minutes. The status line warns until a call to ${outage.provider} succeeds again.`

function Failing(props: { outage: OutageData; id: number }) {
  const shown = useConversationId()
  const outage = () => props.outage
  return (
    <section
      class="min-w-0 rounded-md border border-border border-l-2 border-l-destructive/60 bg-muted/20"
      data-health-outage="failing"
    >
      <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
        <CloudOff class="size-3.5 text-destructive" />
        <span class="text-foreground">{outage().provider}</span>
        <span>is failing</span>
        <span class="ml-auto truncate">{formatTime(outage().at)}</span>
      </header>
      <div class="space-y-2 px-3 py-3 text-[13px] leading-relaxed">
        <p class="whitespace-pre-wrap text-destructive">
          {outage().error ?? outage().summary ?? 'Its calls kept failing.'}
        </p>
        <Show when={outage().conversation}>
          {(conversation) => (
            <p class="flex flex-wrap items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <span>{outage().model} in</span>
              <Show
                when={conversation() !== shown()}
                fallback={<ConversationRef class="text-foreground" id={conversation()} />}
              >
                <Button
                  aria-label={`Open the failed call's conversation from outage #${props.id}`}
                  class="min-w-0 text-[11px] font-normal text-foreground hover:underline"
                  onClick={() => switchConversation(conversation())}
                  size={null}
                  variant={null}
                >
                  <ConversationRef id={conversation()} />
                </Button>
              </Show>
            </p>
          )}
        </Show>
        <p class="text-[12px] text-muted-foreground">{whatHappensNext(outage())}</p>
      </div>
    </section>
  )
}

export const Outage = renderEntry(OutageEntry, (props) => (
  <Failing outage={props.entry.data} id={props.entry.id} />
))

export const Recovered = renderEntry(RecoveredEntry, (props) => (
  <div
    class="flex items-center gap-3 font-mono text-[11px] text-muted-foreground/80 before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border"
    data-health-outage="ok"
  >
    <span class="flex min-w-0 items-center gap-1.5">
      <CloudCheck class="size-3 shrink-0" />
      <span class="text-foreground">{props.entry.data.provider}</span>
      <span class="truncate">answers again · {formatTime(props.entry.data.at)}</span>
    </span>
  </div>
))
