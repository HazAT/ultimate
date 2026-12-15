import { ChevronRight, Layers2, Plus } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  formatAgo,
  Header,
  ROOT,
  Sidebar,
  StatusLine,
  useConversationsById,
  useDocOf,
  useExtensionUiState,
  useNow,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { boardOf, movedThisWeek, previousKind } from './board.web.ts'
import type { KindGroup } from './board.web.ts'
import { chosenKind, KindChange, KindIcon, KindPicker } from './kind.solid.tsx'
import { CreateAction, TopicsDoc } from './refs.ts'
import type { Topic } from './refs.ts'
import { TopicPage } from './page.solid.tsx'

export function useOpenTopic() {
  return useExtensionUiState<string | null>('open', null)
}

export function TopicsSurface() {
  const state = useDocOf(() => ROOT, TopicsDoc)
  const [open, setOpen] = useOpenTopic()
  const topic = () => {
    const id = open()
    return id === null ? undefined : state()?.topics[id]
  }
  return (
    <>
      <div class="flex min-h-0 flex-1">
        <Sidebar />
        <main class="flex min-w-0 flex-1 flex-col">
          <Show when={topic()} keyed fallback={<BoardView />}>
            {(shown) => <TopicPage onBack={() => setOpen(null)} topic={shown} />}
          </Show>
        </main>
      </div>
      <StatusLine />
    </>
  )
}

export function BoardView() {
  const state = useDocOf(() => ROOT, TopicsDoc)
  const now = useNow(60_000)
  const board = createMemo(() => boardOf(state(), now()))
  return (
    <>
      <Header>
        <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
          <Layers2 aria-hidden="true" class="size-4 text-muted-foreground" />
          Topics
          <Show when={board().total}>
            {(total) => (
              <span class="font-mono text-[0.6563rem] font-normal text-muted-foreground">
                {total()}
              </span>
            )}
          </Show>
        </span>
      </Header>
      <div class="min-h-0 flex-1 overflow-y-auto" data-topics-board>
        <div class="mx-auto flex w-full max-w-3xl flex-col gap-8 px-3 pt-5 pb-16 sm:px-6">
          <div class="flex items-center justify-between gap-3">
            <p class="min-w-0 font-mono text-[0.6875rem] text-muted-foreground">
              <Show when={board().total} fallback="no topics yet">
                {board().week.reduce((n, group) => n + group.topics.length, 0)} moved this week
              </Show>
            </p>
            <NewTopic kinds={state()?.kinds ?? []} />
          </div>
          <Show
            when={board().total > 0}
            fallback={
              <p class="py-10 text-center text-[0.8125rem] text-muted-foreground" data-topics-empty>
                A topic is a long-lived thread of @ultimate for one subject: start one with New
                topic, or ask @ultimate to make one.
              </p>
            }
          >
            <Band groups={board().week} label="This week" now={now()} week />
            <Band groups={board().earlier} label="Earlier" now={now()} />
            <Archived now={now()} topics={board().archived} />
          </Show>
        </div>
      </div>
    </>
  )
}

function Band(props: { label: string; groups: KindGroup[]; now: number; week?: boolean }) {
  return (
    <Show when={props.groups.length > 0}>
      <section aria-label={props.label} class="flex flex-col gap-4" data-topics-band={props.label}>
        <h2 class="section-label border-b border-border/60 pb-1.5">{props.label}</h2>
        <For each={props.groups} keyed={(group) => group.kind}>
          {(group) => (
            <div class="flex flex-col" data-topics-kind={group().kind}>
              <h3 class="flex items-center gap-1.5 px-2 pb-1 font-mono text-[0.6563rem] text-muted-foreground">
                <KindIcon kind={group().kind} />
                {group().kind}
                <span class="text-muted-foreground/50">{group().topics.length}</span>
              </h3>
              <ul class="flex flex-col">
                <For each={group().topics} keyed={(topic) => topic.id}>
                  {(topic) => <TopicRow now={props.now} topic={topic()} />}
                </For>
              </ul>
            </div>
          )}
        </For>
      </section>
    </Show>
  )
}

function Archived(props: { topics: Topic[]; now: number }) {
  const [open, setOpen] = createSignal(false)
  return (
    <Show when={props.topics.length > 0}>
      <Collapsible bind={[open, setOpen]} class="flex flex-col gap-2">
        <CollapsibleTrigger
          aria-label={`Archived topics (${props.topics.length})`}
          class="group/archived section-label flex w-fit items-center gap-1 rounded-sm text-muted-foreground/70 hover:text-muted-foreground"
        >
          archived · {props.topics.length}
          <ChevronRight
            aria-hidden="true"
            class="size-3 transition-transform group-data-open/archived:rotate-90"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul class="flex flex-col opacity-70">
            <For each={props.topics} keyed={(topic) => topic.id}>
              {(topic) => <TopicRow now={props.now} topic={topic()} />}
            </For>
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

function TopicRow(props: { topic: Topic; now: number }) {
  const [, setOpen] = useOpenTopic()
  const conversations = useConversationsById()
  const busy = () => conversations().get(props.topic.thread)?.busy
  const week = () => !props.topic.archived && movedThisWeek(props.topic, props.now)
  const was = () => previousKind(props.topic)
  return (
    <li data-topic={props.topic.id}>
      <Button
        aria-label={`Open topic ${props.topic.name}`}
        class="flex h-auto w-full min-w-0 flex-col items-stretch gap-0.5 rounded-md px-2 py-2 text-left font-normal whitespace-normal hover:bg-muted/50 focus-visible:ring-1"
        onClick={() => setOpen(props.topic.id)}
        size={null}
        variant={null}
      >
        <span class="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            class={cn('size-1.5 shrink-0 rounded-full', week() ? 'bg-brand' : 'bg-transparent')}
            data-moved-this-week={week() ? '' : undefined}
            title={week() ? 'Moved this week' : undefined}
          />
          <span class="min-w-0 truncate text-[0.8125rem] font-medium">{props.topic.name}</span>
          <Show when={was()}>{(from) => <KindChange from={from()} to={props.topic.kind} />}</Show>
          <span class="ml-auto flex shrink-0 items-center gap-2 pl-2 font-mono text-[0.625rem] text-muted-foreground">
            <Show when={busy()}>
              <Shimmer>working</Shimmer>
            </Show>
            <time datetime={new Date(props.topic.movedAt).toISOString()}>
              {formatAgo(props.topic.movedAt, props.now, { ago: true })}
            </time>
          </span>
        </span>
        <span class="truncate pl-3.5 text-[0.75rem] text-muted-foreground">
          {props.topic.summary ?? `#${props.topic.thread} · no summary yet`}
        </span>
      </Button>
    </li>
  )
}

function NewTopic(props: { kinds: readonly string[] }) {
  const [open, setOpen] = createSignal(false)
  const [, setOpenTopic] = useOpenTopic()
  const [name, setName] = createSignal('')
  const [picked, setPicked] = createSignal('feature')
  const [typed, setTyped] = createSignal('')
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const kind = () => chosenKind(picked(), typed())
  const create = async () => {
    const chosen = kind()
    if (!name().trim() || !chosen || pending()) return
    const who = writerNow()
    setPending(true)
    setError(undefined)
    await api
      .action(CreateAction, { name: name().trim(), kind: chosen }, { conversationId: ROOT })
      .then(
        ({ id }) =>
          writingAs(who, () => {
            setName('')
            setTyped('')
            setOpen(false)
            setOpenTopic(id)
          }),
        (cause: unknown) => setError(errorMessage(cause)),
      )
    setPending(false)
  }
  return (
    <Popover onOpenChange={setOpen} open={open()}>
      <PopoverTrigger
        aria-label="New topic"
        class="flex h-7 shrink-0 items-center gap-1 rounded-md border border-border/70 px-2 font-mono text-[0.6875rem] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-open:bg-muted data-open:text-foreground"
      >
        <Plus aria-hidden="true" class="size-3" />
        New topic
      </PopoverTrigger>
      <PopoverContent align="end" class="w-80 p-3">
        <Form class="flex flex-col gap-3">
          <Input
            aria-label="Topic name"
            class="font-sans text-[0.8125rem]"
            disabled={pending()}
            maxlength={60}
            onValueChange={setName}
            placeholder="Name, e.g. Work fold"
            value={name()}
          />
          <KindPicker kinds={props.kinds} picked={[picked, setPicked]} typed={[typed, setTyped]} />
          <p class="font-mono text-[0.625rem] leading-snug text-muted-foreground/70">
            Starts a thread of @ultimate that knows this topic.
          </p>
          <Button
            disabled={!name().trim() || !kind() || pending()}
            onClick={create}
            size="sm"
            type="submit"
          >
            Create topic
          </Button>
          <p role="alert" class="font-mono text-[0.6875rem] break-words text-error empty:hidden">
            {error()}
          </p>
        </Form>
      </PopoverContent>
    </Popover>
  )
}
