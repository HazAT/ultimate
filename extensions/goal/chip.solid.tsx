import { Flag } from '@lucide/solid'
import { For, Show, createSignal, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import {
  ROOT,
  api,
  formatAgo,
  formatTime,
  plural,
  showSurface,
  switchConversation,
  useDoc,
  useDocOf,
  useNow,
  writingAs,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { StandingAction, StandingDoc } from '../subagents/refs.ts'
import { CriterionRow, EndGoalButton } from './cards.solid.tsx'
import { GoalDoc } from './refs.ts'
import type { Goal, Task } from './refs.ts'

export function useUltimate() {
  const standing = useDocOf(() => ROOT, StandingDoc)
  return () => standing()?.ultimate
}

export function useUltimateGoal() {
  const doc = useDocOf(useUltimate(), GoalDoc)
  return () => doc()?.goals.find((goal) => !goal.ended)
}

export async function openUltimate(source: string) {
  try {
    const id = await writingAs(source, () => api.action(StandingAction, { name: 'ultimate' }))
    writingAs(source, () => {
      switchConversation(id)
      showSurface('agent')
    })
  } catch (error) {
    console.warn('Could not open @ultimate', error)
  }
}

const label = 'text-[0.6563rem] tracking-wide text-muted-foreground/70 uppercase'
const section = 'space-y-1 border-t border-border/70 px-3 py-2'
const action =
  'h-7 gap-1.5 rounded-sm px-2 text-[length:inherit] font-normal text-muted-foreground hover:bg-accent hover:text-foreground'

export function GoalPill() {
  const doc = useDoc(GoalDoc)
  const goal = () => doc()?.goals.find((item) => !item.ended)
  const met = () => goal()?.criteria.filter((item) => item.status === 'met').length ?? 0
  return (
    <Show when={goal()}>
      {(active) => (
        <Popover>
          <StatusPopoverTrigger
            aria-label={`${active().handsOff ? 'Hands-off goal' : 'Goal'}: ${active().text}`}
            class="h-5 min-w-0 shrink rounded-full bg-muted/60 px-2 font-mono text-[0.6563rem] text-muted-foreground"
            data-goal-pill={active().id}
          >
            <Flag aria-hidden="true" class="size-3 shrink-0 text-brand" />
            <span class="shrink-0 text-foreground/80">
              {active().handsOff ? 'Hands-off' : `Goal ${active().id}`}
            </span>
            <Show when={active().criteria.length}>
              <span class="shrink-0 tabular-nums">
                · {met()}/{active().criteria.length}
              </span>
            </Show>
            <span class="min-w-0 truncate font-sans text-[0.6875rem]">· {active().text}</span>
          </StatusPopoverTrigger>
          <PopoverContent
            align="start"
            class="flex max-h-(--available-height) w-96 flex-col p-0 font-mono text-[0.7188rem]"
            side="top"
          >
            <GoalSummary goal={active()} />
          </PopoverContent>
        </Popover>
      )}
    </Show>
  )
}

function GoalSummary(props: { goal: Goal }) {
  const now = useNow(60_000)
  const met = () => props.goal.criteria.filter((item) => item.status === 'met').length
  const count = () => props.goal.decisions.length
  return (
    <div class="flex min-h-0 flex-col wrap-anywhere" data-goal-popover={props.goal.id}>
      <div class="flex items-center gap-2 px-3 pt-2 text-[0.6875rem] text-muted-foreground">
        <Flag aria-hidden="true" class="size-3 text-brand" />
        <span class="text-foreground">
          {props.goal.handsOff ? 'Hands-off goal' : 'Goal'} {props.goal.id}
        </span>
        <span class="ml-auto">
          since {formatTime(props.goal.startedAt)} ·{' '}
          {formatAgo(props.goal.startedAt, now(), { ago: true })}
        </span>
      </div>
      <div class="min-h-0 overflow-y-auto">
        <GoalText text={props.goal.text} />
        <Show when={props.goal.waiting}>
          {(pause) => <p class={[section, 'text-warning']}>Waiting on you: {pause().reason}</p>}
        </Show>
        <div class={section}>
          <div class={label}>
            Criteria
            <Show when={props.goal.criteria.length}>
              {' '}
              · {met()} of {props.goal.criteria.length} met
            </Show>
          </div>
          <Show
            when={props.goal.criteria.length}
            fallback={<p class="text-muted-foreground">Not written down yet</p>}
          >
            <ol class="space-y-0.5">
              <For each={props.goal.criteria} keyed={false}>
                {(item) => <CriterionRow compact item={item()} />}
              </For>
            </ol>
          </Show>
        </div>
        <Show when={props.goal.tasks.length}>
          <div class={section}>
            <div class={label}>
              Tasks · {props.goal.tasks.filter((task) => task.status === 'done').length} of{' '}
              {props.goal.tasks.length} done
            </div>
            <ol class="space-y-0.5">
              <For each={props.goal.tasks} keyed={false}>
                {(task) => <TaskRow task={task()} />}
              </For>
            </ol>
          </div>
        </Show>
        <Show when={count()}>
          <div class={section}>
            <div class={label}>{plural(count(), 'decision')} taken</div>
            <ul class="space-y-1.5">
              <For each={props.goal.decisions.slice(-2).toReversed()} keyed={false}>
                {(decision) => (
                  <li class="font-sans text-[0.75rem] leading-snug" data-goal-decision>
                    <span class="mr-1.5 font-mono text-[0.6563rem] text-muted-foreground">
                      {formatTime(decision().at)}
                    </span>
                    <span class="text-foreground">{decision().picked}</span>
                    <span class="text-muted-foreground"> · {decision().reason}</span>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
      <Show when={props.goal.handsOff}>
        <div class="flex flex-wrap items-center justify-between border-t border-border/70 p-1">
          <Button
            aria-label="Go to @ultimate's conversation"
            class={action}
            onClick={(_, details) => openUltimate(details.source)}
            size={null}
            variant={null}
          >
            @ultimate →
          </Button>
          <EndGoalButton class={action} label="End the hands-off goal" />
        </div>
      </Show>
    </div>
  )
}

const taskDots: Record<Task['status'], string> = {
  todo: 'bg-muted-foreground/60',
  in_progress: 'animate-pulse-dot bg-brand',
  done: 'bg-success',
  blocked: 'bg-error',
  canceled: 'bg-muted-foreground/30',
}

function TaskRow(props: { task: Task }) {
  return (
    <li
      class="flex items-start gap-1.5 font-sans text-[0.75rem] leading-snug"
      data-goal-task={props.task.status}
    >
      <span class={['mt-1.5 size-1.5 shrink-0 rounded-full', taskDots[props.task.status]]} />
      <span
        class={[
          'min-w-0 flex-1',
          { 'text-muted-foreground line-through': props.task.status === 'canceled' },
        ]}
      >
        <span class="sr-only">{props.task.status.replace('_', ' ')}: </span>
        {props.task.title}
      </span>
      <Show when={props.task.child}>
        {(child) => (
          <Button
            aria-label={`Open conversation #${child()} working on ${props.task.title}`}
            class="max-w-[45%] min-w-0 shrink-0 font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground"
            onClick={() => switchConversation(child())}
            size={null}
            variant={null}
          >
            <ConversationRef id={child()} />
          </Button>
        )}
      </Show>
    </li>
  )
}

function GoalText(props: { text: string }) {
  const [expanded, setExpanded] = createSignal(false)
  const [clamped, setClamped] = createSignal(false)
  let paragraph!: HTMLParagraphElement
  onSettled(() => {
    const observer = new ResizeObserver(() =>
      setClamped(paragraph.scrollHeight > paragraph.clientHeight),
    )
    observer.observe(paragraph)
    return () => observer.disconnect()
  })
  return (
    <div class="px-3 pt-1.5 pb-2">
      <p
        class={[
          'font-sans text-[0.7813rem] leading-snug whitespace-pre-wrap text-foreground',
          { 'line-clamp-3': !expanded() },
        ]}
        ref={paragraph}
      >
        {props.text}
      </p>
      <Show when={clamped() || expanded()}>
        <Button
          aria-expanded={expanded() ? 'true' : 'false'}
          aria-label={expanded() ? 'Show less of the goal' : 'Show the whole goal'}
          class="mt-0.5 h-auto text-[length:inherit] font-normal text-muted-foreground hover:text-foreground"
          onClick={() => setExpanded(!expanded())}
          size={null}
          variant={null}
        >
          {expanded() ? 'less' : 'more'}
        </Button>
      </Show>
    </div>
  )
}
