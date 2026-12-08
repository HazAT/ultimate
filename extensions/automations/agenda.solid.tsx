import { createMemo, For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { cn, formatAgo, formatDuration } from '@/sdk/solid'
import { plan, startOfDay, weekEnd, weekOf } from './agenda.web.ts'
import { lookOf, looks, statusLabel } from './looks.web.ts'
import { Dot, Tag } from './parts.solid.tsx'
import { describeSchedule } from './schedule.shared.ts'
import type { Automation } from './refs.ts'
import { actions, automationLabel, triggerWords } from './words.web.ts'

const time = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const date = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})
const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function Agenda(props: {
  automations: Automation[]
  now: number
  onShow: (id: string) => void
}) {
  const days = createMemo(() => weekOf(props.now))
  const schedule = createMemo(() => plan(props.automations, props.now, weekEnd(props.now)))
  const groups = createMemo(() =>
    days()
      .map((day) => ({
        day,
        runs: schedule().runs.filter((run) => startOfDay(run.at) === day),
      }))
      .filter((group) => group.runs.length > 0),
  )
  const dayLabel = (day: number) =>
    day === days()[0] ? 'Today' : day === days()[1] ? 'Tomorrow' : date.format(day)
  return (
    <div class="border-t border-border/50" data-automations-agenda>
      <Show when={schedule().unfixed.length > 0}>
        <div class="border-b border-border/50 px-3 py-2">
          <div class="section-label pb-1 text-muted-foreground/70">No fixed time</div>
          <ul aria-label="Automations with no fixed time" class="flex flex-wrap gap-1.5">
            <For each={schedule().unfixed} keyed={(item) => item.id}>
              {(item) => (
                <li class="max-w-full">
                  <Details automation={item()} now={props.now} onShow={props.onShow}>
                    <PopoverTrigger
                      aria-label={automationLabel(item())}
                      class="flex max-w-full items-center gap-1.5 rounded-sm border border-border/70 px-1.5 py-0.5 text-left font-mono text-[10.5px] hover:bg-accent"
                    >
                      <Dot look={lookOf(item(), props.now)} />
                      <span class="min-w-0 truncate text-foreground">{item().name}</span>
                      <span class="min-w-0 shrink-[3] truncate text-muted-foreground">
                        {trigger(item(), props.now)}
                      </span>
                    </PopoverTrigger>
                  </Details>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
      <Show
        when={groups().length > 0}
        fallback={
          <p class="px-3 py-3 font-mono text-[11.5px] text-muted-foreground">
            No scheduled runs in the next 7 days.
          </p>
        }
      >
        <For each={groups()} keyed={(group) => group.day}>
          {(group) => (
            <section class="px-3 pt-2.5">
              <h3 class="section-label pb-1 text-muted-foreground/70">{dayLabel(group().day)}</h3>
              <ul aria-label={`Runs ${dayLabel(group().day)}`}>
                <For each={group().runs} keyed={(run) => run.key}>
                  {(run) => (
                    <li>
                      <Details
                        at={run().at}
                        automation={run().automation}
                        now={props.now}
                        onShow={props.onShow}
                      >
                        <PopoverTrigger
                          aria-label={`${automationLabel(run().automation)} at ${when.format(run().at)}`}
                          class={cn(
                            '-mx-1.5 flex w-[calc(100%+0.75rem)] items-baseline gap-2.5 rounded-sm px-1.5 py-1 text-left text-[12.5px] hover:bg-accent',
                            run().key === schedule().runs[0]?.key && 'bg-brand/10',
                          )}
                        >
                          <span class="w-10 shrink-0 font-mono text-[11.5px] text-muted-foreground">
                            {time.format(run().at)}
                          </span>
                          <span class="min-w-0 flex-1 truncate">{run().automation.name}</span>
                          <Tag>{run().automation.id}</Tag>
                          <span class="shrink-0 font-mono text-[10.5px] whitespace-nowrap text-muted-foreground">
                            in {formatDuration(Math.max(0, run().at - props.now))}
                          </span>
                        </PopoverTrigger>
                      </Details>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
      </Show>
    </div>
  )
}

function Details(props: {
  automation: Automation
  at?: number
  now: number
  onShow: (id: string) => void
  children: JSX.Element
}) {
  const last = () => props.automation.runs.at(-1)
  return (
    <Popover>
      {props.children}
      <PopoverContent
        align="start"
        aria-label={`Details of ${automationLabel(props.automation)}`}
        class="grid w-80 gap-2 p-3 text-[12.5px]"
      >
        <div class="flex items-baseline gap-2">
          <span class="min-w-0 flex-1 font-medium">{props.automation.name}</span>
          <Tag>{props.automation.id}</Tag>
        </div>
        <dl class="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 font-mono text-[11px]">
          <Show when={props.at}>
            {(at) => (
              <Row label="This run">
                {when.format(at())} · in {formatDuration(Math.max(0, at() - props.now))}
              </Row>
            )}
          </Show>
          <Row label="Trigger">{trigger(props.automation, props.now)}</Row>
          <Row label="Does">{actions(props.automation)}</Row>
          <Show when={last()}>
            {(run) => (
              <Row label="Last run">
                {statusLabel(run().status)} · {formatAgo(run().firedAt, props.now, { ago: true })}
              </Row>
            )}
          </Show>
        </dl>
        <Button
          aria-label={`Show ${automationLabel(props.automation)} in the list`}
          class="h-7 justify-self-start text-[12px]"
          onClick={() => props.onShow(props.automation.id)}
          size="sm"
          variant="outline"
        >
          Show in list
        </Button>
      </PopoverContent>
    </Popover>
  )
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <>
      <dt class="text-muted-foreground">{props.label}</dt>
      <dd class="min-w-0 break-words">{props.children}</dd>
    </>
  )
}

function trigger(automation: Automation, now: number) {
  const look = looks[lookOf(automation, now)].word
  if (automation.schedule) return describeSchedule(automation.schedule)
  if (automation.script) return `script · ${look}`
  return `${triggerWords(automation)} · ${look}`
}
