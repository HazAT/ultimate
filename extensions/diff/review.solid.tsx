import type { ConversationId } from '@earendil-works/pi-durable'
import { ArrowRight, FileDiff, MessageSquare, Pencil, Trash2 } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { Fold, api, errorMessage, useUiState, writingAs } from '@/sdk/solid'
import type { JsonValue, SolidEntryProps } from '@/sdk/solid'
import { EditorLink, useEditorHref } from '../coding-tools/ui.solid.tsx'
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
      class="min-w-0 truncate font-mono text-[11px] text-muted-foreground"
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
    <Form class="m-1.5 max-w-2xl font-sans" data-review-composer={location(props.line)}>
      <Textarea
        aria-label={`Comment on ${location(props.line)}`}
        autofocus
        autoResize
        class="max-h-48 min-h-14 text-[12.5px]"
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
          <p class="min-w-0 font-mono text-[10.5px] text-error" role="alert">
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
      class="group/draft m-1.5 max-w-2xl rounded-md border border-border/70 border-l-2 border-l-brand/50 bg-muted/30 font-sans"
      data-review-draft={location(props.draft)}
    >
      <div class="flex items-center gap-1.5 px-2.5 pt-1">
        <MessageSquare class="size-3 shrink-0 text-brand/80" />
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
      <p class="px-2.5 pt-0.5 pb-1.5 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">
        {props.draft.text}
      </p>
    </div>
  )
}

function Quote(props: { comment: ReviewComment }) {
  return (
    <pre
      class={[
        'max-h-24 overflow-auto rounded border border-border/50 bg-terminal px-2 py-0.5 font-mono text-[11px] leading-[1.55] whitespace-pre',
        props.comment.side === 'old' ? 'text-diff-del' : 'text-diff-add',
      ]}
    >
      {props.comment.quote || ' '}
    </pre>
  )
}

function CommentPath(props: {
  comment: ReviewComment
  href?: (path: string, line?: number) => string | undefined
}) {
  return (
    <p class="flex min-w-0 items-center gap-1.5 font-mono text-[11px]">
      <span class="min-w-0 truncate text-foreground/85" title={location(props.comment)}>
        {location(props.comment)}
      </span>
      <span class="shrink-0 text-muted-foreground/60">{sideName(props.comment.side)}</span>
      <EditorLink
        class="size-4"
        href={
          props.comment.side === 'new'
            ? props.href?.(props.comment.path, props.comment.line)
            : undefined
        }
        path={location(props.comment)}
      />
    </p>
  )
}

export function PreparedReview(props: {
  id: ConversationId
  drafts: Drafts
  update: (change: (drafts: Drafts) => Drafts) => boolean
  onClose: () => void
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
    setFailure(undefined)
    const close = props.onClose
    const update = props.update
    try {
      await api.action(SendReviewAction, {
        conversation: props.id,
        note: props.drafts.note,
        comments: props.drafts.comments.map(({ path, side, line, quote, text }) => ({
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
    }
    writingAs(source, () => {
      update(() => empty)
      close()
    })
  }
  return (
    <Form
      class="mx-3 mb-2 overflow-hidden rounded-lg border border-border/70 border-l-2 border-l-brand/50 bg-secondary/40"
      data-review-prepared
    >
      <header class="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
        <FileDiff class="size-3.5 shrink-0 text-brand" />
        <span class="min-w-0 truncate">
          Review · {commentCount(count())} to #{props.id}
        </span>
      </header>
      <ol class="max-h-[50vh] divide-y divide-border/60 overflow-y-auto">
        <For each={props.drafts.comments} keyed={(draft) => draft.id}>
          {(draft) => (
            <li class="space-y-1 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1">
                <CommentPath comment={draft()} />
                <Button
                  aria-label={`Delete the comment on ${location(draft())}`}
                  class="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-error"
                  data-agent-confirm="Deletes this review comment."
                  onClick={() => removeComment(draft().id)}
                  size={null}
                  variant={null}
                >
                  <Trash2 class="size-3" />
                </Button>
              </div>
              <Quote comment={draft()} />
              <Textarea
                aria-label={`Comment on ${location(draft())}`}
                autoResize
                class="max-h-40 text-[12.5px]"
                onValueChange={(text: string) => setComment(draft().id, text)}
                value={draft().text}
              />
            </li>
          )}
        </For>
      </ol>
      <div class="space-y-2 border-t border-border/60 px-3 py-2">
        <Textarea
          aria-label="Overall note"
          autoResize
          class="max-h-32 text-[12.5px]"
          onValueChange={(note: string) => props.update((all) => ({ ...all, note }))}
          placeholder="An overall note (optional)"
          value={props.drafts.note}
        />
        <Show when={failure()}>
          <p class="font-mono text-[11px] break-words text-error" role="alert">
            Not sent: {failure()}
          </p>
        </Show>
        <div class="flex items-center justify-end gap-1.5">
          <Button onClick={() => props.onClose()} size="xs" variant="ghost">
            Keep editing
          </Button>
          <Button
            disabled={
              count() > limits.comments || props.drafts.comments.some((each) => !each.text.trim())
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
  return (
    <Show when={reviewOf(props.entry.data)} fallback={props.core}>
      {(review) => (
        <div class="mt-3 flex justify-end first:mt-0" data-review-card={props.entry.id}>
          <Fold
            always
            card={props.entry.id}
            label={`Toggle review #${props.entry.id}`}
            summary={
              <>
                <FileDiff class="size-3 shrink-0 text-brand" />
                Review · {commentCount(review().comments.length)}
              </>
            }
          >
            <section class="w-full max-w-2xl min-w-0 overflow-hidden rounded-lg border border-border/70 border-l-2 border-l-brand/50 bg-secondary/40">
              <Show when={review().note}>
                <p class="border-b border-border/60 px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap">
                  {review().note}
                </p>
              </Show>
              <ol class="divide-y divide-border/60">
                <For each={review().comments}>
                  {(comment) => (
                    <li class="space-y-1 px-3 py-2">
                      <CommentPath comment={comment} href={href} />
                      <Quote comment={comment} />
                      <p class="text-[13px] leading-relaxed break-words whitespace-pre-wrap">
                        {comment.text}
                      </p>
                    </li>
                  )}
                </For>
              </ol>
            </section>
          </Fold>
        </div>
      )}
    </Show>
  )
}
