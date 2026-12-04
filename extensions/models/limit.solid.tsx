import { Gauge } from '@lucide/solid'
import { Show } from 'solid-js'
import { Card, ROOT, useDocOf } from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { modelIdOf, runsOn } from './family-state.web.ts'
import { LimitEntry } from './entries.shared.ts'
import { LimitsDoc } from './refs.ts'
import type { FamilyView } from './refs.ts'

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

export function LimitCard(props: SolidEntryProps) {
  const limit = () => (LimitEntry.is(props.entry) ? props.entry.data : undefined)
  const failure = () => {
    const data = limit()
    return data?.state === 'limited' ? data.error : undefined
  }
  return (
    <Show when={limit()}>
      {(data) => (
        <Card
          class={data().state === 'back' ? 'border-l-success/70' : 'border-l-warning/60'}
          data-models-limit={data().state}
        >
          <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            <Gauge
              class={data().state === 'back' ? 'size-3.5 text-success' : 'size-3.5 text-warning'}
            />
            <span class="text-foreground">{data().provider}</span>
            <span>{data().state === 'back' ? 'answers again' : 'usage limit reached'}</span>
          </header>
          <div class="space-y-2 px-3 py-3 text-[13px] leading-relaxed">
            <Show
              when={failure()}
              fallback={
                <p class="text-muted-foreground">
                  Family conversations move back to their own model at their next first input, once
                  their last answer is over an hour old.
                </p>
              }
            >
              {(error) => (
                <>
                  <p
                    class="line-clamp-3 break-words whitespace-pre-wrap text-warning"
                    title={error()}
                  >
                    {error()}
                  </p>
                  <p class="text-muted-foreground">
                    Conversations of families with a backup run on it. Ultimate asks the model every
                    30 minutes and tells you when it answers.
                  </p>
                </>
              )}
            </Show>
          </div>
        </Card>
      )}
    </Show>
  )
}

function BackupLine(props: { family: FamilyView; since: number }) {
  return (
    <p
      class="truncate px-3 pb-1 pl-[1.9rem] font-mono text-[10.5px] text-warning"
      data-models-on-backup={props.family.name}
      title={`${runsOn(props.family)} hit its usage limit`}
    >
      on backup → {modelIdOf(props.family.backup!)} since {clock(props.since)}
    </p>
  )
}

export function BackupMark(props: { family: FamilyView }) {
  const doc = useDocOf(() => ROOT, LimitsDoc)
  const limited = () => {
    const model = runsOn(props.family)
    return props.family.backup && model ? doc()?.providers[model.split('/')[0]] : undefined
  }
  return (
    <Show when={limited()}>
      {(limit) => <BackupLine family={props.family} since={limit().since} />}
    </Show>
  )
}
