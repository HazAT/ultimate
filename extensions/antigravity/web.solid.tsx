import { Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Tool, ToolContent, ToolHeader, ToolSection } from '@/components/ai/tool.solid.tsx'
import { defineWebExtension, renderEntry } from '@/sdk/solid'
import { formatDuration } from '../../lib/format.shared.ts'
import { AntigravityResultEntry } from './refs.ts'

const AntigravityResult = renderEntry(AntigravityResultEntry, (props) => {
  const data = () => props.entry.data
  const ok = () => data().status === 'SUCCESS' && !data().error
  const firstLine = () => data().task.split('\n')[0]
  const conversation = () => {
    const id = data().conversation
    return typeof id === 'number' ? id : undefined
  }
  return (
    <Tool data-antigravity-result={data().run}>
      <ToolHeader
        aria-label={`Antigravity run ${data().run} ${data().status}: ${firstLine()}`}
        meta={
          <>
            <span class={ok() ? undefined : 'text-error'}>{data().status.toLowerCase()}</span>
            <span>{formatDuration(data().ms)}</span>
            <Show when={data().tokens}>
              {(tokens) => <span>{tokens().toLocaleString()} tok</span>}
            </Show>
          </>
        }
        name="antigravity"
        state={ok() ? 'done' : data().status === 'interrupted' ? 'interrupted' : 'error'}
        title={
          <span class="text-foreground/90" title={firstLine()}>
            {firstLine()}
          </span>
        }
      />
      <ToolContent>
        <ToolSection class="truncate text-muted-foreground/70" title={data().cwd}>
          <Show when={conversation()}>
            {(id) => (
              <>
                <a class="text-brand hover:underline" href={`?conversation=${id()}`}>
                  Antigravity #{id()}
                </a>
                {' · '}
              </>
            )}
          </Show>
          {data().cwd}
        </ToolSection>
        <Show when={data().error}>
          {(error) => <ToolSection class="text-error whitespace-pre-wrap">{error()}</ToolSection>}
        </Show>
        <Show when={data().response}>
          {(response) => (
            <div class="max-h-96 overflow-auto px-3 py-2 font-sans text-[13px] leading-relaxed">
              <Markdown text={response()} />
            </div>
          )}
        </Show>
        <ToolSection class="text-muted-foreground/60">
          Telemetry is an Antigravity account setting (agy's /config); while it is on, Google may
          train on this task.
        </ToolSection>
      </ToolContent>
    </Tool>
  )
})

export default defineWebExtension({
  entries: { 'antigravity.result': AntigravityResult },
})
