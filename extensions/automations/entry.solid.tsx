import type { TypedEntry } from '@earendil-works/pi-durable'
import { Timer } from '@lucide/solid'
import { Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Fold, renderEntry } from '@/sdk/solid'
import { FiredEntry } from '../entries/refs.ts'
import type { AutomationInput } from './refs.ts'

function body(text: string) {
  const trimmed = text.trim()
  if (/^[[{]/.test(trimmed))
    try {
      return `\`\`\`json\n${JSON.stringify(JSON.parse(trimmed), null, 2)}\n\`\`\``
    } catch {
      return text
    }
  return text
}

function EntryLabel(props: { data: AutomationInput }) {
  return (
    <>
      <span class="shrink-0 text-muted-foreground">{props.data.id}</span>
      <span class="min-w-0 truncate text-foreground" title={props.data.name}>
        {props.data.name}
      </span>
      <span class="shrink-0 text-success">fired</span>
    </>
  )
}

export const Fired = renderEntry(
  FiredEntry,
  function AutomationEntry(props: { entry: TypedEntry<AutomationInput> }) {
    const data = () => props.entry.data
    const message = () => props.entry.model?.[0]
    const sent = () => {
      const m = message()
      return m?.role === 'user'
        ? typeof m.content === 'string'
          ? m.content
          : m.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
        : data().text
    }
    return (
      <Fold
        card={props.entry.id}
        label={`Toggle automation ${data().id} fired report #${props.entry.id}`}
        summary={
          <>
            <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-success" />
            <span class="flex min-w-0 items-center gap-1.5 text-foreground/80">
              <EntryLabel data={data()} />
            </span>
          </>
        }
      >
        <section
          class="min-w-0 rounded-md border border-l-2 border-border border-l-success/70 bg-muted/20"
          data-automation-entry="fired"
        >
          <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[0.6875rem]">
            <Timer class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="flex min-w-0 items-center gap-1.5">
              <EntryLabel data={data()} />
            </span>
          </header>
          <Show when={sent()}>
            {(text) => (
              <div class="min-w-0 px-3 py-2.5 text-[0.8125rem] leading-relaxed">
                <Markdown text={body(text())} />
              </div>
            )}
          </Show>
        </section>
      </Fold>
    )
  },
)
