/** Diff in the browser: a branch conversation's changes. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/** One changed file, with its unified `patch` unless it is `binary`, `tooLarge`, `typeChanged` or `symlink`. */
export type DiffFile = {
  /** The path after the change; the old path for a deleted file. */
  path: string
  /** The path before a rename or copy. */
  oldPath?: string
  status: 'added' | 'deleted' | 'modified' | 'renamed' | 'copied'
  additions: number
  deletions: number
  patch?: string
  binary?: boolean
  /** Its patch was over the per-file cap, or past the whole diff's cap: listed without its patch. */
  tooLarge?: boolean
  /** It became a symlink or stopped being one (Git's `T`): listed without its patch. */
  typeChanged?: boolean
  /** A new symlink whose path or target cannot be written as a plain patch line: listed without its patch. */
  symlink?: boolean
}

/**
 * A branch's changes: `working` while its worktree is ready (its target's merge base to the work tree, commits,
 * uncommitted and untracked files together), `landed` after it landed (its latest landing's range).
 */
export type BranchDiff = {
  state: 'working' | 'landed'
  target: string
  base: string
  /** The landed tip; absent while working, as the diff runs to the work tree. */
  head?: string
  files: DiffFile[]
  /** The diff was bigger than the whole cap: later files are listed without patches. */
  truncated?: true
}

/** `{ conversation }` → that conversation's branch diff, or null when it has no worktree or its worktree went without landing. */
export const BranchDiffAction = actionRef<{ conversation: ConversationId }, BranchDiff | null>(
  'diff',
  'branch',
)

/**
 * `{ conversation, path, rev? }` → that branch's image at `path` as a data URL: at commit `rev`, or in its worktree
 * without one. Only image extensions up to 5 MB; null when the file is not there.
 */
export const DiffImageAction = actionRef<
  { conversation: ConversationId; path: string; rev?: string },
  string | null
>('diff', 'image')

/** A line comment on a branch's diff: the line's `side` and number, the line as it read (`quote`), and the comment. */
export type ReviewComment = {
  path: string
  side: 'old' | 'new'
  line: number
  quote: string
  text: string
}

/** A review sent to a branch: its line comments and an optional overall note. */
export type Review = { comments: ReviewComment[]; note?: string }

/**
 * `{ conversation, comments, note? }` → sends a person's line comments on that branch's diff to it as their own input
 * (a `pi.user` entry whose data carries `review`), steering it when busy. Refused for agents.
 */
export const SendReviewAction = actionRef<
  { conversation: ConversationId } & Review,
  { conversation: ConversationId }
>('diff', 'review')
