import { ArrowLeft, ChevronRight, Pencil, RefreshCw } from '@lucide/solid'
import { createSignal, Show, untrack } from 'solid-js'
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
  column,
  Composer,
  ConversationTranscript,
  errorMessage,
  formatAgo,
  Header,
  ROOT,
  ScopedConversation,
  useDocOf,
  useExtensionUiState,
  showSurface,
  switchConversation,
  useNow,
  writingAs,
} from '@/sdk/solid'
import { previousKind } from './board.web.ts'
import { accentOf } from './area.solid.tsx'
import { talkToUltimate } from '../subagents/ui.solid.tsx'
import { CatchUpSections } from './entries.solid.tsx'
import { chosenKind, KindChange, KindIcon, KindPicker } from './kind.solid.tsx'
import { RefreshAction, TopicsDoc, UpdateAction } from './refs.ts'
import type { Topic } from './refs.ts'

const backToUltimate = (who: string) =>
  writingAs(who, () => talkToUltimate({ showSurface, switchConversation }))

export function TopicPage(props: { topic: Topic; onBack: () => void }) {
  const now = useNow(60_000)
  const was = () => previousKind(props.topic)
  return (
    <>
      <Header>
        <Button
          aria-label="Back to @ultimate"
          class="flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={(_, { source }) => backToUltimate(source)}
          size={null}
          title="Back to @ultimate, who routes to every area"
          variant={null}
        >
          <ArrowLeft aria-hidden="true" class="size-3.5" />
          @ultimate
        </Button>
        <span aria-hidden="true" class="text-muted-foreground/40 max-sm:hidden">
          /
        </span>
        <Button
          aria-label="Back to the areas board"
          class="h-7 shrink-0 rounded-md px-1 font-mono text-[0.6875rem] font-normal text-muted-foreground/70 hover:bg-muted hover:text-foreground max-sm:hidden"
          onClick={() => props.onBack()}
          size={null}
          variant={null}
        >
          areas
        </Button>
        <span aria-hidden="true" class="text-muted-foreground/40 max-sm:hidden">
          /
        </span>
        <span
          class={cn(
            'min-w-0 shrink truncate text-[0.8125rem] font-medium max-sm:hidden',
            accentOf(props.topic, '').text,
          )}
          data-topic-title
        >
          {props.topic.name}
        </span>
        <span
          class="flex shrink-0 items-center gap-1 font-mono text-[0.625rem] text-muted-foreground"
          title={props.topic.kind}
        >
          <KindIcon kind={props.topic.kind} />
          <span class="max-sm:hidden">
            <Show when={was()} fallback={props.topic.kind}>
              {(from) => <KindChange from={from()} to={props.topic.kind} />}
            </Show>
          </span>
        </span>
        <EditTopic topic={props.topic} />
      </Header>
      <ScopedConversation id={props.topic.thread}>
        <div class="relative flex min-h-0 min-w-0 flex-1 flex-col" data-topic-page={props.topic.id}>
          <Brief now={now()} topic={props.topic} />
          <ConversationTranscript />
          <Composer />
        </div>
      </ScopedConversation>
    </>
  )
}

function Brief(props: { topic: Topic; now: number }) {
  const [open, setOpen] = useExtensionUiState<boolean>('brief', true)
  const note = () => props.topic.catchUp
  return (
    <section
      aria-label={`About ${props.topic.name}`}
      class="shrink-0 border-b border-border/60 bg-muted/15"
      data-topic-brief
    >
      <div class={cn(column(), 'flex flex-col gap-2 py-3')}>
        <h1 class="flex min-w-0 items-center gap-1.5 text-[0.875rem] font-semibold sm:hidden">
          <span class={cn('min-w-0 truncate', accentOf(props.topic, '').text)}>
            {props.topic.name}
          </span>
          <span class="shrink-0 font-mono text-[0.625rem] font-normal text-muted-foreground">
            <Show when={previousKind(props.topic)} fallback={props.topic.kind}>
              {(from) => <KindChange from={from()} to={props.topic.kind} />}
            </Show>
          </span>
        </h1>
        <div class="flex min-w-0 items-start gap-2">
          <p class="min-w-0 flex-1 text-[0.875rem] leading-relaxed text-foreground/90 max-sm:line-clamp-3 max-sm:text-[0.8125rem]">
            <Show
              when={props.topic.summary}
              fallback={
                <span class="text-muted-foreground">
                  No summary yet: it is written after the area first answers.
                </span>
              }
            >
              {props.topic.summary}
            </Show>
          </p>
          <Refresh topic={props.topic} />
        </div>
        <Show when={note()}>
          {(catchUp) => (
            <Collapsible bind={[open, setOpen]} class="min-w-0">
              <CollapsibleTrigger
                aria-label={`Catch-up note for ${props.topic.name}`}
                class="group/brief flex items-center gap-1.5 rounded-sm font-mono text-[0.6563rem] text-muted-foreground/80 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              >
                <ChevronRight
                  aria-hidden="true"
                  class="size-3 transition-transform group-data-open/brief:rotate-90"
                />
                catch-up
                <span class="text-muted-foreground/50">
                  · written {formatAgo(catchUp().at, props.now, { ago: true })}
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CatchUpSections
                  class="mt-2 max-h-[30vh] overflow-y-auto pr-1 max-sm:max-h-[22vh]"
                  note={catchUp()}
                />
              </CollapsibleContent>
            </Collapsible>
          )}
        </Show>
      </div>
    </section>
  )
}

function Refresh(props: { topic: Topic }) {
  const [queued, setQueued] = createSignal(false)
  return (
    <Button
      aria-label={`Refresh the summary of ${props.topic.name}`}
      class="size-6 shrink-0 text-muted-foreground/70 hover:text-foreground"
      disabled={queued()}
      onClick={() =>
        api
          .action(RefreshAction, { id: props.topic.id }, { conversationId: ROOT })
          .then(() => setQueued(true))
      }
      size="icon-xs"
      title={
        queued()
          ? 'Refresh queued: the summary and catch-up note update when it is done'
          : 'Rewrite the summary and catch-up note now'
      }
      variant="ghost"
    >
      <RefreshCw class={cn('size-3', queued() && 'opacity-50')} />
    </Button>
  )
}

function EditTopic(props: { topic: Topic }) {
  const [open, setOpen] = createSignal(false)
  return (
    <Popover onOpenChange={setOpen} open={open()}>
      <PopoverTrigger
        aria-label={`Edit area ${props.topic.name}`}
        class="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground data-open:bg-muted data-open:text-foreground"
        title="Rename, change kind or archive"
      >
        <Pencil aria-hidden="true" class="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" class="w-80 p-3">
        <Show when={open()}>
          <EditForm close={() => setOpen(false)} topic={props.topic} />
        </Show>
      </PopoverContent>
    </Popover>
  )
}

function EditForm(props: { topic: Topic; close: () => void }) {
  const state = useDocOf(() => ROOT, TopicsDoc)
  const initial = untrack(() => ({ name: props.topic.name, kind: props.topic.kind }))
  const [name, setName] = createSignal(initial.name)
  const [picked, setPicked] = createSignal(initial.kind)
  const [typed, setTyped] = createSignal('')
  const [error, setError] = createSignal<string>()
  const kind = () => chosenKind(picked(), typed())
  const changes = () => {
    const next: { name?: string; kind?: string } = {}
    if (name().trim() && name().trim() !== props.topic.name) next.name = name().trim()
    if (kind() && kind() !== props.topic.kind) next.kind = kind()
    return next
  }
  const update = (args: { name?: string; kind?: string; archived?: boolean }) =>
    api.action(UpdateAction, { id: props.topic.id, ...args }, { conversationId: ROOT }).then(
      () => props.close(),
      (cause: unknown) => setError(errorMessage(cause)),
    )
  return (
    <Form class="flex flex-col gap-3">
      <Input
        aria-label="Area name"
        class="font-sans text-[0.8125rem]"
        maxlength={60}
        onValueChange={setName}
        value={name()}
      />
      <KindPicker
        kinds={state()?.kinds ?? []}
        picked={[picked, setPicked]}
        typed={[typed, setTyped]}
      />
      <div class="flex items-center gap-2">
        <Button
          class="text-muted-foreground"
          onClick={() => update({ archived: !props.topic.archived })}
          size="sm"
          variant="ghost"
        >
          {props.topic.archived ? 'Unarchive' : 'Archive'}
        </Button>
        <Button
          class="ml-auto"
          disabled={Object.keys(changes()).length === 0 || (picked() !== initial.kind && !kind())}
          onClick={() => update(changes())}
          size="sm"
          type="submit"
        >
          Save changes
        </Button>
      </div>
      <p role="alert" class="font-mono text-[0.6875rem] break-words text-error empty:hidden">
        {error()}
      </p>
    </Form>
  )
}
