import type { ConversationId } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { ZoomImage } from '@/components/image-viewer.solid.tsx'
import {
  ROOT,
  cn,
  errorMessage,
  plural,
  useAction,
  useConversationId,
  useExtensionUiState,
} from '@/sdk/solid'
import { Diff, EditorLink, parsePatch } from '../coding-tools/ui.solid.tsx'
import { useBranchDiffReadAgainOnWorktreeChanges, useFileToReveal } from './changes.solid.tsx'
import { IMAGE_TYPES } from './image-types.shared.ts'
import { DiffImageAction } from './refs.ts'
import type { BranchDiff, DiffFile } from './refs.ts'
import {
  CommentBox,
  DraftCard,
  PreparedReview,
  sameLine,
  useBranchHref,
  useReviewDrafts,
} from './review.solid.tsx'
import type { Draft, Line } from './review.solid.tsx'
import { commentCount, limits } from './review.shared.ts'
import { sectionsOf, totalsOf } from './sections.shared.ts'
import type { DiffRow } from '../coding-tools/diff.web.ts'

type Commenting = {
  drafts: () => readonly Draft[]
  editing: () => (Line & { id?: string }) | undefined
  setEditing: (line: (Line & { id?: string }) | undefined) => void
  save: (line: Line, quote: string, text: string, id?: string) => boolean
  remove: (id: string) => void
}

const lineOf = (path: string, row: DiffRow): Line =>
  row.type === 'del' ? { path, side: 'old', line: row.old! } : { path, side: 'new', line: row.new! }

const short = (sha: string) => sha.slice(0, 7)
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

export function Counts(props: { additions: number; deletions: number; class?: string }) {
  return (
    <span class={cn('shrink-0 font-mono tabular-nums', props.class)}>
      <span class="text-diff-add">+{props.additions}</span>{' '}
      <span class="text-diff-del">−{props.deletions}</span>
    </span>
  )
}

export function DiffBadge() {
  const shown = useConversationId()
  return (
    <Show when={shown()} keyed>
      {(id) => <ShownBadge id={id} />}
    </Show>
  )
}

function ShownBadge(props: { id: ConversationId }) {
  const diff = useBranchDiffReadAgainOnWorktreeChanges(() => props.id)
  const files = () => diff.data()?.files ?? []
  return (
    <Show when={files().length}>
      <Counts {...totalsOf(files())} class="text-[0.6563rem]" />
    </Show>
  )
}

const notShown = (file: DiffFile) =>
  file.binary
    ? 'binary'
    : file.tooLarge
      ? 'too large to show'
      : file.typeChanged
        ? 'became or stopped being a symlink'
        : file.symlink
          ? 'symlink'
          : undefined

const isImage = (file: DiffFile) =>
  file.binary && file.path.slice(file.path.lastIndexOf('.')).toLowerCase() in IMAGE_TYPES

function Picture(props: {
  id: ConversationId
  path: string
  rev?: string
  side: 'before' | 'after'
}) {
  const image = useAction(
    DiffImageAction,
    () => ({ conversation: props.id, path: props.path, ...(props.rev && { rev: props.rev }) }),
    { conversation: ROOT },
  )
  const name = () => `${fileName(props.path)} (${props.side})`
  return (
    <figure class="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption class="font-mono text-[0.625rem] text-muted-foreground/70">
        {props.side}
      </figcaption>
      <Show
        when={image.data()}
        fallback={
          <p class="font-mono text-[0.6563rem] text-muted-foreground/70">
            {image.error() ? errorMessage(image.error()) : image.loading() ? 'loading…' : 'missing'}
          </p>
        }
      >
        {(src) => (
          <ZoomImage
            class="block w-fit max-w-full"
            image={{ src: src(), name: name() }}
            label={`Zoom ${name()}`}
          >
            <img
              alt=""
              class="max-h-40 max-w-full rounded-sm border border-border/60 bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:12px_12px] object-contain"
              src={src()}
            />
          </ZoomImage>
        )}
      </Show>
    </figure>
  )
}

function Pictures(props: { id: ConversationId; diff: BranchDiff; file: DiffFile }) {
  return (
    <div class="flex gap-3 px-3 pb-2 pl-[30px]" data-image-group="">
      <Show when={props.file.status !== 'added'}>
        <Picture
          id={props.id}
          path={props.file.oldPath ?? props.file.path}
          rev={props.diff.base}
          side="before"
        />
      </Show>
      <Show when={props.file.status !== 'deleted'}>
        <Picture id={props.id} path={props.file.path} rev={props.diff.head} side="after" />
      </Show>
    </div>
  )
}

function FileRow(props: {
  id: ConversationId
  diff: BranchDiff
  file: DiffFile
  open: boolean
  onOpen: (open: boolean) => void
  ref: (element: HTMLElement) => void
  commenting?: Commenting
}) {
  const rows = createMemo(() =>
    props.open && props.file.patch ? parsePatch(props.file.patch) : [],
  )
  const href = useBranchHref(() => props.id)
  const link = (line?: number) =>
    props.file.status === 'deleted' ? undefined : href(props.file.path, line)
  const comment = () => {
    const commenting = props.commenting
    if (!commenting) return undefined
    const path = props.file.path
    return {
      label: (row: DiffRow) => {
        const line = lineOf(path, row)
        return `Comment on ${path}:${line.line}${line.side === 'old' ? ' (removed)' : ''}`
      },
      onComment: (row: DiffRow) => commenting.setEditing(lineOf(path, row)),
    }
  }
  const under = (row: DiffRow) => {
    const commenting = props.commenting
    if (!commenting || (row.old === undefined && row.new === undefined)) return undefined
    const line = lineOf(props.file.path, row)
    const here = commenting.drafts().filter((draft) => sameLine(draft, line))
    const editing = commenting.editing()
    const open = editing && sameLine(editing, line) ? editing : undefined
    if (!here.length && !open) return undefined
    return (
      <>
        <For each={here} keyed={(draft) => draft.id}>
          {(draft) => (
            <Show
              when={open?.id !== draft().id}
              fallback={
                <CommentBox
                  initial={draft().text}
                  line={line}
                  onCancel={() => commenting.setEditing(undefined)}
                  onSave={(text) => commenting.save(line, row.text, text, draft().id)}
                />
              }
            >
              <DraftCard
                draft={draft()}
                onDelete={() => commenting.remove(draft().id)}
                onEdit={() => commenting.setEditing({ ...line, id: draft().id })}
              />
            </Show>
          )}
        </For>
        <Show when={open && open.id === undefined}>
          <CommentBox
            line={line}
            onCancel={() => commenting.setEditing(undefined)}
            onSave={(text) => commenting.save(line, row.text, text)}
          />
        </Show>
      </>
    )
  }
  return (
    <li data-diff-file={props.file.path} ref={props.ref}>
      <Collapsible bind={[() => props.open, props.onOpen]}>
        <div class="flex items-center pr-1.5">
          <CollapsibleTrigger
            aria-label={`Diff of ${props.file.path}`}
            class="group/file flex w-full min-w-0 items-center gap-1.5 px-3 py-1 text-left font-mono text-[0.7188rem] outline-none hover:bg-sidebar-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <ChevronRight class="size-3 shrink-0 text-muted-foreground transition-transform group-data-open/file:rotate-90" />
            <span class="flex min-w-0 flex-1" title={props.file.path}>
              <span class="min-w-0 truncate text-muted-foreground/70">
                {folder(props.file.path)}
              </span>
              <span
                class={cn(
                  'shrink-0',
                  props.file.status === 'deleted' && 'text-muted-foreground line-through',
                )}
              >
                {fileName(props.file.path)}
              </span>
            </span>
            <Show when={props.file.status === 'added'}>
              <span class="shrink-0 text-[0.625rem] text-diff-add">new</span>
            </Show>
            <Counts additions={props.file.additions} deletions={props.file.deletions} />
          </CollapsibleTrigger>
          <EditorLink class="size-5" href={link()} path={props.file.path} />
        </div>
        <CollapsibleContent>
          <Show when={props.file.oldPath}>
            {(from) => (
              <p class="truncate px-3 pb-1 pl-[30px] font-mono text-[0.6563rem] text-muted-foreground">
                {props.file.status} from {from()}
              </p>
            )}
          </Show>
          <Show
            when={rows().length}
            fallback={
              <Show
                when={props.open && isImage(props.file)}
                fallback={
                  <p class="px-3 pb-1.5 pl-[30px] font-mono text-[0.6563rem] text-muted-foreground/70">
                    {notShown(props.file) ?? 'no line changes'}
                  </p>
                }
              >
                <Pictures diff={props.diff} file={props.file} id={props.id} />
              </Show>
            }
          >
            <Diff
              class="mb-1 border-y border-border/60 text-[0.6875rem]"
              comment={comment()}
              link={link}
              rows={rows()}
              under={under}
            />
          </Show>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

function Files(props: { id: ConversationId; diff: BranchDiff }) {
  const [opened, setOpened] = useExtensionUiState<Record<string, string[]>>('open', {})
  const [focus, setFocus] = useFileToReveal()
  const rows = new Map<string, HTMLElement>()
  const own = () => opened()[props.id] ?? []
  const setOpen = (path: string, open: boolean) =>
    setOpened({
      ...opened(),
      [props.id]: open
        ? [...own().filter((each) => each !== path), path]
        : own().filter((each) => each !== path),
    })
  createEffect(
    () => {
      const wanted = focus()
      return wanted?.conversation === props.id &&
        props.diff.files.some((file) => file.path === wanted.path)
        ? wanted.path
        : undefined
    },
    (path) => {
      if (path === undefined) return
      if (!own().includes(path)) setOpen(path, true)
      setFocus(null)
      queueMicrotask(() => rows.get(path)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    },
  )
  const totals = createMemo(() => totalsOf(props.diff.files))
  const sections = createMemo(() => sectionsOf(props.diff.files))
  const [drafts, update] = useReviewDrafts(() => props.id)
  const [editing, setEditing] = createSignal<Line & { id?: string }>()
  const [preparing, setPreparing] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const count = () => drafts().comments.length
  const working = () => props.diff.state === 'working'
  const commenting: Commenting = {
    drafts: () => drafts().comments,
    editing,
    setEditing,
    save: (line, quote, text, id) => {
      const kept = update((all) => ({
        ...all,
        comments: id
          ? all.comments.map((each) => (each.id === id ? { ...each, text } : each))
          : [
              ...all.comments,
              {
                ...line,
                quote: quote.slice(0, limits.quote),
                text,
                id: crypto.randomUUID(),
              },
            ],
      }))
      if (kept) setEditing(undefined)
      return kept
    },
    remove: (id) =>
      update((all) => ({ ...all, comments: all.comments.filter((each) => each.id !== id) })),
  }
  return (
    <>
      <Show when={working() && count()}>
        <div class="flex items-center gap-2 px-3 pb-1.5 font-mono text-[0.6875rem]" data-review-bar>
          <span class="text-muted-foreground">{commentCount(count())}</span>
          <span class="text-muted-foreground/50">·</span>
          <Button
            aria-expanded={preparing() ? 'true' : 'false'}
            disabled={sending()}
            class="font-mono text-[0.6875rem] font-normal text-brand hover:underline"
            onClick={() => void setPreparing(!preparing())}
            size={null}
            variant={null}
          >
            Send review
          </Button>
        </div>
      </Show>
      <Show when={working() && preparing() && count()}>
        <PreparedReview
          drafts={drafts()}
          id={props.id}
          onClose={() => setPreparing(false)}
          sending={sending()}
          setSending={setSending}
          update={update}
        />
      </Show>
      <div class="flex items-center gap-2 px-3 pb-1 section-label">
        <span class="shrink-0">{props.diff.state === 'landed' ? 'Landed' : 'Changes'}</span>
        <span
          class="min-w-0 truncate text-muted-foreground/70"
          title={`${props.diff.target} ${props.diff.base}${props.diff.head ? `…${props.diff.head}` : ''}`}
        >
          {props.diff.state === 'landed'
            ? `${short(props.diff.base)}…${short(props.diff.head ?? '')}`
            : `vs ${props.diff.target}`}
        </span>
        <span class="ml-auto shrink-0 text-muted-foreground/70">
          {plural(props.diff.files.length, 'file')}
        </span>
        <Counts {...totals()} />
      </div>
      <Show
        when={props.diff.files.length}
        fallback={
          <p class="px-3 py-1 font-mono text-[0.7188rem] text-muted-foreground/70">
            no changes yet
          </p>
        }
      >
        <For each={sections()} keyed={(section) => section.label}>
          {(section) => (
            <section aria-label={section().label}>
              <Show when={sections().length > 1}>
                <h3 class="flex items-center gap-2 px-3 pt-2 pb-0.5 section-label text-foreground/80">
                  <span class="shrink-0">{section().label}</span>
                  <span class="ml-auto shrink-0 text-muted-foreground/70">
                    {plural(section().files.length, 'file')}
                  </span>
                  <Counts additions={section().additions} deletions={section().deletions} />
                </h3>
              </Show>
              <ul class="flex flex-col">
                <For each={section().files} keyed={(file) => file.path}>
                  {(file) => (
                    <FileRow
                      diff={props.diff}
                      file={file()}
                      id={props.id}
                      open={own().includes(file().path)}
                      onOpen={(open) => setOpen(file().path, open)}
                      ref={(element) => rows.set(file().path, element)}
                      commenting={working() ? commenting : undefined}
                    />
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
        <Show when={props.diff.truncated}>
          <p class="px-3 pt-1 font-mono text-[0.6563rem] text-muted-foreground/70">
            The diff is too large: later files are listed without their lines.
          </p>
        </Show>
      </Show>
    </>
  )
}

function BranchDiffView(props: { id: ConversationId }) {
  const diff = useBranchDiffReadAgainOnWorktreeChanges(() => props.id)
  return (
    <>
      <Show when={diff.error()}>
        {(error) => (
          <p class="px-3 pb-1 font-mono text-[0.7188rem] text-destructive" role="alert">
            {diff.data() ? 'Could not refresh: ' : ''}
            {errorMessage(error())}
          </p>
        )}
      </Show>
      <Show
        when={diff.data()}
        fallback={
          <Show when={!diff.error()}>
            <p class="px-3 py-1 font-mono text-[0.7188rem] text-muted-foreground/70">
              {diff.loading() ? 'reading the diff…' : 'Concluded without landing'}
            </p>
          </Show>
        }
      >
        {(shown) => <Files diff={shown()} id={props.id} />}
      </Show>
    </>
  )
}

export function DiffPanel() {
  const shown = useConversationId()
  return (
    <div class="py-2" data-diff-panel>
      <Show when={shown()} keyed>
        {(id) => <BranchDiffView id={id} />}
      </Show>
    </div>
  )
}
