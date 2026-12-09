The right panel's Diff tab: a branch conversation's changes against its target, file by file, in plain coloured lines.

The tab comes first in the row, and its pill shows the shown branch's `+N −M` in green and red while it has changes.
The tab is there only while the shown conversation has a worktree, or had one (`ultimate.workspaces` says `ready` or
`removed`), through the panel's `when`. What it shows:

- **Working:** the worktree against its merge base with the target branch, commits, uncommitted and untracked files
  together. The header names the target and the base, sums `+N −M` and counts the files.
- **Landed:** once the worktree is gone, the range of its latest landing (`workspaces.landed`'s `base…sha`), read in the
  checkout it branched from. A worktree that is still `ready` after landing shows the landing once its own diff is empty.
- **Concluded without landing:** one quiet line.

Each file is a folded row with its path, `new` for an added file and its `+N −M`; unfolding shows its unified diff
with line numbers (coding-tools' `Diff` and `parsePatch`). Which files are open is kept per conversation
(`ext.diff.open`). An unfolded image (png, jpg, gif, webp, avif, bmp, ico up to 5 MB) shows its before and after
pictures, or one for an added or deleted image; a click opens the image viewer, which steps between the two. Any other
binary file, one whose patch is over 400 KB, or anything past 8 MB in all is listed without lines.

While the branch works, a line's sign column offers a comment (hover, or tap on a phone): the comment box opens under
the line, and saved comments stay there as drafts the person can edit or delete, kept per branch in UI state
(`ext.diff.review:<id>`). Once there are drafts the header shows `N comments · Send review`, which opens the prepared
review: each comment's `path:line`, the quoted line and the editable comment, plus an optional overall note. Sending
places it in the branch as the person's own input (`pi.user` with `review` in its data, steering a busy branch) and
clears the drafts; the transcript shows it as a folded `Review · N comments` card.

The sidebar's row of the shown branch lists its first three changed files with `+N −M` and `+k more` (through
`sidebar.under-row`) while it works; a file opens the tab unfolded and scrolled to it (`ext.diff.focus`). Only the
shown branch lists files, so other rows stay as quiet as before.

Nothing polls. The diff is read again when the conversation commits (`coding-tools.committed`) or lands, when an
`edit`, `write` or `bash` result of it arrives, and when its turn starts or ends.

`Show the branch's diff` in the command palette opens the tab.

Action (`refs.ts`): `branch { conversation }` → `{ state: 'working' | 'landed', target, base, head?, files, truncated? }`,
or null when the conversation has no worktree or its worktree went without landing. Each file carries its own `patch`.
`image { conversation, path, rev? }` → the image's data URL at `rev`, or in the worktree without one.
`review { conversation, comments, note? }` → sends a person's review to that branch; refused for agents.
