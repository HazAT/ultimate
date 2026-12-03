The Agent surface's sidebar and, on phones, the title bar's @ultimate button: talk to @ultimate, see each root's tree
with what is in flight and what landed, and switch, rename, compact, conclude and resume conversations. It brings the
core together, so it sits at the top of the core tier: it reads conversations, workspaces, subagents, lineage and
messages, and shows what optional extensions provide through points. Its UI state keeps the `ext.conversations.*` keys
it had as part of conversations.

## Points

Declared in `points.web.ts`, so optional extensions add to the sidebar without it importing them:

- `sidebar.under-ultimate`: rows under @ultimate's (inbox fills it).
- `sidebar.under-row`: rows under a conversation's row (side-chat shows its open side chats).
- `sidebar.row-end`: small marks at the end of a conversation row's title line (presence shows who else is on it).
- `sidebar.unlisted`: conversations left out of every list (side-chat names every side chat; `listed.web.ts`).
- `sidebar.preview-up`: whether a branch has a preview running (instance provides it), shown as `preview up`.

It renders conversations' points (`conversations.phase`, `conversations.task`, `conversations.epic`) and the
`sidebar.top` slot. Rows open conversations through `shell.switchConversation`, which brings the Agent surface back from
another surface such as lineage's Memory.

## Sections

Every section folds the same way (`Section`, `section.solid.tsx`): a quiet mono heading with a chevron and a count,
its fold state in `ext.conversations.closedSections` (or `openedSections` for those folded by default). Top to bottom:

- **Project** (`project.solid.tsx`): a bar of its colour (`ProjectSwatch`), its prettified folder name and its path
  from home (`#<worktree>` in a branch checkout, `preview · …` on a preview), and, when `origin` is on GitHub, its
  `owner/repo` with `private` or `public` (workspaces' `repo`). The name opens the root's History. A chevron folds the
  **Memory** row (`MemoryRow`, `root.solid.tsx`: the brief's size and the memories counted by kind, opening lineage's
  Memory surface); folded, a brain and count beside the chevron open Memory instead.
- **@ultimate**: `working`, `idle` or amber `N waiting on you` (its open questions to you), and the age of its latest
  message. It opens @ultimate through `subagents.standing {name: 'ultimate'}`, also before its conversation exists.
- **Agents**: the lander first, with its **Landed · N** section right under it, then other standing agents by id.
  The lander shows `landing` or `idle`, `queue N` while submissions wait and the age of its latest landing; others
  `working` or `idle`. Standing rows are never concluded or hidden, show no summary and only offer Compact context.
  A branch started by a standing agent other than @ultimate sits under that agent in a **Branches · N** section
  (`StandingFlights`), folded by default, with an amber count of those that wait on you or failed.
- **Landed** (`landed.solid.tsx`): the latest 20 landings of every root (lineage's `recent`), newest first, one row per
  feature: its tag, `×N`, the commits summed and the age. The count opens the range in Review when Review is
  available, the group's landings follow each other on the target and the oldest has a base (`groupRange`,
  `landings.web.ts`); otherwise a single landing with a compare URL links there as ↗, and else the count is plain. A row opens the
  branch that landed it, else the root at its landing note. Five show; `+N more` unfolds the rest (`landedAll`).
- The `sidebar.top` slot: background work optional extensions contribute, such as automations' **Scheduled**.
- **In flight · N** (`InFlight`): every open branch of every tree, newest input first. A branch is open until it is
  concluded or landed after its latest input. Each row shows its title, feature tag, state and age. A branch with a
  worktree also shows `N commits` not yet on its target and `+ N edits`, each opening Review (workspaces' `progress`,
  read again only when an agent commits, a worktree changes or a run starts or ends, never on a timer). A coordinator
  working its epic itself shows `E1 · <title>` first (`EpicLine`); its subagents follow in state groups
  (`foldLines`, `fold.web.ts`): one line each for **working**, **waiting** (paused, or waiting on a timer or an agent),
  **failed** and **done** (answered or idle), with its mark and count, shown only when it has members. A child joins
  the most pressing group of its own subtree. Working and waiting start open, failed and done folded; a click flips a
  group, kept per branch as `group:<name>` in `ext.conversations.folds`. Inside a group each child follows at any depth
  (`ChildRow`: mark, plan chip, role, `#id`, state, `waiting` while it waits on a timer or an agent), its subtree folded into its row (`+N`) while all of it is done.
- **Earlier · N**, then **Concluded · N**, both collapsed: landed branches and older conversations, nested under their
  source (`branchOf`) with one indent per depth. Isolated rows carry a `#<id>` badge.

Standing agents' rows lead with conversations' `AgentMark`: a tinted tile with a glyph (`U` for @ultimate, a merge for
the lander, a definition's `icon` and `tint`, else a bot) and a presence dot that pulses while it works and is amber
while it waits on you. The same mark is in the title bar's button and before standing senders in chat. Beyond a phone
the title bar's wordmark (`titlebar.brand`) opens @ultimate; on phones the `@ultimate` button (`titlebar.left`) does.

## Row state

Every row reads one state from messages' `conversationState`, the same the System surface shows; none of it is a
model's opinion of a reply:

- **paused**: a parked run (pause).
- **working**, which counts queued input, busy subagents and a queued landing (`useUnderway`), so a working tree never
  reads as waiting; the In flight list first shows `submitted` or `landing` while the lander has it.
- **waits on you**: an open question to the user (`preview awaits you` while a preview is up).
- **waits on <target>** (brand colour): an open agent or remote request, or an enabled timer with its next fire time
  (messages' `WaitTimers` point). The primary is `@ultimate`, others `#N`; never a subagent.
- **failed**: the latest input ended unanswered.
- **done**: subagents only, when its answer went to its parent.
- **idle**, or `preview up`.

A row's mark pulses while it or any subagent works and is solid when an answer arrived since you last looked
(`ext.conversations.seen`, the latest answer time seen). An unrecorded branch counts as seen up to
`ext.conversations.seenSince`, recorded once when seen tracking first loads, so a branch that answers without ever
being opened still reads as unread; any other unrecorded conversation counts as seen. A conversation
with owned children has an expandable Sub-agents group (`ext.conversations.expanded`) with each child's role, state
and latest activity, or its plan task. A root shows none: it runs no turns.

Hovering a branch's row opens its summary history (`summaries.solid.tsx`, the conversations `summaries` action, read
only when it opens). Standing agents, roots and subagents have no summary; touch devices have no hover.

## Row menu

A row's `…` menu offers Workspace details (opens Info), Review changes, Rename (inline, also on double-click; Enter or
blur saves, Escape cancels), Compact context (disabled while it works) and Conclude or Resume. Before concluding, the UI
calls workspaces' `pending {ids}`; when the tree holds uncommitted files or unlanded commits, a dialog names the work
and says its checkout is kept until it lands or is discarded. Otherwise it concludes at once, releasing clean, landed
checkouts. Concluding the shown subtree switches to another live conversation.

Any input that starts a run in a concluded conversation resumes it and its concluded ancestors in the commit that
places the input (conversations' `beforeInput` hook); notes start no run and resume nothing.
