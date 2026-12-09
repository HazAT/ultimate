import { CalendarClock, Timer, Zap } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, Show } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolDiagnostics,
  ToolHeader,
  ToolOutput,
} from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { useToolDuration, openPanel, showSurface, type SolidToolProps } from '@/sdk/solid'
const words = (value: unknown) => (typeof value === 'string' ? value : '')

export function AutomationCall(props: SolidToolProps) {
  const duration = useToolDuration(() => props.call)
  const args = () => props.call.args
  const action = () => words(args().action) || '…'
  const id = createMemo(
    () => words(args().id) || (/^(A\d+|[a-z][a-z0-9-]*) .+ — /.exec(props.call.output)?.[1] ?? ''),
  )
  const name = () => words(args().name)
  const schedule = () => words(args().schedule)
  const kind = () => (args().event || args().condition ? Zap : schedule() ? CalendarClock : Timer)
  return (
    <Tool>
      <div class="flex items-center">
        <ToolHeader
          aria-label={`Toggle automation ${action()} call ${props.call.id}`}
          class="min-w-0 flex-1"
          meta={
            <>
              <Show when={schedule()}>
                <span class="max-w-48 truncate">{schedule()}</span>
              </Show>
              <Show when={duration()}>
                <span>{duration()}</span>
              </Show>
            </>
          }
          name="automation"
          state={props.call.status}
          title={
            <>
              {action() === 'run' ? 'run now' : action()}
              <Show when={id()}>
                <span class="text-foreground/85"> {id()}</span>
              </Show>
              <Show when={name()}>
                <span class="text-foreground/85"> {name()}</span>
              </Show>
            </>
          }
        />
        <Button
          aria-label={`Show Automations from call ${props.call.id}`}
          class="mr-1 h-6 shrink-0 gap-1 px-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            showSurface('agent')
            openPanel('automations')
          }}
          size="sm"
          title="Show Automations"
          variant="ghost"
        >
          <Dynamic component={kind()} class="size-3" />
          {id() || 'automations'}
        </Button>
      </div>
      <ToolContent>
        <ToolOutput isError={props.call.status === 'error'} output={props.call.output} />
        <ToolDiagnostics diagnostics={props.call.diagnostics} />
      </ToolContent>
    </Tool>
  )
}
