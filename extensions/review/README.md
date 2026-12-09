The Review surface: the local Git diffs of a conversation's checkout, its files on the left and their changes on the right, rendered with `@pierre/diffs` in Ultimate's fonts and colours.

What it shows is a **spec**, read in the **checkout** of the conversation you are in: its ready worktree, else the
repository that worktree branched from, else its own folder (`cwd`), else the project's checkout. A project root that is
no repository of its own reviews the subfolder repository its conversations work in.

- `uncommitted`: the work tree against `HEAD`, untracked files included (ignored ones not). `uncommitted:<id>` is the
  same in conversation `id`'s checkout.
- `<sha>` (or any ref naming a commit): that commit against its first parent; a root commit against the empty tree.
- `<a>...<b>`: what `b` changed since it forked from `a`, as a landing's `<base>...<sha>`.
- `branch:<name>`: the branch against the target branch it lands on (its worktree's target, else the branch the
  conversation's checkout is on).

The header names the spec and its title, sums `+N −M · K files`, switches split and unified, and links the range to
DiffsHub when `origin` is on GitHub. On a phone the file list is a dropdown and the diff is unified. The diff stack is
virtualized; the viewer loads with the surface, not with the app.

Links: `/?review=<spec>` opens Review at that spec, and the address carries `?review=` while Review is on screen.
`events.emit('review:open', { spec })` does the same from code. Review provides the `workspaces.review` point, so the
landing card, the Activity feed and a root's landed list open a landing's commit count here (DiffsHub stays as a small ↗
beside it), and a branch row's menu has **Review changes**. Without Review those stay plain DiffsHub links. A kit
control's handler emits as its writer, so an agent's open is recorded as the agent's.

Actions (`refs.ts`):

- `diff { spec, conversation? }` → `{ spec, kind, title, base?, head?, patch, files, truncated?, noRepository? }`.
  Runs in `conversation`'s checkout, else the project's; a folder that is no Git repository answers `noRepository` with
  nothing to show, and Review says `Not a Git repository in <path>` in one quiet line. Every ref is checked with
  `git rev-parse --verify` as a commit, and any part starting with `-` is refused. A file's patch over 400 KB is listed
  as `tooLarge` without hunks; past 8 MB in all, later files are too and the diff is `truncated` (caps count bytes).
  An untracked symlink shows as a new file whose one line is its target (one with a path git would quote or a
  multi-line target is listed as `symlink`, without hunks); a file that became a symlink or stopped
  being one is listed as `typeChanged`, without hunks.
