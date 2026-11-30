The Review surface: the local Git diffs of a conversation's checkout, its files on the left and their changes on the right, rendered with `@pierre/diffs` in Ultimate's fonts and colours.

What it shows is a **spec**, read in the **checkout** of the conversation you are in: its ready worktree, else the
repository that worktree branched from, else its own folder (`cwd`), else the project's checkout. A project root that is
no repository of its own reviews the subfolder repository its conversations work in.

- `uncommitted`: the work tree against `HEAD`, untracked files included (ignored ones not). `uncommitted:<id>` is the
  same in conversation `id`'s checkout; its default recipient is `id`.
- `<sha>` (or any ref naming a commit): that commit against its first parent; a root commit against the empty tree.
- `<a>..<b>`: the exact commit-to-commit diff, comparing the trees at `a` and `b` even when they diverged.
- `<a>...<b>`: what `b` changed since it forked from `a`, as a landing's `<base>...<sha>`.
- `branch:<name>`: the branch against the target branch it lands on (its worktree's target, else the branch the
  conversation's checkout is on).

The header picks the spec (recent choices from `ranges`, or any spec typed in), sums `+N −M · K files`, switches split and
unified, and links commits and merge-base ranges to DiffsHub when `origin` is on GitHub. Exact diffs stay local: the
DiffsHub shortcut compares from the merge base. On a phone the file list is a dropdown and the
diff is unified. The diff stack is virtualized; the viewer loads with the surface, not with the app.

**Comments.** Click a line number (shift-click or drag for a range, on either side) or the gutter `+` to open an
inline composer; the range highlights as it grows, with a bar down its line numbers. **Add to review** keeps it as a
draft under its lines, which can be edited or deleted. Drafts are durable UI state (`drafts.solid.tsx`) keyed by spec and by
the conversation whose checkout the diff came from (`draftsKey`; a spec too long for a key is named by its SHA-256), so
a reload and other tabs keep them. A draft holds only its lines and text; its excerpt (at most 40 lines and 8 KB) is
read from the diff on screen when the review is sent. One spec's drafts may take 96 KB of the 256 KiB UI state: past
that the composer stays open and says it is too long to keep, and a write the server refuses shows a notice. While any are pending, a footer reads
`N comments pending · + note · Discard · Send review (N)` and the header has a **to** picker (standing agents and
recent conversations). Its default comes from `recipient`. Sending posts one `review.comments` input into that
conversation; the drafts it sent clear (ones added meanwhile stay), and the footer links to it (`Sent to #id`), or
says why it was not sent. The recipient's transcript shows a review card on the user's side (`card.solid.tsx`), each
comment's `file:line` chip opening Review there. The model reads `reviewText` (`comments.ts`):
`Review of \`<spec>\` (N comments)`, the note, then per comment `` `path:start-end`(old|new) ``, a fenced excerpt
(language from the extension) and the text. Paths and specs are inline code delimited by a backtick run longer than any
in them, with control characters such as a newline written as`\n`.

Links: `/?review=<spec>` opens Review at that spec, and the address carries `?review=` while Review is on screen;
`&conversation=<id>` selects the checkout and `&file=<path>&line=<n>` (and `&side=old`) scrolls to that line and marks it.
`events.emit('review:open', { spec, at })` does the same from code, with optional `at: { file, line, side }`. Review
provides the `workspaces.review` point, so the landing card, the Activity feed and a root's landed list open a landing's
commit count here (DiffsHub stays as a small ↗ beside it), and a branch row's menu has **Review changes**. Without
Review those stay plain DiffsHub links. A kit control's handler emits as its writer, so an agent's open is recorded
as the agent's.

Actions (`refs.ts`):

- `diff { spec, conversation? }` → `{ spec, kind, title, base?, head?, patch, files, truncated? }`. Runs in
  `conversation`'s checkout, else the project's, and says `No Git repository in <path>` when that folder is none. Every
  ref is checked with
  `git rev-parse --verify` as a commit, and any part starting with `-` is refused. A file's patch over 400 KB is listed
  as `tooLarge` without hunks; past 8 MB in all, later files are too and the diff is `truncated` (caps count bytes).
  An untracked symlink shows as a new file whose one line is its target (one with a path git would quote or a
  multi-line target is listed as `symlink`, without hunks); a file that became a symlink or stopped
  being one is listed as `typeChanged`, without hunks.
- `ranges { conversation? }` → recent specs read in `conversation`'s checkout (the project's with none): uncommitted,
  open `ultimate/*` branches with their conversation, the last ten landings (`workspaces.landed` events) and the last
  fifteen commits; branches and landings carry their `conversation`.
- `recipient { spec, conversation? }` → `{ conversation }`: a `branch:` spec's worktree owner, a landing range's
  submitter (by its tip in `workspaces.landed`), a commit's `Ultimate-Conversation` trailer (read in `conversation`'s
  checkout, else the project's), else the primary agent.
- `send { conversation, spec, comments, note? }` (user only) → `{ conversation }`. At most 50 comments, each text up
  to 4,000 characters and excerpt up to 40 lines and 8 KB, to an existing conversation; it steers a busy one.
