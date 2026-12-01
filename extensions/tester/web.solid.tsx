import { For, Show } from 'solid-js'
import { AnsiOutput } from '@/components/ai/ansi-output.solid.tsx'
import { Tool, ToolContent, ToolHeader, ToolSection } from '@/components/ai/tool.solid.tsx'
import { defineWebExtension, renderEntry } from '@/sdk/solid'
import { formatAgo, formatDuration } from '../../lib/format.shared.ts'
import { TestResultEntry } from './refs.ts'

const TestResult = renderEntry(TestResultEntry, (props) => {
  const data = () => props.entry.data
  const passed = () => data().status === 'passed'
  const firstLine = () => data().command.split('\n')[0]
  const reused = () => {
    const from = data().reused
    if (!from) return undefined
    return from.since
      ? `reused: no affected tests since ${from.since}`
      : `reused · ${formatAgo(from.at, Date.now(), { ago: true })}`
  }
  return (
    <Tool data-test-result={data().run}>
      <ToolHeader
        aria-label={`Test run ${data().run} ${data().status}: ${firstLine()}`}
        meta={
          <>
            <span class={passed() ? undefined : 'text-error'}>{reused() ?? data().status}</span>
            <span>{formatDuration(data().ms)}</span>
          </>
        }
        name="test"
        state={passed() ? 'done' : 'error'}
        title={
          <span class="text-foreground/90" title={firstLine()}>
            {firstLine()}
          </span>
        }
      />
      <ToolContent>
        <ToolSection class="truncate text-muted-foreground/70" title={data().log}>
          {data().log}
        </ToolSection>
        <Show when={data().note}>
          {(note) => <ToolSection class="text-muted-foreground/70">{note()}</ToolSection>}
        </Show>
        <Show when={data().failed.length}>
          <ToolSection class="text-error">
            <For each={data().failed.slice(0, 20)} keyed={false}>
              {(line) => <div class="truncate">{line()}</div>}
            </For>
          </ToolSection>
        </Show>
        <pre class="max-h-80 overflow-auto bg-terminal px-3 py-2 leading-[1.55] whitespace-pre-wrap text-foreground/85">
          <AnsiOutput output={data().tail || 'no output'} />
        </pre>
      </ToolContent>
    </Tool>
  )
})

export default defineWebExtension({
  entries: { 'tester.result': TestResult },
})
