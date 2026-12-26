import type { ConversationId } from '@earendil-works/pi-durable'
import {
  ArrowUpRight,
  ChevronRight,
  CircleStop,
  GitBranch,
  GitMerge,
  Hourglass,
  List,
  Play,
  SquareArrowOutUpRight,
  Trash2,
} from '@lucide/solid'
import type { LucideIcon } from '@lucide/solid'
import { dynamic } from '@solidjs/web'
import { createMemo, createUniqueId, For, Match, Show, Switch } from 'solid-js'
import { Message } from '@/components/ai/message.solid.tsx'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import {
  Tool,
  ToolContent,
  ToolDiagnostics,
  ToolOutput,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { CollapsibleTrigger } from '@/components/ui/collapsible.solid.tsx'
import {
  ROOT,
  cn,
  events,
  formatDuration,
  LiveWork,
  ScopedConversation,
  plural,
  switchConversation,
  useConversationId,
  useConversationSummary,
  useDocOf,
  useToolDuration,
  type SolidToolProps,
} from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { AgentMark } from '../conversations/ui.solid.tsx'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import type { LandResult } from '../workspaces/types.ts'
import { RunsDoc } from './refs.ts'
import type { SubagentCallDetails, SubagentWaitDetails } from './types.ts'
import { openAgentSource, RunName } from './run-name.solid.tsx'
import { withoutReturnedModel } from './source.web.ts'
import { formatCost, outcomeLine, useStartedChild, type Report } from './started.web.ts'

const text = (value: unknown) => (typeof value === 'string' ? value : '')

type Phase =
  | 'sending'
  | 'working'
  | 'sent'
  | 'answered'
  | 'unanswered'
  | 'yielded'
  | 'done'
  | 'landed'
  | 'discarded'
  | 'listed'
  | 'stopped'
  | 'failed'
  | 'succeeded'
  | 'interrupted'

const phases: Record<Phase, { label: string; tone: string; dot: string }> = {
  sending: { label: 'sending', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/60' },
  working: { label: 'working', tone: 'text-brand', dot: 'animate-pulse-dot bg-brand' },
  sent: { label: 'sent', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  answered: { label: 'answered', tone: 'text-success', dot: 'bg-success' },
  unanswered: { label: 'no answer', tone: 'text-warning', dot: 'bg-warning' },
  yielded: { label: 'yielded', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  done: { label: 'done', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  landed: { label: 'landed', tone: 'text-success', dot: 'bg-success' },
  discarded: { label: 'discarded', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  listed: { label: 'listed', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  stopped: { label: 'stopped', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  failed: { label: 'failed', tone: 'text-error', dot: 'bg-error' },
  succeeded: { label: 'done', tone: 'text-success', dot: 'bg-success' },
  interrupted: { label: 'interrupted', tone: 'text-warning', dot: 'bg-warning' },
}

const verbs: Record<string, LucideIcon> = {
  start: Play,
  message: ArrowUpRight,
  wait: Hourglass,
  stop: CircleStop,
  land: GitMerge,
  discard: Trash2,
  list: List,
}

const answeredHeading = /^\[subagent (\d+) \((.+)\) answered\] Returned model: \S+\/\S+$/gm

const acknowledgement =
  /^(Started subagent|Sent message to subagent) \d+\. Its report wakes you when it answers\.(\n|$)/

const resultLabels: Partial<Record<Phase, (agent: string) => string>> = {
  answered: (agent) => `${agent} answered`,
  unanswered: (agent) => `${agent} ended without an answer`,
}

const resultLabel = (view: View) => resultLabels[view.phase()]?.(view.agent()) ?? 'Result'

function parseOutput(output: string): unknown {
  try {
    return JSON.parse(output) as unknown
  } catch {
    return undefined
  }
}

function useSubagentCall(props: SolidToolProps) {
  const call = () => props.call
  const action = () => text(call().args.action) || 'start'
  const details = () =>
    call().details as Partial<SubagentCallDetails & SubagentWaitDetails> | undefined
  const waited = (): unknown[] => {
    const ids = details()?.conversationIds ?? call().args.ids
    return action() === 'wait' && Array.isArray(ids) ? ids : []
  }
  const childId = () => {
    if (waited().length) return undefined
    const id = call().args.id
    return (
      details()?.conversationId ?? (typeof id === 'number' ? parseConversationId(id) : undefined)
    )
  }
  const summary = useConversationSummary(childId)
  const runs = useDocOf(() => ROOT, RunsDoc)
  const run = () => runs()?.[String(childId())]
  const agent = () =>
    action() === 'list'
      ? 'your subagents'
      : waited().length
        ? plural(waited().length, 'subagent')
        : summary()?.label || text(call().args.label) || text(call().args.agent) || 'agent'
  const instruction = () => text(action() === 'start' ? call().args.task : call().args.text)
  const target = () => (waited().length ? `#${waited().join(', #')}` : `#${childId() ?? '?'}`)
  const waitFor = () => (waited().length ? `wait for ${target()}` : 'wait for its answer')
  const yielded = () => details()?.yielded === true
  const landing = () => action() === 'land' || action() === 'discard'
  const output = () => (call().status === 'done' ? call().output : '')
  const receipt = () => yielded() || (details()?.background === true && action() !== 'wait')
  const result = () => {
    if (!['start', 'message', 'wait'].includes(action())) return ''
    if (yielded()) return output()
    if (waited().length) return output().replace(answeredHeading, '**$2 #$1**\n')
    if (receipt()) return output().replace(acknowledgement, '')
    return withoutReturnedModel(output())
  }
  const land = createMemo(() =>
    landing() ? (parseOutput(output()) as LandResult | undefined) : undefined,
  )
  const phase = (): Phase => {
    const status = call().status
    if (status === 'error') return 'failed'
    if (status === 'interrupted') return 'interrupted'
    if (status !== 'done') return summary()?.busy || waited().length ? 'working' : 'sending'
    if (landing()) return land()?.landed ? 'landed' : 'discarded'
    if (action() === 'list') return 'listed'
    if (action() === 'stop') return 'stopped'
    if (yielded()) return 'yielded'
    if (receipt()) return 'sent'
    return details()?.outcome ?? 'done'
  }
  const runsOn = () => {
    const current = run()
    if (action() !== 'start' || !current?.model) return undefined
    const model = current.provider ? `${current.provider}/${current.model}` : current.model
    return [model, current.thinking === 'off' ? undefined : current.thinking]
      .filter(Boolean)
      .join(' · ')
  }
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  return {
    call,
    action,
    details,
    waited,
    childId,
    agent,
    instruction,
    target,
    waitFor,
    receipt,
    result,
    phase,
    landing,
    land,
    runsOn,
    definition: () => run()?.agent,
    workspace: () => workspaces()?.items[String(childId())],
    label: () => call().id.slice(-8),
  }
}

type View = ReturnType<typeof useSubagentCall>

function PhasePill(props: { phase: Phase; id: string }) {
  const look = () => phases[props.phase]
  return (
    <span
      id={props.id}
      class={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-current/25 px-1.5 text-[0.6563rem] leading-4',
        look().tone,
      )}
    >
      <span class={cn('size-1.5 shrink-0 rounded-full', look().dot)} />
      {look().label}
    </span>
  )
}

function AgentName(props: { view: View }) {
  return (
    <Show
      when={props.view.definition()}
      fallback={
        <span class="max-w-[16ch] shrink-0 truncate font-sans text-[0.8125rem] font-medium text-foreground">
          {props.view.agent()}
        </span>
      }
    >
      {(name) => (
        <Button
          aria-label={`Open the ${name()} definition (#${props.view.childId() ?? '?'}, call ${props.view.label()})`}
          class="pointer-events-auto block h-auto max-w-[16ch] shrink-0 truncate p-0 font-sans text-[0.8125rem] font-medium text-foreground underline decoration-muted-foreground/40 decoration-dotted underline-offset-[3px] hover:text-brand hover:decoration-brand focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
          onClick={() => events.emit('subagents:open-definition', { name: name() })}
          size={null}
          title={`Open the ${name()} definition`}
          variant={null}
        >
          {props.view.agent()}
        </Button>
      )}
    </Show>
  )
}

function Subtitle(props: { view: View }) {
  return (
    <Switch
      fallback={
        props.view.instruction() || (props.view.action() === 'wait' ? props.view.waitFor() : '…')
      }
    >
      <Match when={props.view.call().status === 'error'}>
        <span class="text-error">
          {props.view.call().diagnostics.find((item) => item.severity === 'error')?.message ??
            props.view.call().output.trim().split('\n')[0]}
        </span>
      </Match>
      <Match when={props.view.landing()}>
        <LandSummary action={props.view.action()} result={props.view.land()} />
      </Match>
      <Match when={props.view.action() === 'list'}>list children</Match>
      <Match when={props.view.action() === 'stop'}>stop its work</Match>
    </Switch>
  )
}

function LandSummary(props: { result?: LandResult; action: string }) {
  const commits = () => props.result?.commits?.length ?? 0
  const files = () => props.result?.files ?? []
  const added = () => files().reduce((sum, file) => sum + file.added, 0)
  const removed = () => files().reduce((sum, file) => sum + file.removed, 0)
  return (
    <Show
      when={props.result?.landed}
      fallback={
        props.result?.text ?? (props.action === 'discard' ? 'remove its worktree' : 'land it')
      }
    >
      {(sha) => (
        <span class="font-mono text-[0.7188rem]">
          {commits()
            ? `${sha().slice(0, 7)} · ${plural(commits(), 'commit')}`
            : 'nothing new to land'}
          <Show when={files().length}>
            {' · '}
            <span class="text-diff-add">+{added()}</span>
            <Show when={removed()}>
              {' '}
              <span class="text-diff-del">−{removed()}</span>
            </Show>
          </Show>
        </span>
      )}
    </Show>
  )
}

function OpenChild(props: { view: View }) {
  const parentId = useConversationId()
  return (
    <Show when={props.view.childId()}>
      {(child) => (
        <Button
          aria-label={`Show conversation #${child()} (call ${props.view.label()})`}
          class="relative mt-1.5 size-6 shrink-0 text-muted-foreground hover:text-foreground"
          onClick={(event) => {
            const conversation = parentId()
            if (conversation === undefined) return
            const entry = Number(
              event.currentTarget.closest('[data-entry-id]')?.getAttribute('data-entry-id'),
            )
            openAgentSource(
              switchConversation,
              { conversation: child(), entry: props.view.details()?.answerId },
              { conversation, ...(entry ? { entry } : {}) },
            )
          }}
          size={null}
          title={`Show conversation #${child()}`}
          variant="ghost"
        >
          <SquareArrowOutUpRight class="size-3" />
        </Button>
      )}
    </Show>
  )
}

export function SubagentCall(props: SolidToolProps) {
  return (
    <Show
      when={(text(props.call.args.action) || 'start') === 'start'}
      fallback={<ActionCall {...props} />}
    >
      <StartCall {...props} />
    </Show>
  )
}

function StartCall(props: SolidToolProps) {
  const view = useSubagentCall(props)
  const background = () => view.details()?.background === true || view.details()?.yielded === true
  const child = useStartedChild({
    call: view.call,
    child: view.childId,
    awaitsReport: background,
  })
  const report = (): Report | undefined => {
    const call = view.call()
    if (call.status === 'error') return { text: call.output.trim(), failed: true, stopped: false }
    if (call.status !== 'done') return undefined
    if (background()) return child.report()
    return {
      text: withoutReturnedModel(call.output),
      failed: view.details()?.outcome === 'unanswered',
      stopped: false,
    }
  }
  const phase = (): Phase => {
    const status = view.call().status
    if (status === 'error') return 'failed'
    if (status === 'interrupted') return 'interrupted'
    if (child.live()) return view.childId() === undefined ? 'sending' : 'working'
    const done = report()
    if (!done) return 'sent'
    return done.stopped ? 'stopped' : done.failed ? 'failed' : 'succeeded'
  }
  const outcome = createMemo(() => outcomeLine(report()?.text ?? ''))
  const cost = () => {
    const dollars = child.cost()
    return dollars === undefined ? undefined : formatCost(dollars)
  }
  const status = createUniqueId()
  return (
    <Tool data-subagent-start={view.childId()}>
      <div class="relative flex items-start pr-1">
        <CollapsibleTrigger
          aria-describedby={status}
          aria-label={`Subagent start ${view.agent()} #${view.childId() ?? '?'} (call ${view.label()})`}
          class="absolute inset-0 transition-colors hover:bg-accent/40"
        />
        <div class="pointer-events-none relative flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-2">
          <span class={cn('mt-px inline-flex', child.live() && 'living-breathe')}>
            <AgentMark name={view.agent()} size="md" />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex min-w-0 items-center gap-2">
              <span class="flex min-h-[1.125rem] min-w-0 flex-1 items-center gap-x-2 overflow-hidden">
                <AgentName view={view} />
                <Show when={view.childId()}>
                  {(id) => (
                    <span class="shrink-0 text-[0.6875rem] text-muted-foreground/60">#{id()}</span>
                  )}
                </Show>
                <Show when={view.workspace()}>
                  {(item) => (
                    <span
                      aria-label={`Worktree ${item().branch}`}
                      class="flex shrink-0 items-center text-muted-foreground/70"
                    >
                      <GitBranch class="size-3" />
                    </span>
                  )}
                </Show>
                <Show when={view.runsOn()}>
                  {(model) => (
                    <span class="min-w-0 flex-1 truncate text-left text-[0.6875rem] text-muted-foreground/70 [direction:rtl] max-sm:hidden">
                      <bdi>{model()}</bdi>
                    </span>
                  )}
                </Show>
              </span>
              <PhasePill id={status} phase={phase()} />
              <span class="shrink-0 text-[0.6875rem] text-muted-foreground/70 tabular-nums">
                {[child.ms() === undefined ? undefined : formatDuration(child.ms()!), cost()]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <ChevronRight
                aria-hidden="true"
                class="size-3 shrink-0 text-muted-foreground/70 transition-transform group-data-open/tool:rotate-90"
              />
            </span>
            <Show
              when={!child.live() && outcome()}
              fallback={
                <span class="min-w-0 truncate font-sans text-[0.7813rem] text-muted-foreground group-data-open/tool:hidden">
                  {view.instruction() || '…'}
                </span>
              }
            >
              {(line) => (
                <span
                  class={cn(
                    'line-clamp-2 min-w-0 font-sans text-[0.7813rem] break-words group-data-open/tool:hidden',
                    phase() === 'failed' ? 'text-error' : 'text-foreground/80',
                  )}
                  data-subagent-outcome
                >
                  {line()}
                </span>
              )}
            </Show>
          </span>
        </div>
        <span class="pointer-events-auto">
          <OpenChild view={view} />
        </span>
      </div>
      <Show when={child.live() && view.childId()}>
        {(id) => (
          <ScopedConversation id={id()}>
            <LiveWork class="border-t border-border/60 px-3 pt-2 pb-2.5 font-sans" />
          </ScopedConversation>
        )}
      </Show>
      <ToolContent>
        <ToolSection class="space-y-0.5 text-[0.6875rem] text-muted-foreground empty:hidden">
          <Show when={view.runsOn()}>
            {(model) => <p class="break-all sm:hidden">runs on {model()}</p>}
          </Show>
          <Show when={view.workspace()}>
            {(item) => (
              <p class="break-all">
                worktree {item().branch} · {item().path}
              </p>
            )}
          </Show>
        </ToolSection>
        <Show when={view.instruction().trim()}>
          <ToolSection label="Task">
            <p class="font-sans text-[0.7813rem] whitespace-pre-wrap break-words text-foreground/90">
              {view.instruction()}
            </p>
          </ToolSection>
        </Show>
        <Show when={view.receipt() && view.result()}>
          {(receipt) => <ToolOutput output={receipt()} />}
        </Show>
        <Show when={report()?.text.trim()}>
          {(body) => (
            <ToolSection label={phase() === 'failed' ? 'Failure' : 'Report'}>
              <Message
                class={cn('font-sans text-[0.8125rem]', phase() === 'failed' && 'text-error')}
                from="assistant"
              >
                <Markdown text={body()} />
              </Message>
            </ToolSection>
          )}
        </Show>
        <ToolDiagnostics diagnostics={view.call().diagnostics} />
      </ToolContent>
    </Tool>
  )
}

function ActionCall(props: SolidToolProps) {
  const view = useSubagentCall(props)
  const duration = useToolDuration(view.call)
  const Verb = dynamic(() => verbs[view.action()] ?? ArrowUpRight)
  const live = () => view.phase() === 'working' || view.phase() === 'sending'
  const status = createUniqueId()
  return (
    <Tool>
      <div class="relative flex items-start pr-1">
        <CollapsibleTrigger
          aria-describedby={status}
          aria-label={`Subagent ${view.action()} ${view.agent()} ${view.target()} (call ${view.label()})`}
          class="absolute inset-0 transition-colors hover:bg-accent/40"
        />
        <div class="pointer-events-none relative flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-2">
          <span class={cn('mt-px inline-flex', live() && 'living-breathe')}>
            <AgentMark
              name={view.action() === 'list' || view.waited().length ? 'agent' : view.agent()}
              size="md"
            />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex min-w-0 items-center gap-2">
              <span class="flex min-h-[1.125rem] min-w-0 flex-1 flex-wrap items-center gap-x-2 overflow-hidden">
                <AgentName view={view} />
                <Show when={view.childId()}>
                  {(id) => (
                    <span class="shrink-0 text-[0.6875rem] text-muted-foreground/60">#{id()}</span>
                  )}
                </Show>
                <Show when={view.workspace()}>
                  {(item) => (
                    <span
                      aria-label={`Worktree ${item().branch}`}
                      class="flex shrink-0 items-center text-muted-foreground/70"
                    >
                      <GitBranch class="size-3" />
                    </span>
                  )}
                </Show>
                <Show when={view.runsOn()}>
                  {(model) => (
                    <span class="max-w-full min-w-[14ch] flex-1 basis-0 truncate text-left text-[0.6875rem] text-muted-foreground/80 [direction:rtl]">
                      <bdi>{model()}</bdi>
                    </span>
                  )}
                </Show>
              </span>
              <PhasePill id={status} phase={view.phase()} />
              <span class="hidden shrink-0 text-[0.6875rem] text-muted-foreground/70 tabular-nums sm:inline">
                {duration()}
              </span>
              <ChevronRight
                aria-hidden="true"
                class="size-3 shrink-0 text-muted-foreground/70 transition-transform group-data-open/tool:rotate-90"
              />
            </span>
            <span class="flex min-w-0 items-start gap-1.5 text-muted-foreground">
              <Verb class="mt-[3px] size-3 shrink-0 text-muted-foreground/70" />
              <span class="min-w-0 truncate font-sans text-[0.7813rem] group-data-open/tool:whitespace-pre-wrap group-data-open/tool:text-foreground/90">
                <Subtitle view={view} />
              </span>
            </span>
          </span>
        </div>
        <span class="pointer-events-auto">
          <OpenChild view={view} />
        </span>
      </div>
      <ToolContent>
        <Show when={view.runsOn() || view.workspace()}>
          <ToolSection class="space-y-0.5 text-[0.6875rem] text-muted-foreground">
            <Show when={view.runsOn()}>
              {(model) => <p class="break-all">runs on {model()}</p>}
            </Show>
            <Show when={view.workspace()}>
              {(item) => (
                <p class="break-all">
                  worktree {item().branch} · {item().path}
                </p>
              )}
            </Show>
          </ToolSection>
        </Show>
        <Switch>
          <Match when={view.call().status === 'error'}>
            <Show when={view.instruction().trim()}>
              <ToolSection label={view.action() === 'start' ? 'Task' : 'Message'}>
                <p class="font-sans text-[0.7813rem] whitespace-pre-wrap break-words text-foreground/90">
                  {view.instruction()}
                </p>
              </ToolSection>
            </Show>
            <ToolOutput isError output={view.call().output} />
          </Match>
          <Match when={view.phase() === 'sending'}>
            <ToolSection>
              <Shimmer class="text-[0.75rem]">{`starting ${view.agent()}…`}</Shimmer>
            </ToolSection>
          </Match>
          <Match when={view.call().status !== 'done'}>{null}</Match>
          <Match when={view.action() === 'list'}>
            <ChildList output={view.call().output} />
          </Match>
          <Match when={view.landing()}>
            <Landed output={view.call().output} />
          </Match>
          <Match when={view.action() === 'stop'}>
            <ToolOutput output={view.call().output} />
          </Match>
          <Match when={view.receipt() && view.result()}>
            {(value) => <ToolOutput output={value()} />}
          </Match>
          <Match when={view.result()}>
            {(value) => (
              <ToolSection label={resultLabel(view)}>
                <Message class="font-sans text-[0.8125rem]" from="assistant">
                  <Markdown text={value()} />
                </Message>
              </ToolSection>
            )}
          </Match>
        </Switch>
        <ToolDiagnostics diagnostics={view.call().diagnostics} />
      </ToolContent>
    </Tool>
  )
}

type ChangedFile = { path: string; added?: number; removed?: number }

function Landed(props: { output: string }) {
  const result = createMemo(() => parseOutput(props.output) as LandResult | undefined)
  const commits = () => result()?.commits ?? []
  const files = (): ChangedFile[] =>
    result()?.files ?? result()?.paths?.map((path) => ({ path })) ?? []
  const added = () => files().reduce((sum, file) => sum + (file.added ?? 0), 0)
  const removed = () => files().reduce((sum, file) => sum + (file.removed ?? 0), 0)
  return (
    <Switch fallback={<ToolOutput output={props.output} />}>
      <Match when={result() && !result()?.landed}>
        <ToolSection>
          <p class="flex items-center gap-1.5 text-muted-foreground">
            <Trash2 class="size-3 shrink-0" />
            {result()?.text}
          </p>
        </ToolSection>
      </Match>
      <Match when={result()?.landed}>
        {(sha) => (
          <>
            <ToolSection class="border-l-2 border-l-success/70">
              <p class="flex items-center gap-1.5 text-success">
                <GitMerge class="size-3 shrink-0" />
                {commits().length
                  ? `Landed ${sha().slice(0, 7)} · ${plural(commits().length, 'commit')}`
                  : 'Nothing new to land'}
              </p>
              <Show when={result()?.needsRestart}>
                <p class="text-warning">Needs restart to apply core or package changes.</p>
              </Show>
            </ToolSection>
            <Show when={commits().length}>
              <ToolSection label="Commits">
                <ul class="space-y-0.5">
                  <For each={commits()}>
                    {(commit) => (
                      <li class="truncate" title={commit}>
                        <span class="text-muted-foreground">{commit.split(' ')[0]}</span>{' '}
                        {commit.slice(commit.indexOf(' ') + 1)}
                      </li>
                    )}
                  </For>
                </ul>
              </ToolSection>
            </Show>
            <Show when={files().length}>
              <ToolSection>
                <div class="flex items-center gap-2 section-label">
                  {plural(files().length, 'changed file')}
                  <Show when={result()?.files}>
                    <span>
                      <span class="text-diff-add">+{added()}</span>{' '}
                      <span class="text-diff-del">−{removed()}</span>
                    </span>
                  </Show>
                </div>
                <ul class="space-y-0.5">
                  <For each={files()} keyed={(file) => file.path}>
                    {(file) => {
                      const slash = () => file().path.lastIndexOf('/') + 1
                      return (
                        <li class="flex min-w-0 items-center gap-2" title={file().path}>
                          <span class="min-w-0 flex-1 truncate">
                            <span class="text-muted-foreground">
                              {file().path.slice(0, slash())}
                            </span>
                            {file().path.slice(slash())}
                          </span>
                          <Show when={'added' in file()}>
                            <span class="shrink-0 tabular-nums">
                              <span class="text-diff-add">+{file().added}</span>{' '}
                              <span class="text-diff-del">−{file().removed}</span>
                            </span>
                          </Show>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </ToolSection>
            </Show>
          </>
        )}
      </Match>
    </Switch>
  )
}

type Child = { conversationId: ConversationId; agent: string; background: boolean; busy: boolean }

function ChildList(props: { output: string }) {
  const rows = createMemo(() => {
    const output = parseOutput(props.output)
    return Array.isArray(output) ? (output as Child[]) : undefined
  })
  return (
    <Show when={rows()} fallback={<ToolOutput output={props.output} />}>
      {(children) => (
        <ToolSection label={`${children().length} children`}>
          <For each={children()} keyed={(child) => child.conversationId}>
            {(child) => (
              <Button
                aria-label={`Visit listed child #${child().conversationId}`}
                class="flex w-full items-center justify-start gap-2 rounded-sm px-1 py-0.5 text-left text-[0.75rem] font-normal hover:bg-accent/50"
                onClick={() => switchConversation(child().conversationId)}
                size={null}
                variant={null}
              >
                <span
                  class={cn(
                    'size-1.5 shrink-0 rounded-full',
                    child().busy && 'animate-pulse-dot bg-brand',
                  )}
                />
                <span class="text-brand">
                  <RunName id={child().conversationId} label={child().agent} />
                </span>
                <span class="text-muted-foreground/70">#{child().conversationId}</span>
                <Show when={child().background}>
                  <span class="text-muted-foreground/70">background</span>
                </Show>
              </Button>
            )}
          </For>
        </ToolSection>
      )}
    </Show>
  )
}
