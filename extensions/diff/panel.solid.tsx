import type { ConversationId } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import { For, Show, createEffect, createMemo } from 'solid-js'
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
import { Diff, EditorLink, parsePatch, useEditorHref } from '../coding-tools/ui.solid.tsx'
import { useWorkspaceIndex } from '../workspaces/ui.solid.tsx'
import { useBranchDiffReadAgainOnWorktreeChanges, useFileToReveal } from './changes.solid.tsx'
import { IMAGE_TYPES } from './image-types.shared.ts'
import { DiffImageAction } from './refs.ts'
import type { BranchDiff, DiffFile } from './refs.ts'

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

const totalsOf = (files: readonly DiffFile[]) =>
  files.reduce(
    (sum, file) => ({
      additions: sum.additions + file.additions,
      deletions: sum.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  )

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
      <Counts {...totalsOf(files())} class="text-[10.5px]" />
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
      <figcaption class="font-mono text-[10px] text-muted-foreground/70">{props.side}</figcaption>
      <Show
        when={image.data()}
        fallback={
          <p class="font-mono text-[10.5px] text-muted-foreground/70">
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

export function useBranchHref(id: () => ConversationId) {
  const index = useWorkspaceIndex()
  return useEditorHref(() => {
    const workspace = index().items[id()]
    return workspace?.state === 'ready' ? workspace.path : workspace?.source
  })
}

function FileRow(props: {
  id: ConversationId
  diff: BranchDiff
  file: DiffFile
  open: boolean
  onOpen: (open: boolean) => void
  ref: (element: HTMLElement) => void
}) {
  const rows = createMemo(() =>
    props.open && props.file.patch ? parsePatch(props.file.patch) : [],
  )
  const href = useBranchHref(() => props.id)
  const link = (line?: number) =>
    props.file.status === 'deleted' ? undefined : href(props.file.path, line)
  return (
    <li data-diff-file={props.file.path} ref={props.ref}>
      <Collapsible bind={[() => props.open, props.onOpen]}>
        <div class="flex items-center pr-1.5">
          <CollapsibleTrigger
            aria-label={`Diff of ${props.file.path}`}
            class="group/file flex w-full min-w-0 items-center gap-1.5 px-3 py-1 text-left font-mono text-[11.5px] outline-none hover:bg-sidebar-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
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
              <span class="shrink-0 text-[10px] text-diff-add">new</span>
            </Show>
            <Counts additions={props.file.additions} deletions={props.file.deletions} />
          </CollapsibleTrigger>
          <EditorLink class="size-5" href={link()} path={props.file.path} />
        </div>
        <CollapsibleContent>
          <Show when={props.file.oldPath}>
            {(from) => (
              <p class="truncate px-3 pb-1 pl-[30px] font-mono text-[10.5px] text-muted-foreground">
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
                  <p class="px-3 pb-1.5 pl-[30px] font-mono text-[10.5px] text-muted-foreground/70">
                    {notShown(props.file) ?? 'no line changes'}
                  </p>
                }
              >
                <Pictures diff={props.diff} file={props.file} id={props.id} />
              </Show>
            }
          >
            <Diff class="mb-1 border-y border-border/60 text-[11px]" link={link} rows={rows()} />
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
  return (
    <>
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
          <p class="px-3 py-1 font-mono text-[11.5px] text-muted-foreground/70">no changes yet</p>
        }
      >
        <ul class="flex flex-col">
          <For each={props.diff.files} keyed={(file) => file.path}>
            {(file) => (
              <FileRow
                diff={props.diff}
                file={file()}
                id={props.id}
                open={own().includes(file().path)}
                onOpen={(open) => setOpen(file().path, open)}
                ref={(element) => rows.set(file().path, element)}
              />
            )}
          </For>
        </ul>
        <Show when={props.diff.truncated}>
          <p class="px-3 pt-1 font-mono text-[10.5px] text-muted-foreground/70">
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
          <p class="px-3 pb-1 font-mono text-[11.5px] text-destructive" role="alert">
            {diff.data() ? 'Could not refresh: ' : ''}
            {errorMessage(error())}
          </p>
        )}
      </Show>
      <Show
        when={diff.data()}
        fallback={
          <Show when={!diff.error()}>
            <p class="px-3 py-1 font-mono text-[11.5px] text-muted-foreground/70">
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
