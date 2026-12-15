import { Brain, Bug, CirclePause, FlaskConical, Hammer, Lightbulb, Tags } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Input } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { cn } from '@/sdk/solid'

const ICONS: Record<string, typeof Hammer> = {
  feature: Hammer,
  idea: Lightbulb,
  bug: Bug,
  brainstorm: Brain,
  experiment: FlaskConical,
  tabled: CirclePause,
}

export function KindIcon(props: { kind: string; class?: string }) {
  const Icon = () => ICONS[props.kind] ?? Tags
  return (
    <span
      aria-hidden="true"
      class={cn('inline-flex shrink-0', props.kind === 'bug' && 'text-error/80', props.class)}
    >
      {(() => {
        const Glyph = Icon()
        return <Glyph class="size-3" />
      })()}
    </span>
  )
}

export function KindChange(props: { from: string; to: string; class?: string }) {
  return (
    <span
      class={cn('inline-flex shrink-0 items-center gap-1 font-mono text-[0.625rem]', props.class)}
      data-kind-change
      title={`Was ${props.from}, now ${props.to}`}
    >
      <s class="text-muted-foreground/50">{props.from}</s>
      <span class="text-muted-foreground/50">→</span>
      <span class="text-muted-foreground">{props.to}</span>
    </span>
  )
}

export const NEW_KIND = '+ new'
const KIND = /^[a-z][a-z0-9-]{0,23}$/

export function chosenKind(picked: string, typed: string) {
  if (picked !== NEW_KIND) return picked
  const kind = typed.trim().toLowerCase()
  return KIND.test(kind) ? kind : undefined
}

export function KindPicker(props: {
  kinds: readonly string[]
  picked: readonly [() => string, (kind: string) => void]
  typed: readonly [() => string, (text: string) => void]
}) {
  const invalid = () =>
    props.typed[0]().trim() !== '' && chosenKind(NEW_KIND, props.typed[0]()) === undefined
  return (
    <div class="flex flex-col gap-1.5">
      <SegmentedControl
        aria-label="Kind"
        bind={props.picked}
        class="flex-wrap justify-start gap-0.5"
      >
        <For each={[...props.kinds, NEW_KIND]}>
          {(kind) => (
            <SegmentedControlItem value={kind}>
              <Show when={kind !== NEW_KIND}>
                <KindIcon kind={kind} />
              </Show>
              {kind}
            </SegmentedControlItem>
          )}
        </For>
      </SegmentedControl>
      <Show when={props.picked[0]() === NEW_KIND}>
        <Input
          aria-invalid={invalid() ? 'true' : undefined}
          aria-label="New kind"
          maxlength={24}
          onValueChange={props.typed[1]}
          placeholder="one lowercase word, e.g. research"
          value={props.typed[0]()}
        />
      </Show>
    </div>
  )
}
