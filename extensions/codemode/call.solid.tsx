import { sliceWhole } from '../../lib/format.shared.ts'
import { ChevronRight } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolImages,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { HighlightedCode } from '@/components/markdown/markdown.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  useConversation,
  useToolDuration,
  cn,
  plural,
  useDoc,
  type SolidToolProps,
  type ToolCallView,
} from '@/sdk/solid'
import { PendingSummariesDoc, SummariesDoc } from './refs.ts'
import type { CallSummary } from './refs.ts'

interface NestedCall {
  name: string
  args: unknown
  status: string
  durationMs?: number
}
interface Details {
  calls?: NestedCall[]
}

function useLiveCalls(call: () => ToolCallView) {
  const conversation = useConversation()
  return createMemo((): NestedCall[] =>
    (conversation().live.nestedTools ?? [])
      .filter((slot) => slot.parentCallId === call().id)
      .map((slot) => ({
        name: slot.name.replace(/^pi\.codemode\./, ''),
        args: slot.arguments,
        status:
          slot.status !== 'done' ? 'running' : slot.summary?.isError === true ? 'error' : 'ok',
        ...(slot.summary?.durationMs === undefined ? {} : { durationMs: slot.summary.durationMs }),
      })),
  )
}

const argsPreview = (args: unknown) =>
  sliceWhole(
    (typeof args === 'string' ? args : (JSON.stringify(args) ?? '')).replace(/\s+/g, ' '),
    160,
  )

const statuses = {
  ok: { icon: '✓', tone: 'text-success' },
  running: { icon: '●', tone: 'animate-pulse-dot text-brand' },
  cancelled: { icon: '⊘', tone: 'text-warning' },
  error: { icon: '✗', tone: 'text-error' },
}

function NestedCallRow(props: { call: NestedCall }) {
  const args = createMemo(() => argsPreview(props.call.args))
  const status = () => {
    const state = props.call.status
    return statuses[
      state === 'ok' || state === 'running' || state === 'cancelled' ? state : 'error'
    ]
  }
  return (
    <div class="flex min-w-0 items-center gap-2 leading-[1.7]">
      <span class={cn('w-3 shrink-0 text-center', status().tone)}>{status().icon}</span>
      <span class="shrink-0 text-foreground/90">{props.call.name}</span>
      <span class="min-w-0 flex-1 truncate text-muted-foreground" title={args()}>
        {args()}
      </span>
      <Show when={props.call.durationMs !== undefined}>
        <span class="shrink-0 text-[0.6875rem] text-muted-foreground/70 tabular-nums">
          {props.call.durationMs}ms
        </span>
      </Show>
    </div>
  )
}

function CallLog(props: { calls: readonly NestedCall[]; running: boolean }) {
  return (
    <Show when={props.calls.length > 0 || props.running}>
      <ToolSection label={`Calls · ${props.calls.length}`}>
        <div class="flex flex-col">
          <For each={props.calls} keyed={false}>
            {(call) => <NestedCallRow call={call()} />}
          </For>
          <Show when={props.running}>
            <div class="flex items-center gap-2 leading-[1.7] text-muted-foreground/70">
              <span class="w-3 shrink-0 animate-pulse-dot text-center text-brand">●</span>
              running…
            </div>
          </Show>
        </div>
      </ToolSection>
    </Show>
  )
}

function outputOf(call: ToolCallView) {
  if (call.status !== 'done' && call.status !== 'error') return ''
  const texts = (call.result?.content ?? []).flatMap((block) =>
    block.type === 'text' ? [block.text] : [],
  )
  const pisHeader = /^Script (completed|failed)\nWall time /.test(texts[0] ?? '')
  return (pisHeader ? texts.slice(1) : texts).join('\n').trim()
}

const codeOf = (call: ToolCallView) => (typeof call.args.code === 'string' ? call.args.code : '')
const firstLine = (code: string) =>
  code
    .split('\n')
    .find((line) => line.trim() && !line.startsWith('// @options'))
    ?.trim() ?? ''

function SummaryText(props: { summary: CallSummary }) {
  return (
    <span class="text-foreground/90" title={props.summary.line}>
      <Show when={props.summary.effect}>
        <span aria-label="changed something" class="pr-1.5 text-brand">
          ◆
        </span>
      </Show>
      {props.summary.line}
    </span>
  )
}

export function CodemodeLine(props: { call: ToolCallView }) {
  const summaries = useDoc(SummariesDoc)
  const pending = useDoc(PendingSummariesDoc)
  return (
    <Show
      when={summaries()?.calls[props.call.id]}
      fallback={
        <>
          <span class="text-foreground/80">codemode</span>{' '}
          <Show
            when={pending()?.calls.includes(props.call.id)}
            fallback={firstLine(codeOf(props.call))}
          >
            <Shimmer class="max-w-full truncate align-bottom">
              {firstLine(codeOf(props.call))}
            </Shimmer>
          </Show>
        </>
      }
    >
      {(summary) => <SummaryText summary={summary()} />}
    </Show>
  )
}

function Script(props: { code: string; id: string }) {
  const lines = createMemo(() => props.code.split('\n').length)
  return (
    <Collapsible class="group/script border-b border-border/80" defaultOpen={lines() <= 12}>
      <CollapsibleTrigger
        aria-label={`Script #${props.id}`}
        class="flex w-full items-center gap-1.5 px-2.5 py-1.5 section-label hover:text-foreground"
      >
        <ChevronRight
          aria-hidden="true"
          class="size-3 transition-transform group-data-open/script:rotate-90"
        />
        Script
        <span class="text-muted-foreground/60">{plural(lines(), 'line')}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div
          class="group relative max-h-80 w-full overflow-auto rounded-none border-none bg-terminal"
          data-language="js"
        >
          <pre class="shiki m-0 overflow-auto px-3 py-2 font-mono text-[0.75rem] leading-[1.6]">
            <HighlightedCode code={props.code} language="js" lineNumbers />
          </pre>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function CodemodeCall(props: SolidToolProps) {
  const duration = useToolDuration(() => props.call)
  const summaries = useDoc(SummariesDoc)
  const summary = () => summaries()?.calls[props.call.id]
  const pending = useDoc(PendingSummariesDoc)
  const summarizing = () => pending()?.calls.includes(props.call.id) === true
  const code = () => codeOf(props.call)
  const details = () => props.call.details as Details | undefined
  const live = useLiveCalls(() => props.call)
  const calls = createMemo(() => details()?.calls ?? live())
  const failures = createMemo(
    () => calls().filter((call) => call.status !== 'ok' && call.status !== 'running').length,
  )
  const output = createMemo(() => outputOf(props.call))
  return (
    <Tool>
      <ToolHeader
        aria-label={`Codemode #${props.call.id}: ${summary()?.line ?? firstLine(code())}`}
        meta={
          <>
            <Show when={calls().length > 0}>
              <span>
                {plural(calls().length, 'call')}
                <Show when={failures() > 0}>
                  <span class="text-error"> · {failures()} failed</span>
                </Show>
              </span>
            </Show>
            <Show when={duration()}>
              <span>{duration()}</span>
            </Show>
          </>
        }
        name={summary() ? '' : 'codemode'}
        tool="codemode"
        state={props.call.status}
        title={
          <Show
            when={summary()}
            fallback={
              <Show when={summarizing()} fallback={firstLine(code())}>
                <Shimmer class="max-w-full truncate align-bottom">{firstLine(code())}</Shimmer>
              </Show>
            }
          >
            {(current) => (
              <>
                <SummaryText summary={current()} />
                <span class="pl-2 text-[0.6875rem] text-muted-foreground/60">codemode</span>
              </>
            )}
          </Show>
        }
      />
      <ToolContent>
        <Show when={code()}>{(script) => <Script code={script()} id={props.call.id} />}</Show>
        <CallLog calls={calls()} running={props.call.status === 'running'} />
        <Show when={output()}>
          <ToolSection label="Output">
            <pre class="max-h-64 overflow-auto rounded-sm bg-terminal px-2.5 py-2 leading-[1.55] whitespace-pre-wrap text-foreground/90">
              {output()}
            </pre>
          </ToolSection>
        </Show>
        <ToolImages images={props.call.images} />
        <Show when={props.call.status === 'interrupted'}>
          <ToolSection class="text-warning">
            Interrupted: nested calls may have run; their side effects are not rolled back.
          </ToolSection>
        </Show>
      </ToolContent>
    </Tool>
  )
}
