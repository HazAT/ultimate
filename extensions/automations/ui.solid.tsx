/** Automations' shared UI: the armed glyph for a conversation, the automation dialog and their reads. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { Play, Timer, Trash2 } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { NumberInput } from '@/components/ui/number-input.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  formatAgo,
  formatDuration,
  keepLast,
  ROOT,
  useAction,
  useConversations,
  useDocOf,
  useNow,
  useUiState,
  UserText,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { armedFor, recipients } from './armed.web.ts'
import { author, EVERY_AGENT, firedText, nudgePrompt } from './describe.shared.ts'
import {
  DeleteAction,
  ListAction,
  PauseAction,
  ResumeAction,
  RunAction,
  UpdateAction,
} from './refs.ts'
import type { AutomationListItem } from './refs.ts'

export const useAutomations = () =>
  useAction(ListAction, null, { conversation: ROOT, onError: keepLast, every: 5000, focus: true })

const useStanding = () => useDocOf(() => ROOT, StandingDoc)

const openKey = 'ext.automations.open'

export function useOpenAutomation() {
  const [, setOpen] = useUiState<string | null>(openKey, null)
  return (id: string) => setOpen(id)
}

function when(a: AutomationListItem, now: number) {
  return [
    a.enabled && a.nextAt !== undefined
      ? `next in ${formatDuration(Math.max(0, a.nextAt - now))}`
      : undefined,
    a.lastFireAt === undefined ? undefined : `last ${formatAgo(a.lastFireAt, now, { ago: true })}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function AutomationDialog() {
  const [open, setOpen] = useUiState<string | null>(openKey, null)
  const list = useAutomations()
  const shown = createMemo(() => list.data()?.find((a) => a.id === open()))
  return (
    <Dialog open={shown() !== undefined} onOpenChange={(next) => !next && setOpen(null)}>
      <DialogContent
        class="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto p-0 sm:max-w-[34rem]"
        data-automation-dialog={open() ?? undefined}
      >
        <Show when={shown()}>
          {(a) => <Details a={a()} refetch={() => list.refetch()} close={() => setOpen(null)} />}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Section(props: { label: string; children: JSX.Element }) {
  return (
    <section class="space-y-1.5">
      <h3 class="section-label">{props.label}</h3>
      {props.children}
    </section>
  )
}

function Details(props: { a: AutomationListItem; refetch: () => unknown; close: () => void }) {
  const now = useNow(15_000)
  const standing = useStanding()
  const [failure, setFailure] = createSignal<string>()
  const everyAgent = () => props.a.condition?.of === EVERY_AGENT
  const act = (work: Promise<unknown>) => {
    const refetch = props.refetch
    setFailure(undefined)
    return work.then(refetch).catch((error: unknown) => setFailure(errorMessage(error)))
  }
  const conversations = useConversations()
  const busy = (id: number) => conversations().find((row) => row.id === id)?.busy
  const to = () => recipients(props.a, standing())
  const prompt = () =>
    everyAgent() ? nudgePrompt({ percent: props.a.condition!.above }) : props.a.prompt
  const preview = () =>
    prompt()
      ? [
          prompt()!.title,
          prompt()!.body,
          prompt()!
            .actions.map(({ label }) => `[${label}]`)
            .join(' '),
        ]
          .filter(Boolean)
          .join('\n\n')
      : firedText(props.a, props.a.event ? '<the event and its fields>' : '')
  const by = () => author(props.a)
  return (
    <div class="min-w-0">
      <header class="space-y-1 px-6 pt-6 pb-4">
        <DialogTitle class="flex items-center gap-2 text-base">
          <Timer aria-hidden="true" class="size-4 text-brand" />
          <span class="min-w-0 truncate">{props.a.name}</span>
          <span class="shrink-0 font-mono text-[0.6875rem] font-normal text-muted-foreground">
            {props.a.id}
          </span>
        </DialogTitle>
        <DialogDescription class="font-mono text-[0.75rem] text-muted-foreground">
          {props.a.trigger}
          <Show when={when(props.a, now())}>{(text) => <> · {text()}</>}</Show>
          <Show when={!props.a.enabled}> · paused</Show>
        </DialogDescription>
      </header>
      <div class="space-y-5 px-6 pb-5 text-[0.8125rem]">
        <Show when={props.a.condition}>
          {(condition) => {
            const setAbove = (above: number | null) => {
              if (above === null || above === condition().above) return
              void act(
                api.action(UpdateAction, {
                  id: props.a.id,
                  condition: { metric: 'context', of: condition().of, above },
                }),
              )
            }
            return (
              <Section label="Fires at">
                <label class="flex items-center gap-2 font-mono text-[0.75rem] text-muted-foreground">
                  {everyAgent() ? 'any agent' : condition().of} context ≥
                  <NumberInput
                    aria-label={`Context percent for ${props.a.name}`}
                    class="w-12 text-right"
                    defaultValue={condition().above}
                    format={{ useGrouping: false }}
                    max={99}
                    min={1}
                    onValueChange={(above, details) => {
                      if (details.source === 'agent') setAbove(above)
                    }}
                    onValueCommit={setAbove}
                  />
                  %
                </label>
              </Section>
            )
          }}
        </Show>
        <Section label={prompt() ? 'Shows above the composer' : 'Sends'}>
          <div
            class="rounded-md border border-border bg-muted/30 px-3 py-2 text-[0.7813rem] leading-relaxed"
            data-automation-preview
          >
            <UserText text={preview()} />
          </div>
          <Show when={!prompt()}>
            <p class="text-[0.7188rem] text-muted-foreground">
              A branch also reads where its final answer goes.
            </p>
          </Show>
        </Section>
        <Section label="To">
          <Show
            when={!everyAgent()}
            fallback={
              <p class="text-[0.7813rem] text-muted-foreground">
                Every agent that can compact itself, once each time its context crosses the line.
              </p>
            }
          >
            <ul class="space-y-1" data-automation-recipients>
              <For
                each={to()}
                keyed={(id) => id}
                fallback={<li class="text-muted-foreground">nobody</li>}
              >
                {(id) => (
                  <li class="flex min-w-0 items-center gap-2 text-[0.7813rem]">
                    <ConversationRef id={id() as ConversationId} />
                    <span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
                      {busy(id()) ? 'working' : 'idle'}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Section>
        <Section label="Set up">
          <p class="text-[0.7813rem] text-muted-foreground">
            {by() ? `by ${by()}` : 'by an agent'} ·{' '}
            {props.a.createdAt ? new Date(props.a.createdAt).toLocaleString() : 'at start'}
          </p>
        </Section>
        <Section label={`Fired ${props.a.fires} ${props.a.fires === 1 ? 'time' : 'times'}`}>
          <ol class="space-y-1.5" data-automation-history>
            <For
              each={props.a.history ?? []}
              keyed={(fire) => fire.fire}
              fallback={
                <li class="text-[0.7813rem] text-muted-foreground">No fires recorded yet.</li>
              }
            >
              {(fire) => (
                <li class="flex min-w-0 flex-wrap items-center gap-x-2 font-mono text-[0.7188rem]">
                  <span
                    class="shrink-0 text-muted-foreground"
                    title={new Date(fire().at).toLocaleString()}
                  >
                    {formatAgo(fire().at, now(), { ago: true })}
                  </span>
                  <span class="text-muted-foreground/60">→</span>
                  <For
                    each={fire().to}
                    keyed={(id) => id}
                    fallback={<span class="text-muted-foreground">nobody yet</span>}
                  >
                    {(id) => <ConversationRef class="max-w-48" id={id()} />}
                  </For>
                </li>
              )}
            </For>
          </ol>
        </Section>
      </div>
      <footer class="flex flex-wrap items-center gap-2 border-t border-border/60 bg-muted/30 px-6 py-3">
        <label class="mr-auto flex items-center gap-2 text-[0.7813rem]">
          <Switch
            aria-label={`Turn ${props.a.name} (${props.a.id}) on in its dialog`}
            bind={[
              () => props.a.enabled,
              (on) => void act(api.action(on ? ResumeAction : PauseAction, { id: props.a.id })),
            ]}
          />
          {props.a.enabled ? 'On' : 'Paused'}
        </label>
        <Show when={!everyAgent()}>
          <Button
            data-agent-confirm={`Fires ${props.a.name} now`}
            onClick={() => act(api.action(RunAction, { id: props.a.id }))}
            size="sm"
            variant="ghost"
          >
            <Play aria-hidden="true" class="size-3.5" />
            Run now
          </Button>
        </Show>
        <Button
          class="hover:text-error"
          data-agent-confirm={`Deletes ${props.a.name}`}
          onClick={() => {
            const writer = writerNow()
            const close = props.close
            return act(
              api.action(DeleteAction, { id: props.a.id }).then(() => writingAs(writer, close)),
            )
          }}
          size="sm"
          variant="ghost"
        >
          <Trash2 aria-hidden="true" class="size-3.5" />
          Delete
        </Button>
        <Show when={failure()}>
          <p class="order-last w-full text-[0.75rem] break-words text-error" role="alert">
            {failure()}
          </p>
        </Show>
      </footer>
    </div>
  )
}

function useArmed(conversation: () => number | undefined) {
  const list = useAutomations()
  const standing = useStanding()
  return createMemo(() => armedFor(list.data(), standing(), conversation()))
}

export function ArmedGlyph(props: { conversation: number | undefined; class?: string }) {
  const armed = useArmed(() => props.conversation)
  const openAutomation = useOpenAutomation()
  const now = useNow(15_000)
  return (
    <Show when={armed().length}>
      {(count) => (
        <Popover>
          <StatusPopoverTrigger
            aria-label={`${count()} ${count() === 1 ? 'automation' : 'automations'} armed for #${props.conversation}`}
            class={cn('h-6 gap-1 px-1.5 font-mono text-[0.6875rem] text-brand', props.class)}
            data-armed={count()}
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <Timer aria-hidden="true" class="size-3" />
            {count()}
          </StatusPopoverTrigger>
          <PopoverContent align="end" class="w-72 p-1">
            <p class="px-2 pt-1 pb-1.5 section-label">Wakes #{props.conversation}</p>
            <ul aria-label="Armed automations">
              <For each={armed()} keyed={(a) => a.id}>
                {(a) => (
                  <li>
                    <Button
                      aria-label={`Open automation ${a().name} (${a().id})`}
                      class="flex h-auto w-full min-w-0 flex-col items-start rounded-sm px-2 py-1.5 text-left font-normal hover:bg-accent"
                      onClick={() => openAutomation(a().id)}
                      size={null}
                      variant={null}
                    >
                      <span class="w-full truncate text-[0.7813rem]">{a().name}</span>
                      <span class="w-full truncate font-mono text-[0.6563rem] text-muted-foreground">
                        {[a().trigger, when(a(), now())].filter(Boolean).join(' · ')}
                      </span>
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </Show>
  )
}
