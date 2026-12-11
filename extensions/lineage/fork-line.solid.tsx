import type { ConversationId } from '@earendil-works/pi-durable'
import { GitFork } from '@lucide/solid'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { formatTime, ROOT, useConversationSummary, useDocOf } from '@/sdk/solid'
import { AgentMark, ConversationRef } from '../conversations/ui.solid.tsx'
import { RootsDoc } from './refs.ts'

export function ForkLine(props: {
  source: ConversationId
  at?: number
  fresh?: boolean
  label: string
  title: string
  onOpen: () => void
}) {
  const source = useConversationSummary(() => props.source)
  const roots = useDocOf(() => ROOT, RootsDoc)
  const standing = () =>
    source()?.label === 'agent' ? source()?.title?.replace(/^@/, '') : undefined
  const root = () => roots()?.roots.includes(props.source) === true
  const role = () => (root() ? 'project history' : standing() ? undefined : source()?.label)
  return (
    <div
      class="flex min-w-0 items-center gap-3 font-mono text-[0.6875rem] text-muted-foreground"
      data-fork-marker={props.source}
      data-ui="transcript-meta"
    >
      <hr class="h-px min-w-4 flex-1 border-0 border-t border-dashed border-border" />
      <span class="flex min-w-0 items-center gap-1.5">
        <GitFork class="size-3 shrink-0 text-brand" />
        <span class="shrink-0">forked from</span>
        <Button
          aria-label={props.label}
          class="flex h-auto min-w-0 shrink items-center gap-1.5 rounded-none p-0 font-mono text-[0.6875rem] font-normal text-foreground/80 hover:text-foreground"
          onClick={() => props.onOpen()}
          size={null}
          title={props.title}
          variant={null}
        >
          <Show when={standing()}>{(name) => <AgentMark name={name()} size="xs" />}</Show>
          <Show when={role()}>
            {(label) => <span class="shrink-0 text-muted-foreground max-sm:hidden">{label()}</span>}
          </Show>
          <Show
            when={!root()}
            fallback={<span class="shrink-0 text-muted-foreground/70">#{props.source}</span>}
          >
            <ConversationRef class="gap-1" id={props.source} />
          </Show>
        </Button>
        <Show when={props.at}>{(at) => <span class="shrink-0">· {formatTime(at())}</span>}</Show>
        <span class="min-w-0 truncate max-sm:hidden">
          · {props.fresh ? 'starts from the memory brief' : 'knows everything up to here'}
        </span>
      </span>
      <hr
        aria-hidden="true"
        class="h-px min-w-4 flex-1 border-0 border-t border-dashed border-border"
      />
    </div>
  )
}
