import { LoaderCircle } from '@lucide/solid'
import { createEffect, createMemo, createSignal, Match, Show, Switch } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolOutput,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  type ToolCallView,
  api,
  errorMessage,
  useToolDuration,
  cn,
  ROOT,
  useDocOf,
} from '@/sdk/solid'
import { canWithdraw } from './entries.shared.ts'
import { Subject } from './landing.solid.tsx'
import { Elapsed, OutcomeBody, short, Steps } from './log-parts.solid.tsx'
import { WithdrawAction, WorkspacesDoc } from './refs.ts'
import type { LanderOutcome, QueueEntry, SubmitResult, WorkspaceIndex } from './types.ts'

type Submission =
  | (QueueEntry & {
      position: number
      landing: boolean
      withdrawable: boolean
      outcome?: undefined
    })
  | (Omit<WorkspaceIndex['results'][string], 'outcome'> & {
      outcome: LanderOutcome
      landing?: undefined
      position?: undefined
      step?: undefined
      withdrawable?: undefined
    })

function useSubmission(id: () => string | undefined) {
  const workspace = useDocOf(() => ROOT, WorkspacesDoc)
  return createMemo((): Submission | undefined => {
    const submission = id()
    const index = workspace()
    if (!submission || !index) return undefined
    const queued = index.queue.find((item) => item.id === submission)
    if (queued)
      return {
        ...queued,
        steps: queued.steps ?? [],
        landing: queued.state === 'landing',
        withdrawable: canWithdraw(queued),
        position: index.queue.filter((item) => item.source === queued.source).indexOf(queued) + 1,
      }
    const outcome = index.results[submission]
    return outcome && { ...outcome, outcome }
  })
}

function submissionResult(output: string): SubmitResult | undefined {
  try {
    return JSON.parse(output) as SubmitResult
  } catch {
    return undefined
  }
}

function StatusChip(props: { state: Submission }) {
  const chip = 'flex min-w-0 items-center gap-1 truncate'
  const outcome = () => props.state.outcome
  return (
    <Switch fallback={<span class={chip}>queued #{props.state.position}</span>}>
      <Match when={outcome()?.outcome === 'withdrawn'}>
        <span class={cn(chip, 'text-muted-foreground')}>Withdrawn</span>
      </Match>
      <Match when={outcome()}>
        {(result) => {
          const failed = () => result().outcome === 'failed'
          const color = () =>
            failed() ? 'text-error' : result().reason ? 'text-warning' : 'text-success'
          const landed = () =>
            result().commits?.length ? `Landed ${short(result().sha!)}` : 'Nothing new'
          return (
            <span class={cn(chip, color())}>
              {failed()
                ? 'Not landed'
                : `${landed()}${result().reason ? ' · push failed' : result().pushed ? ' · pushed' : ''}`}
            </span>
          )
        }}
      </Match>
      <Match when={props.state.landing}>
        <span class={cn(chip, 'text-brand')}>
          <LoaderCircle class="size-3 shrink-0 animate-spin" />
          <span class="truncate">{props.state.step ?? 'landing'}</span>
          <Show when={props.state.steps.at(-1)}>
            {(step) => (
              <span class="shrink-0 text-brand/70 tabular-nums">
                <Elapsed since={step().at} />
              </span>
            )}
          </Show>
        </span>
      </Match>
    </Switch>
  )
}

export function WorkspaceCall(props: { call: ToolCallView }) {
  const duration = useToolDuration(() => props.call)
  const context = () => `workspace call ${props.call.id}`
  const action = () => (typeof props.call.args.action === 'string' ? props.call.args.action : '')
  const submitted = createMemo(() =>
    action() === 'submit' && props.call.status === 'done'
      ? submissionResult(props.call.output)
      : undefined,
  )
  const state = useSubmission(() => submitted()?.id)
  const [overrideOpen, setOverrideOpen] = createSignal<boolean>()
  const [withdrawing, setWithdrawing] = createSignal(false)
  const [withdrawError, setWithdrawError] = createSignal<string>()
  const withdrawn = () => state()?.outcome?.outcome === 'withdrawn'
  createEffect(withdrawn, (confirmed) => {
    if (confirmed) setWithdrawError(undefined)
  })
  async function withdraw() {
    const submission = submitted()?.id
    if (!submission || withdrawing()) return
    setWithdrawError(undefined)
    setWithdrawing(true)
    try {
      await api.action(WithdrawAction, { submission })
    } catch (failure) {
      if (!withdrawn()) setWithdrawError(errorMessage(failure))
    } finally {
      setWithdrawing(false)
    }
  }
  return (
    <Tool>
      <ToolHeader
        aria-label={`Toggle ${context()}`}
        meta={
          <Show fallback={duration()} when={state()}>
            {(current) => <StatusChip state={current()} />}
          </Show>
        }
        name="workspace"
        state={props.call.status}
        title={state() ? `${action()} · ${short(state()!.tip)} → ${state()!.target}` : action()}
      />
      <Show when={state()}>
        {(current) => (
          <div class="space-y-1 border-t border-border/80 px-2.5 py-1.5">
            <Show when={current().subject && current().conversationId}>
              {(id) => <Subject context={context()} from={id()} subject={current().subject} />}
            </Show>
            <Steps
              context={context()}
              ended={current().outcome?.outcome}
              lander={submitted()!.lander}
              onOpenChange={setOverrideOpen}
              open={overrideOpen() ?? !current().outcome}
              running={current().landing}
              steps={current().steps}
            />
          </div>
        )}
      </Show>
      <ToolContent>
        <Show when={state()?.withdrawable || withdrawError()}>
          <ToolSection class="space-y-1.5" label="Lander">
            <Show when={state()?.withdrawable}>
              <Button
                aria-label={`${withdrawing() ? 'Withdrawing' : 'Withdraw'} submission ${submitted()!.id}`}
                data-agent-confirm="Withdraws this submission from the lander queue."
                disabled={withdrawing()}
                onClick={withdraw}
                size="xs"
                variant="outline"
              >
                {withdrawing() ? 'Withdrawing…' : 'Withdraw'}
              </Button>
            </Show>
            <Show when={withdrawError()}>
              {(message) => (
                <p role="alert" class="text-xs text-error">
                  {message()}
                </p>
              )}
            </Show>
          </ToolSection>
        </Show>
        <Show when={state()?.outcome}>
          {(outcome) => (
            <ToolSection class="space-y-1.5" label="Lander">
              <OutcomeBody context={context()} outcome={outcome()} />
            </ToolSection>
          )}
        </Show>
        <ToolOutput
          isError={props.call.status === 'error'}
          output={submitted()?.text ?? props.call.output}
        />
      </ToolContent>
    </Tool>
  )
}
