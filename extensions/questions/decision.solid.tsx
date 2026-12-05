import { For, Show } from 'solid-js'
import type { Decision } from '../messages/refs.ts'

const STAKES = [
  ['evidence', 'Evidence'],
  ['reach', 'Reach'],
  ['undo', 'Undo'],
] as const

export function DecisionStakes(props: { decision: Decision }) {
  const stakes = () =>
    STAKES.flatMap(([key, label]) => {
      const stake = props.decision[key]
      return stake ? [{ label, ...stake }] : []
    })
  return (
    <div data-decision class="mx-3 mb-1.5 space-y-1 text-xs">
      <p class="text-foreground">{props.decision.ask}</p>
      <dl class="grid grid-cols-[auto_auto_1fr] gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
        <Show when={props.decision.pick}>
          {(pick) => (
            <div class="contents" data-stake="pick">
              <dt>Pick</dt>
              <dd class="text-foreground">{pick()}</dd>
              <dd />
            </div>
          )}
        </Show>
        <For each={stakes()}>
          {(stake) => (
            <div class="contents" data-stake={stake.label.toLowerCase()}>
              <dt>{stake.label}</dt>
              <dd class="text-foreground">{stake.level}</dd>
              <dd class="min-w-0 break-words">{stake.reason}</dd>
            </div>
          )}
        </For>
      </dl>
    </div>
  )
}
