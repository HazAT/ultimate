import { ArrowUpRight } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import type { LinkRenderer } from '@/sdk/solid'
import { commandApplies, runCommand, useCommands } from '@/sdk/solid'
import { commandOf, placeTitle } from './places.web.ts'

export const OpenLink: LinkRenderer = (props) => {
  const commands = useCommands()
  const id = createMemo(() => commandOf(props.href))
  const command = createMemo(() => {
    const wanted = id()
    return commands().find((candidate) => candidate.id === wanted && candidate.opens === true)
  })
  const available = () => {
    const found = command()
    return found && commandApplies(found) ? found : undefined
  }
  return (
    <Show when={id() !== undefined} fallback={props.core}>
      <Show
        when={available()}
        fallback={
          <span
            class="text-muted-foreground"
            data-open-place={id()}
            data-unavailable=""
            title="This place isn't available here"
          >
            {props.children}
          </span>
        }
      >
        {(found) => (
          <a
            class="inline-flex items-baseline gap-0.5 rounded-sm bg-brand/10 px-1 text-brand no-underline! transition-colors hover:bg-brand/20"
            data-open-place={found().id}
            href={props.href}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              const current = command()
              if (current && commandApplies(current)) runCommand(current.id)
            }}
            title={`Open ${placeTitle(found().title)}`}
          >
            {placeTitle(found().title)}
            <ArrowUpRight aria-hidden="true" class="size-3 self-center" />
          </a>
        )}
      </Show>
    </Show>
  )
}
