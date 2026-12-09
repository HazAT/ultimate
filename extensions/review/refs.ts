/** Review in the browser: the local diff of a spec. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/**
 * What to review, as text: `uncommitted` (the work tree against `HEAD`, untracked files included; `uncommitted:<id>`
 * in conversation `id`'s worktree), a commit (`<sha>`
 * or any ref naming one), a range `<a>...<b>` (what `b` changed since it forked from `a`, as a landing's
 * `<base>...<sha>`), or `branch:<name>` (the branch against the target branch it lands on).
 */
export type ReviewKind = 'uncommitted' | 'commit' | 'range' | 'branch'

/** One changed file. Its hunks are in the diff's `patch` unless it is `binary`, `tooLarge`, `typeChanged` or `symlink`. */
export type ReviewFile = {
  /** The path after the change; the old path for a deleted file. */
  path: string
  /** The path before a rename or copy. */
  oldPath?: string
  status: 'added' | 'deleted' | 'modified' | 'renamed' | 'copied'
  additions: number
  deletions: number
  binary?: boolean
  /** Its patch was over the per-file cap, or past the whole diff's cap: listed, its hunks left out. */
  tooLarge?: boolean
  /** It became a symlink or stopped being one (Git's `T`): listed, its hunks left out. */
  typeChanged?: boolean
  /** A new symlink whose path or target cannot be written as a plain patch line: listed, its hunks left out. */
  symlink?: boolean
}

export type ReviewDiff = {
  /** The spec shown: as asked, or where a gone `branch:<name>` moved (its landing's range, else `uncommitted`). */
  spec: string
  kind: ReviewKind
  /** One line naming what is shown: `Uncommitted changes`, a commit's subject, `main...feature`. */
  title: string
  /** The full shas compared, where there are two commits: the merge base (or parent) and the tip. */
  base?: string
  head?: string
  /** `git diff` output of every file that fits, for `parsePatchFiles` of `@pierre/diffs`. */
  patch: string
  files: ReviewFile[]
  /** The diff was bigger than the whole cap: later files are listed without hunks. */
  truncated?: boolean
  /** The checkout is no Git repository: `files` and `patch` are empty. */
  noRepository?: true
}

/**
 * `{ spec, conversation? }` → the diff of `spec` in conversation `conversation`'s checkout (its ready worktree, its
 * repository, its cwd), or in the project's checkout with no conversation. A `branch:<name>` whose ref is gone shows its
 * latest landing, else `uncommitted`, and says so in `spec`. A checkout that is no Git repository answers with
 * `noRepository` and nothing to show. Throws on a spec or ref Git does not know as a commit, and on any part starting
 * with `-`.
 */
export const DiffAction = actionRef<{ spec: string; conversation?: ConversationId }, ReviewDiff>(
  'review',
  'diff',
)
