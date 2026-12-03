import { CircleAlert, CloudOff, RefreshCw } from '@lucide/solid'
import { For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderEntry, ROOT, switchConversation, useDocOf } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { OutageEntry } from './entries.shared.ts'
import { OutagesDoc } from './refs.ts'
import type { Outage as OutageData } from './refs.ts'

const duration = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes} min`
}
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const backLine = (outage: OutageData) =>
  `back after ${duration(outage.at - outage.since)} · resumed ${outage.conversations.length} · skipped ${count(outage.skipped, 'fire')}`

export const Outage = renderEntry(OutageEntry, (props) => {
  const live = useDocOf(() => ROOT, OutagesDoc)
  const recovery = () => props.entry.data.state === 'back'
  const outage = (): OutageData => {
    const { data } = props.entry
    const doc = live()
    if (data.state !== 'down' || doc === undefined) return data
    return doc?.outages?.[data.id] ?? { ...data, state: 'ended' }
  }
  const ended = () => outage().state === 'ended'
  return (
    <Show
      when={!recovery()}
      fallback={
        <p class="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <RefreshCw class="size-3.5 text-primary" />
          <span class="text-foreground">{outage().failing}</span>
          <span>{backLine(outage())}</span>
        </p>
      }
    >
      <section
        class={[
          'min-w-0 rounded-md border border-border border-l-2 bg-muted/20',
          outage().state === 'back'
            ? 'border-l-primary/60'
            : ended()
              ? 'border-l-muted-foreground/40'
              : 'border-l-destructive/60',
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
            <Match when={ended()}>
              <CloudOff class="size-3.5" />
            </Match>
          </Switch>
          <span class="text-foreground">{outage().failing}</span>
          <span>
            {outage().state === 'back'
              ? backLine(outage())
              : outage().state === 'down'
                ? `${outage().network ? 'unreachable' : 'provider outage'} for ${duration(outage().at - outage().since)}`
                : ended()
                  ? 'outage ended'
                  : `still failing after ${duration(outage().at - outage().since)}`}
          </span>
        </header>
        <div class="space-y-2 px-3 py-3 text-[13px] leading-relaxed">
          <p
            class={[
              'whitespace-pre-wrap',
              outage().state === 'back' || ended() ? 'text-muted-foreground' : 'text-destructive',
            ]}
          >
            {outage().error}
          </p>
          <Show when={outage().state === 'down'}>
            <p class="font-mono text-[11px] text-muted-foreground">
              {count(outage().failed, 'failed run')} ·{' '}
              {count(outage().conversations.length, 'conversation')} held ·{' '}
              {count(outage().skipped, 'fire')} skipped
            </p>
          </Show>
          <p class="text-[12px] text-muted-foreground">
            {outage().state === 'down'
              ? `They wait instead of retrying one by one${outage().network ? ', and recurring automations skip their fires' : ''}. Ultimate checks ${outage().network ? 'again with growing pauses, up to every 5 min,' : 'the model every 30 s'} and resumes each once it answers.`
              : outage().state === 'back'
                ? `Resumed ${count(outage().conversations.length, 'conversation')} once.`
                : ended()
                  ? 'Ultimate no longer watches this outage; resume a conversation it stopped with a message if it still needs it.'
                  : `Gave up on ${count(outage().conversations.length, 'conversation')}; resume them with a message once the model works.`}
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
    </Show>
  )
})
