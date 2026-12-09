import { createSignal, Show } from 'solid-js'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { ROOT, api, cn, errorMessage, keepLast, useAction, useSystem, writingAs } from '@/sdk/solid'
import { ListAction, SetNudgeAction } from './refs.ts'

export const useList = () =>
  useAction(ListAction, null, { conversation: ROOT, onError: keepLast, every: 15_000, focus: true })

const NUDGE = 'compaction-nudge'

export function NudgeSummary() {
  const list = useList()
  const nudge = () => list.data()?.find((a) => a.id === NUDGE)
  return (
    <Show when={list.data()}>
      <Show when={nudge()?.condition} fallback="nudge off">
        {(condition) => <>nudge at {condition().above}%</>}
      </Show>
    </Show>
  )
}

export function Compaction() {
  const list = useList()
  const system = useSystem()
  const saved = () => list.data()?.find((a) => a.id === NUDGE)?.condition?.above
  const project = () => {
    const compaction = system()?.project.settings.compaction
    return compaction && typeof compaction === 'object' && !Array.isArray(compaction)
      ? compaction.nudge
      : undefined
  }
  const [dragged, setDragged] = createSignal<number>()
  const [error, setError] = createSignal<string>()
  const on = () => list.data() !== undefined && saved() !== undefined
  const percent = () => dragged() ?? saved() ?? 40
  const save = async (next: number | false, source: string) => {
    setError(undefined)
    try {
      await writingAs(source, () => api.action(SetNudgeAction, { percent: next }))
      await list.refetch()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setDragged(undefined)
    }
  }
  return (
    <div class="flex flex-col gap-3 px-3">
      <p class="max-w-prose text-[13px] leading-relaxed text-muted-foreground">
        When an agent's context fills past this line, it gets one line asking it to compact after
        the current piece of work. Pi's own automatic compaction stays as the safety net at the end
        of the window.
      </p>
      <div class="flex items-center gap-4">
        <Switch
          aria-label="Compaction nudge"
          checked={on()}
          disabled={list.data() === undefined}
          onCheckedChange={(next, details) => void save(next ? percent() : false, details.source)}
        />
        <Slider
          aria-label="Nudge at context percent"
          class={cn('w-full max-w-sm', !on() && 'opacity-40')}
          disabled={!on()}
          largeStep={10}
          max={99}
          min={1}
          onValueChange={(value, details) =>
            details.reason === 'imperative' ? void save(value, details.source) : setDragged(value)
          }
          onValueCommit={(value, details) => void save(value, details.source)}
          step={1}
          value={percent()}
        />
        <span class="w-20 shrink-0 font-mono text-[12px] tabular-nums text-foreground">
          {on() ? `at ${percent()}%` : 'off'}
        </span>
      </div>
      <Show when={project() !== undefined}>
        <p class="font-mono text-[11px] text-warning">
          This project's .ultimate/settings.json sets it to{' '}
          {project() === false ? 'off' : `${JSON.stringify(project())}%`}; changes here apply to
          other projects.
        </p>
      </Show>
      <Show when={error()}>
        {(message) => <p class="font-mono text-[11px] text-error">{message()}</p>}
      </Show>
      <p class="font-mono text-[11px] text-muted-foreground/70">
        saved in ~/.ultimate/settings.json · compaction.nudge
      </p>
    </div>
  )
}
