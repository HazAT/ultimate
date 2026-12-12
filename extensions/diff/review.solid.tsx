import type { ConversationId } from '@earendil-works/pi-durable'
import { ArrowRight, ChevronRight, FileDiff, MessageSquare, Pencil, Trash2 } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createSignal } from 'solid-js'
import { Message } from '@/components/ai/message.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { api, errorMessage, useFold, useUiState, writingAs } from '@/sdk/solid'
import type { JsonValue, SolidEntryProps } from '@/sdk/solid'
import type { DiffRow } from '../coding-tools/diff.web.ts'
import { Diff, EditorLink, useEditorHref } from '../coding-tools/ui.solid.tsx'
import { useWorkspaceIndex } from '../workspaces/ui.solid.tsx'
import { SendReviewAction } from './refs.ts'
import type { Review, ReviewComment } from './refs.ts'
import { commentCount, limits, location } from './review.shared.ts'

export type Draft = ReviewComment & { id: string }
type Drafts = { comments: Draft[]; note: string }
export type Line = Pick<ReviewComment, 'path' | 'side' | 'line'>

const DRAFTS_BUDGET_BYTES = 64 * 1024
const empty: Drafts = { comments: [], note: '' }
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
export const sameLine = (a: Line, b: Line) =>
  a.path === b.path && a.side === b.side && a.line === b.line

export function useBranchHref(id: () => ConversationId) {
  const index = useWorkspaceIndex()
  return useEditorHref(() => {
    const workspace = index().items[id()]
    return workspace?.state === 'ready' ? workspace.path : workspace?.source
  })
}

export function useReviewDrafts(id: () => ConversationId) {
  const [stored, set] = useUiState<JsonValue>(() => `ext.diff.review:${id()}`, null)
  const drafts = () => (stored() as Drafts | null) ?? empty
  const update = (change: (drafts: Drafts) => Drafts) => {
    const before = drafts()
    const next = change(before)
    if (bytes(next) > DRAFTS_BUDGET_BYTES && bytes(next) > bytes(before)) return false
    set(next.comments.length || next.note ? next : null)
    return true
  }
  return [drafts, update] as const
}

const sideName = (side: Line['side']) => (side === 'old' ? 'removed' : 'new')

function Place(props: { line: Line }) {
  return (
    <span
      class="min-w-0 truncate font-mono text-[0.6875rem] text-muted-foreground"
      title={location(props.line)}
    >
      line {props.line.line}
      <span class="text-muted-foreground/60"> · {sideName(props.line.side)}</span>
    </span>
  )
}

export function CommentBox(props: {
  line: Line
  initial?: string
  onSave: (text: string) => boolean
  onCancel: () => void
}) {
  const [text, setText] = createSignal(props.initial ?? '')
  const [refused, setRefused] = createSignal<string>()
  const save = () => {
    const written = text().trim()
    if (!written) return
    if (written.length > limits.text) setRefused(`${written.length} / ${limits.text} characters`)
    else if (!props.onSave(written))
      setRefused('Too long to keep as a draft: shorten it, or send the review first')
  }
  return (
    <Form class="mx-3 my-2 max-w-2xl font-sans" data-review-composer={location(props.line)}>
      <Textarea
        aria-label={`Comment on ${location(props.line)}`}
        autofocus
        autoResize
        class="max-h-48 min-h-14 text-[0.7813rem]"
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          props.onCancel()
        }}
        onValueChange={setText}
        placeholder="What should change here?"
        submitShortcut="enter"
        value={text()}
      />
      <div class="flex items-center gap-2 pt-1">
        <Show when={refused()}>
          <p class="min-w-0 font-mono text-[0.6563rem] text-error" role="alert">
            {refused()}
          </p>
        </Show>
        <Button class="ml-auto" onClick={() => props.onCancel()} size="xs" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!text().trim()} onClick={save} size="xs" type="submit">
          {props.initial === undefined ? 'Comment' : 'Save'}
        </Button>
      </div>
    </Form>
  )
}

export function DraftCard(props: { draft: Draft; onEdit: () => void; onDelete: () => void }) {
  return (
    <div
      class="group/draft mx-3 my-2 max-w-2xl rounded-md border border-border/70 bg-secondary/60 font-sans"
      data-review-draft={location(props.draft)}
    >
      <div class="flex h-7 items-center gap-1.5 pr-1 pl-3">
        <MessageSquare class="size-3 shrink-0 text-brand" />
        <Place line={props.draft} />
        <span class="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/draft:opacity-100 group-hover/draft:opacity-100 pointer-coarse:opacity-100">
          <Button
            aria-label={`Edit the comment on ${location(props.draft)}`}
            class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => props.onEdit()}
            size={null}
            variant={null}
          >
            <Pencil class="size-3" />
          </Button>
          <Button
            aria-label={`Delete the comment on ${location(props.draft)}`}
            class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-error"
            data-agent-confirm="Deletes this review comment."
            onClick={() => props.onDelete()}
            size={null}
            variant={null}
          >
            <Trash2 class="size-3" />
          </Button>
        </span>
      </div>
      <p class="-mt-0.5 px-3 pb-2 text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">
        {props.draft.text}
      </p>
    </div>
  )
}

function Quote(props: { comment: ReviewComment }) {
  const rows = (): DiffRow[] => [
    props.comment.side === 'old'
      ? { type: 'del', text: props.comment.quote, old: props.comment.line }
      : { type: 'add', text: props.comment.quote, new: props.comment.line },
  ]
  return <Diff class="rounded-md border border-border/60 py-0" rows={rows()} />
}

function CommentPath(props: {
  comment: ReviewComment
  href?: (path: string, line?: number) => string | undefined
  children?: JSX.Element
}) {
  const slash = () => props.comment.path.lastIndexOf('/') + 1
  return (
    <div class="flex h-5 min-w-0 items-center gap-1 font-mono text-[0.6875rem]">
      <span
        class="flex min-w-0"
        title={`${location(props.comment)} (${sideName(props.comment.side)} line)`}
      >
        <span class="min-w-0 truncate text-muted-foreground/60">
          {props.comment.path.slice(0, slash())}
        </span>
        <span class="shrink-0 text-foreground/80">{props.comment.path.slice(slash())}</span>
        <span class="shrink-0 text-muted-foreground">:{props.comment.line}</span>
      </span>
      <EditorLink
        class="size-5"
        href={
          props.comment.side === 'new'
            ? props.href?.(props.comment.path, props.comment.line)
            : undefined
        }
        path={location(props.comment)}
      />
      {props.children}
    </div>
  )
}

const bubble = 'min-w-0 overflow-hidden rounded-lg border border-border/70 bg-secondary/60'
const heading =
  'flex h-5 min-w-0 items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground'
const section = 'space-y-2 px-3.5 py-2.5'
const divided = 'divide-y divide-border/60'

export function PreparedReview(props: {
  id: ConversationId
  drafts: Drafts
  update: (change: (drafts: Drafts) => Drafts) => boolean
  onClose: () => void
  sending: boolean
  setSending: (sending: boolean) => void
}) {
  const [failure, setFailure] = createSignal<string>()
  const count = () => props.drafts.comments.length
  const setComment = (id: string, text: string) =>
    props.update((all) => ({
      ...all,
      comments: all.comments.map((each) => (each.id === id ? { ...each, text } : each)),
    }))
  const removeComment = (id: string) =>
    props.update((all) => ({
      ...all,
      comments: all.comments.filter((each) => each.id !== id),
    }))
  const send = async (source: Parameters<typeof writingAs>[0]) => {
    if (props.sending) return
    setFailure(undefined)
    const close = props.onClose
    const update = props.update
    const setSending = props.setSending
    const sent = props.drafts
    setSending(true)
    try {
      await api.action(SendReviewAction, {
        conversation: props.id,
        note: sent.note,
        comments: sent.comments.map(({ path, side, line, quote, text }) => ({
          path,
          side,
          line,
          quote,
          text,
        })),
      })
    } catch (error) {
      setFailure(errorMessage(error))
      return
    } finally {
      setSending(false)
    }
    writingAs(source, () => {
      update((all) => ({
        note: all.note === sent.note ? '' : all.note,
        comments: all.comments.filter(
          (each) => !sent.comments.some((was) => was.id === each.id && was.text === each.text),
        ),
      }))
      close()
    })
  }
  return (
    <Form class={['mx-3 mb-2', bubble, divided]} data-review-prepared>
      <header class={[heading, 'h-auto px-3.5 py-2.5']}>
        <FileDiff class="size-3.5 shrink-0 text-brand" />
        <span class="min-w-0 truncate">
          Review for #{props.id} · {commentCount(count())}
        </span>
      </header>
      <ol class={['max-h-[50vh] overflow-y-auto', divided]}>
        <For each={props.drafts.comments} keyed={(draft) => draft.id}>
          {(draft) => (
            <li class={section}>
              <CommentPath comment={draft()}>
                <Button
                  aria-label={`Delete the comment on ${location(draft())}`}
                  class="ml-auto size-6 rounded-sm text-muted-foreground/70 hover:bg-accent hover:text-error"
                  data-agent-confirm="Deletes this review comment."
                  disabled={props.sending}
                  onClick={() => removeComment(draft().id)}
                  size={null}
                  variant={null}
                >
                  <Trash2 class="size-3" />
                </Button>
              </CommentPath>
              <Quote comment={draft()} />
              <Textarea
                aria-label={`Comment on ${location(draft())}`}
                autoResize
                disabled={props.sending}
                class="-mx-2 block max-h-40 w-[calc(100%+1rem)] resize-none border-transparent bg-transparent py-1 text-[0.8125rem] hover:border-input focus-visible:bg-background"
                onValueChange={(text: string) => setComment(draft().id, text)}
                rows={1}
                value={draft().text}
              />
            </li>
          )}
        </For>
      </ol>
      <div class={section}>
        <Textarea
          aria-label="Overall note"
          autoResize
          class="block max-h-32 resize-none text-[0.8125rem]"
          disabled={props.sending}
          onValueChange={(note: string) => props.update((all) => ({ ...all, note }))}
          placeholder="Add an overall note (optional)"
          rows={1}
          value={props.drafts.note}
        />
        <Show when={failure()}>
          <p class="font-mono text-[0.6875rem] break-words text-error" role="alert">
            Not sent: {failure()}
          </p>
        </Show>
        <div class="flex items-center justify-end gap-1.5">
          <Button
            disabled={props.sending}
            onClick={() => props.onClose()}
            size="xs"
            variant="ghost"
          >
            Keep editing
          </Button>
          <Button
            disabled={
              props.sending ||
              count() > limits.comments ||
              props.drafts.comments.some((each) => !each.text.trim())
            }
            onClick={(_, details) => send(details.source)}
            pendingAnnouncement="Sending the review"
            size="xs"
            type="submit"
          >
            Send review
            <ArrowRight />
          </Button>
        </div>
      </div>
    </Form>
  )
}

const reviewOf = (data: unknown) => (data as { review?: Review } | undefined)?.review

export function SentReview(props: SolidEntryProps) {
  const href = useBranchHref(() => props.entry.conversationId)
  const fold = useFold(
    () => props.entry.id,
    () => true,
  )
  return (
    <Show when={reviewOf(props.entry.data)} fallback={props.core}>
      {(review) => (
        <Message class="mt-3 first:mt-0" data-review-card={props.entry.id} from="user">
          <Collapsible bind={[fold.open, fold.setOpen]} class={[bubble, divided]}>
            <div class={section}>
              <CollapsibleTrigger
                aria-label={`Toggle review #${props.entry.id}`}
                class={[
                  'group/fold -mx-1 w-[calc(100%+0.5rem)] rounded-sm px-1 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
                  heading,
                ]}
              >
                <FileDiff class="size-3.5 shrink-0 text-brand" />
                <span class="min-w-0 truncate">
                  Review · {commentCount(review().comments.length)}
                </span>
                <ChevronRight class="ml-auto size-3 shrink-0 transition-transform group-data-open/fold:rotate-90" />
              </CollapsibleTrigger>
              <Show when={review().note}>
                <p class="text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">
                  {review().note}
                </p>
              </Show>
            </div>
            <Show when={fold.open()}>
              <For each={review().comments}>
                {(comment) => (
                  <div class={section}>
                    <CommentPath comment={comment} href={href} />
                    <Quote comment={comment} />
                    <p class="text-[0.875rem] leading-relaxed break-words whitespace-pre-wrap">
                      {comment.text}
                    </p>
                  </div>
                )}
              </For>
            </Show>
          </Collapsible>
        </Message>
      )}
    </Show>
  )
}
