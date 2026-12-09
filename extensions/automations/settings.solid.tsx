import { Trash2 } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  ROOT,
  api,
  cn,
  errorMessage,
  formatDuration,
  keepLast,
  useAction,
  useNow,
  useSystem,
  writingAs,
} from '@/sdk/solid'
import { DeleteAction, ListAction, PauseAction, ResumeAction, SetNudgeAction } from './refs.ts'
import type { AutomationListItem } from './refs.ts'

const useList = () =>
  useAction(ListAction, null, { conversation: ROOT, onError: keepLast, every: 15_000, focus: true })

export function AutomationsSummary() {
  const list = useList()
  const paused = () => list.data()?.filter((a) => !a.enabled).length ?? 0
  return (
    <Show when={list.data()}>
      {(rows) => (
        <>
          {rows().length} {rows().length === 1 ? 'automation' : 'automations'}
          <Show when={paused()}> · {paused()} paused</Show>
        </>
      )}
    </Show>
  )
}

export function AutomationsList() {
  const list = useList()
  const now = useNow(15_000)
  const act = async (work: Promise<unknown>) => {
    await work
    await list.refetch()
  }
  const next = (a: AutomationListItem) =>
    a.enabled && a.nextAt !== undefined
      ? ` · next in ${formatDuration(Math.max(0, a.nextAt - now()))}`
      : ''
  return (
    <div>
      <Show when={list.error()}>
        {(error) => <p class="px-3 font-mono text-[11.5px] text-error">{errorMessage(error())}</p>}
      </Show>
      <Show
        when={list.data()?.length}
        fallback={
          <p class="px-3 py-2 text-[12.5px] text-muted-foreground">
            Nothing yet. Agents create automations with the `automation` tool.
          </p>
        }
      >
        <ul aria-label="Automations" class="divide-y divide-border/50">
          <For each={list.data()} keyed={(a) => a.id}>
            {(a) => (
              <li
                aria-label={`${a().name} (${a().id})`}
                class="flex items-center gap-3 px-3 py-2"
                data-automation={a().id}
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate text-[13px] text-foreground">
                    {a().name}
                    <span class="ml-1.5 font-mono text-[10.5px] text-muted-foreground/60">
                      {a().id}
                    </span>
                  </p>
                  <p class="truncate font-mono text-[11px] text-muted-foreground">
                    {a().trigger}
                    {next(a())}
                  </p>
                </div>
                <Switch
                  aria-label={`Enable ${a().name} (${a().id})`}
                  bind={[
                    () => a().enabled,
                    (on) => void act(api.action(on ? ResumeAction : PauseAction, { id: a().id })),
                  ]}
                />
                <Button
                  aria-label={`Delete ${a().name} (${a().id})`}
                  class="size-6 text-muted-foreground hover:text-error"
                  data-agent-confirm={`Deletes ${a().name}`}
                  onClick={() => act(api.action(DeleteAction, { id: a().id }))}
                  size="icon"
                  variant="ghost"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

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
