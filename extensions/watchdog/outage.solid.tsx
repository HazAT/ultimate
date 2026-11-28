import { CircleAlert, CloudOff, RefreshCw } from '@lucide/solid'
import { For, Match, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderEntry, switchConversation } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { OutageEntry } from './entries.shared.ts'

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000))

export const Outage = renderEntry(OutageEntry, (props) => {
  const outage = () => props.entry.data
  return (
    <section
      class={[
        'min-w-0 rounded-md border border-border border-l-2 bg-muted/20',
        outage().state === 'back' ? 'border-l-primary/60' : 'border-l-destructive/60',
      ]}
    >
      <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
        <Switch>
          <Match when={outage().state === 'down'}>
            <CloudOff class="size-3.5 text-destructive" />
          </Match>
          <Match when={outage().state === 'back'}>
            <RefreshCw class="size-3.5 text-primary" />
          </Match>
          <Match when={outage().state === 'gave-up'}>
            <CircleAlert class="size-3.5 text-destructive" />
          </Match>
        </Switch>
        <span class="text-foreground">{outage().model}</span>
        <span>
          {outage().state === 'back'
            ? `answers again after ${minutes(outage().at - outage().since)} min`
            : outage().state === 'down'
              ? 'provider outage'
              : `still failing after ${minutes(outage().at - outage().since)} min`}
        </span>
      </header>
      <div class="space-y-2 px-3 py-3 text-[13px] leading-relaxed">
        <p
          class={[
            'whitespace-pre-wrap',
            outage().state === 'back' ? 'text-muted-foreground' : 'text-destructive',
          ]}
        >
          {outage().error}
        </p>
        <p class="text-[12px] text-muted-foreground">
          {outage().state === 'down'
            ? `Stopped ${outage().conversations.length} conversations. They wait instead of retrying one by one; Ultimate checks the model every 30 s and resumes each once it answers.`
            : outage().state === 'back'
              ? `Resumed ${outage().conversations.length} conversations once.`
              : `Gave up on ${outage().conversations.length} conversations; resume them with a message once the model works.`}
        </p>
        <ul class="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
          <For each={outage().conversations} keyed={(item) => item.conversation}>
            {(item) => (
              <li class="min-w-0">
                <Button
                  aria-label={`Open #${item().conversation} from outage card #${props.entry.id}`}
                  class="min-w-0 shrink text-[11px] font-normal text-foreground hover:underline"
                  onClick={() => switchConversation(item().conversation)}
                  size={null}
                  variant={null}
                >
                  <ConversationRef id={item().conversation} title={item().title} />
                </Button>
              </li>
            )}
          </For>
        </ul>
      </div>
    </section>
  )
})
