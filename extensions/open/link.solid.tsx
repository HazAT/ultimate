import { ArrowUpRight } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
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
          <Button
            class="inline-flex h-auto items-baseline gap-0.5 rounded-sm bg-brand/10 px-1 font-normal whitespace-normal text-brand transition-colors hover:bg-brand/20"
            data-open-place={found().id}
            onClick={() => {
              const current = command()
              if (current && commandApplies(current)) runCommand(current.id)
            }}
            size={null}
            title={`Open ${placeTitle(found().title)}`}
            variant={null}
          >
            {placeTitle(found().title)}
            <ArrowUpRight aria-hidden="true" class="size-3 self-center" />
          </Button>
        )}
      </Show>
    </Show>
  )
}
