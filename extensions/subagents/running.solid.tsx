import type { ConversationId } from '@earendil-works/pi-durable'
import { SquareArrowOutUpRight } from '@lucide/solid'
import { createMemo, For } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  LiveWork,
  ROOT,
  ScopedConversation,
  switchConversation,
  useConversationId,
  useConversations,
  useDocOf,
  useTasks,
  type ConversationSummary,
} from '@/sdk/solid'
import { underwayOf } from '../../lib/underway.shared.ts'
import {
  AgentMark,
  hiddenConversationIds,
  useConcluded,
  useOverview,
} from '../conversations/ui.solid.tsx'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { openAgentSource, RunName } from './run-name.solid.tsx'

export function RunningSubagents() {
  const parent = useConversationId()
  const conversations = useConversations()
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const tasks = useTasks()
  const overview = useOverview()
  const concluded = useConcluded()
  const active = createMemo(() => {
    const id = parent()
    if (id === undefined) return []
    const all = conversations()
    const hidden = hiddenConversationIds(all, concluded())
    const underway = underwayOf(all, {
      overview: overview(),
      queue: workspaces()?.queue,
      live: tasks()?.tasks ?? {},
    })
    return all
      .filter(
        (child) =>
          child.parentConversationId === id &&
          child.ownerTaskId !== undefined &&
          !hidden.has(child.id) &&
          (child.busy || underway(child.id) !== undefined),
      )
      .toSorted((a, b) => a.id - b.id)
  })
  return (
    <For each={active()} keyed={(child) => child.id}>
      {(child) => <Running child={child()} parent={parent()!} />}
    </For>
  )
}

function Running(props: { child: ConversationSummary; parent: ConversationId }) {
  const name = () => props.child.label || props.child.title || 'agent'
  return (
    <section
      class="min-w-0 rounded-md border border-border/80 bg-card/50"
      data-running-subagent={props.child.id}
    >
      <header class="flex min-w-0 items-center gap-2 py-1.5 pr-1.5 pl-3 font-mono text-[0.6875rem] text-muted-foreground">
        <span class="living-breathe inline-flex">
          <AgentMark name={name()} presence="working" size="xs" />
        </span>
        <span class="min-w-0 flex-1 truncate">
          <span class="text-foreground/90">
            <RunName id={props.child.id} label={name()} />
          </span>
          <span class="text-muted-foreground/70"> #{props.child.id}</span>
        </span>
        <Button
          aria-label={`Open conversation #${props.child.id}`}
          class="flex h-6 shrink-0 items-center gap-1.5 rounded px-2 text-[0.6875rem] text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() =>
            openAgentSource(
              switchConversation,
              { conversation: props.child.id },
              { conversation: props.parent },
            )
          }
          size={null}
          variant={null}
        >
          <SquareArrowOutUpRight class="size-3" />
          Open
        </Button>
      </header>
      <ScopedConversation id={props.child.id}>
        <LiveWork class="border-t border-border/60 px-3 pt-2 pb-2.5" />
      </ScopedConversation>
    </section>
  )
}
