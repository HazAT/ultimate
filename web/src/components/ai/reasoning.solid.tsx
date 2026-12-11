import { ChevronRight } from '@lucide/solid'
import { cn } from 'cn'
import { omit, Show } from 'solid-js'
import type { ComponentProps } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Shimmer } from './shimmer.solid.tsx'

export type ReasoningProps = Omit<ComponentProps<typeof Collapsible>, 'children' | 'class'> & {
  children: string
  class?: string
  streaming?: boolean
  label?: string
  duration?: string
  preview?: string
}

export function Reasoning(props: ReasoningProps) {
  const rest = omit(props, 'class', 'children', 'streaming', 'label', 'duration', 'preview')
  const label = () => props.label ?? 'Thinking'
  return (
    <Collapsible {...rest} class={cn('group/reasoning not-prose', props.class)}>
      <CollapsibleTrigger
        class="flex max-w-full min-w-0 items-center gap-1.5 font-mono text-[0.75rem] text-muted-foreground transition-colors hover:text-foreground"
        data-ui="transcript-meta"
      >
        <ChevronRight
          aria-hidden="true"
          class="size-3 shrink-0 transition-transform group-data-open/reasoning:rotate-90"
        />
        <Show when={props.streaming} fallback={<span class="shrink-0">{label()}</span>}>
          <Shimmer class="shrink-0">{props.duration ? label() : `${label()}…`}</Shimmer>
        </Show>
        <Show when={props.duration}>
          <span class="shrink-0 text-muted-foreground/70 tabular-nums">· {props.duration}</span>
        </Show>
        <Show when={props.preview}>
          <span class="min-w-0 truncate text-muted-foreground/50 italic group-data-open/reasoning:hidden">
            {props.preview}
          </span>
        </Show>
      </CollapsibleTrigger>
      <CollapsibleContent class="mt-1.5 border-l-2 border-border pl-3 text-[0.8125rem] text-muted-foreground italic">
        <Markdown streaming={props.streaming} text={props.children} />
      </CollapsibleContent>
    </Collapsible>
  )
}
