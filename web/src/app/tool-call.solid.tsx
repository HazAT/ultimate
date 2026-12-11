import { createMemo, For, Show } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolDiagnostics,
  ToolHeader,
  ToolImages,
  ToolOutput,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { formatDuration, toolRenderers, useExtensions, useNow } from '../sdk/hooks.ts'
import { Contributed } from '../sdk/contribution.solid.tsx'
import type { ToolCallView } from '../sdk/hooks.ts'
import { ContributionError } from './contribution-error.solid.tsx'

export function ToolCallBlock(props: { call: ToolCallView }) {
  const extensions = useExtensions()
  const renderers = createMemo(() => toolRenderers(extensions(), props.call.name))
  return (
    <div class="empty-row" data-tool-call-id={props.call.id}>
      <Contributed
        core={() => <GenericToolCall call={props.call} />}
        fallback={(extension, error, inner) => (
          <ContributionError error={error} extension={extension}>
            {inner()}
          </ContributionError>
        )}
        props={{
          get call() {
            return props.call
          },
        }}
        renderers={renderers()}
      />
    </div>
  )
}

const leadKeys = ['command', 'query', 'text', 'task', 'path', 'url', 'name', 'action', 'prompt']

function lead(args: ToolCallView['args']) {
  const key =
    leadKeys.find((name) => typeof args[name] === 'string') ??
    Object.keys(args).find((name) => typeof args[name] === 'string')
  return key === undefined ? undefined : (args[key] as string).replace(/\s+/g, ' ')
}

function ToolArgs(props: { args: ToolCallView['args'] }) {
  const entries = () => Object.entries(props.args)
  return (
    <Show when={entries().length}>
      <ToolSection>
        <dl class="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1">
          <For each={entries()} keyed={false}>
            {(entry) => (
              <>
                <dt class="truncate text-muted-foreground/70">{entry()[0]}</dt>
                <dd
                  class={
                    typeof entry()[1] === 'string'
                      ? 'font-sans text-[0.7813rem] break-words whitespace-pre-wrap text-foreground/90'
                      : 'break-words text-foreground/80'
                  }
                >
                  {typeof entry()[1] === 'string' ? entry()[1] : JSON.stringify(entry()[1])}
                </dd>
              </>
            )}
          </For>
        </dl>
      </ToolSection>
    </Show>
  )
}

export function useToolDuration(call: () => ToolCallView) {
  const running = createMemo(() => call().startedAt !== undefined && call().endedAt === undefined)
  const now = useNow(100, running)
  return () => {
    const { startedAt, endedAt } = call()
    if (startedAt === undefined) return undefined
    return formatDuration(Math.max(0, (endedAt ?? now()) - startedAt))
  }
}

function GenericToolCall(props: { call: ToolCallView }) {
  const duration = useToolDuration(() => props.call)
  return (
    <Tool>
      <ToolHeader
        meta={duration()}
        name={props.call.name}
        state={props.call.status}
        title={<span class="text-foreground/80">{lead(props.call.args)}</span>}
      />
      <ToolContent>
        <ToolArgs args={props.call.args} />
        <ToolOutput isError={props.call.status === 'error'} output={props.call.output} />
        <ToolImages images={props.call.images} />
        <ToolDiagnostics diagnostics={props.call.diagnostics} />
      </ToolContent>
    </Tool>
  )
}
