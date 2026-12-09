# Ultimate distilled: the plan

Branch `v2`, from main at `c6c568f` (Pi 1.8.0), public on HazAT/ultimate. The theme is **deleting code**: get the most
out of Ultimate by removing what it doesn't need, so everything becomes smaller and simpler. Every step is judged by the
lines it removes. Anything added needs a reason, and the deletion it enables.

v2 diverges from main; fixes come over by cherry-pick only. v2 doesn't run the live host, so each step is checked with
`pnpm check`, the tests it touches and a preview instance.

## The model we are moving to

- **@ultimate is the project's context.** It is one ongoing conversation that compacts itself and keeps its memories
  (`remember`, `memory`). There are no chapters, no tally of branch abstracts and no root documents beside it.
- **Compaction is normal.** At a set fill (default 40%) @ultimate gets a nudge: compact when it's a good moment, then
  keep going. Pi's own automatic compaction stays as the safety net at the end of the window.
- **@ultimate delegates.** A coordinator starts from @ultimate's compacted summary plus the task, builds, and reports
  back. Review is optional: the coordinator asks for a reviewer when the change warrants one. There is no review team
  by default.
- **Configuration lives in a Settings page** with collapsible sections. The right sidebar keeps only the few tabs that
  concern the current conversation.

## Steps, one at a time

1. **Review off by default.** The review-team definitions and families go; review is optional in the coordinator.
2. **Chapters out.** One database per project, `<home>/state.sqlite`. The chapter code goes from `lib/`, codemode,
   subagents, the harness and cloud; dream, built on chapters, goes with it. @ultimate keeps a `Cleanup` automation
   every 14 days that reminds it to archive old concluded conversations.
3. **Compaction nudge.** A `compaction.nudge` setting (percent, default 40) and a one-line reminder when the context
   crosses it. Pi's automatic compaction stays as the backstop. At the nudge, at most once a day, @ultimate asks the
   user whether to run a self-improvement pass before it compacts (replacing dream): a branch following the
   `self-improve` skill, prompt only.
4. **Automations rebuild.** Three triggers (schedule, event, context) whose fire only wakes subscribed
   conversations. Supervised scripts, the watcher, prompt runs, idle waits, cooldowns, the fire cap, escalation,
   project automations, the form, the sidebar block, the chip and keep-warm go. Built-ins (cleanup, night watch,
   compaction nudge, goal reminder) are kept in place by their feature through `ensure` by key.
5. **The cut.** screen-recorder, showme, reel, video, viewers, presence and share go with their tests, agents, docs and settings, and so do
   the seams only they used: the `PromptRecorder` point, `holdReload`, the upload's MIME routing, progress, custom
   prompt line and preview image, the `board.asked-calls` document, `messages.extras`, `workspaces.landing-extras` and
   instance's preview-frame contract; with viewers, presence and share go per-login navigation state, the page
   presence stream, the `sidebar.row-end` point and the manifest's share target.
6. **@ultimate is the tally.** Roots, the tally, abstracts, landing notes, the memory brief, the commit catch-up note
   and rewind leave lineage. A branch starts from a handoff: `branch` forks @ultimate at the call and starts the
   branch's context fresh with the prompt @ultimate writes (the user's words, decisions, constraints, task); the
   history stays readable through the fork. The project memory stays on conversation 1 beside the other project-wide documents, written only by
   @ultimate; the sidebar's Landed section reads `workspaces.landed` events.
7. **Settings page.** A Settings surface with collapsible sections (models and logins, Claude Code, agents and
   families, extensions, secrets, Tailscale, automations, compaction as a slider), each showing a one-line summary
   when collapsed; owners provide their section through settings' web point. The ⌘K configuration commands and
   `secrets:open` open it at their section. The Automations, Agents, Extensions, Secrets and Claude Code panels go;
   the right panel keeps Documents and Side chat.
8. **Keep only System.** activity, info, tasks, debug, phase and health go; agents read `ultimate.trace`,
   `taskGraph` and `catalogue` in codemode instead of `debug`. Context keeps only the token header above a
   conversation. Status keeps only what the projects rail reads. Watchdog stays as code: its retry checks the
   conversation at fire time and sends its own request id, which an automation's fire cannot do.
9. **Get ready only.** Onboarding keeps the provider login and model pick; the survey, Start here, setup cards,
   walkthrough, splash and the `how-ultimate-works`, `integrate-ultimate` and `adopt-ultimate-setup` skills go, with
   workspaces' `setupGit`. On its first input @ultimate reads the README, AGENTS.md and the repository and writes a
   `project-overview` memory and `.ultimate/settings.json` (one paragraph in `agents/ultimate.md`).

10. **One goal.** Plan and goal become one `goal` ledger per conversation: binary criteria, tasks linked to children,
    decisions with their reasons and a `handsOff` flag. A coordinator's feature is its own goal; hands-off is @ultimate's
    goal with `handsOff`, still started only by the user, with its reminder kept as the built-in automation. The `plan`
    tool and extension go with epic/task keys, the root task index, criteria estimates and their task chips, sidebar epic
    line and landing note; one composer pill shows the shown conversation's open goal.

11. **One message tool.** `note` becomes `message {wake: false}`, `tell` becomes `message {to: 'project:<name>',
    machine?}`, and `notify` becomes an automation on `conversations.answered` with `once: true`.

12. **One board.** Questions, to-dos, notices and failed runs are one list of what waits on the user, on one Board
    surface with a filter. Questions stay on their message, and the board indexes the open ones. To-dos, server
    notices and watchdog failures are items in the `todos` document (version 2). `ask` and `todo` keep their names.
    The inbox, todos and notices extensions and the To-dos tab go.

13. **Prompts follow the code.** Agent definitions, skills, READMEs and the repository's `.ultimate/` setup name
    nothing v2 removed: no antigravity overlay tool, no roots, panels or To-dos tab; the landing smoke says `v2`, and
    the A/B runs on landed `v2` commits, which ultimate-eval fetches from `origin`.

14. **Questions into messages.** The questions extension goes: the answer card, its keys and drafts, and the user's
    `answer` and `dismiss` actions move into messages, and ⌘K Show open questions into the board. The
    `messages.answers` point and side chat's `wants` go with it.

15. **Live views back in the right panel.** Tasks, Activity and Automations are right-panel tabs again beside Documents:
    they follow the current work. Configuration goes to Settings: Keyboard shortcuts and Memory become Settings sections
    (⌘K "Keyboard shortcuts" and "Memory…" open them), and the System tab, the Memory surface and the Automations
    section go. Restored only what still has a source: no root rows, plan chips or retired task kinds.

## Later

- **The fleet with Alchemy:** main Ultimate on Linux knows every instance, starts new ones in projects, collects their
  digests and deploys through an Alchemy stack. Pi in a Durable Object only for small agents without coding tools.
- **Install:** the npm package `ultimate` ships the source plus a small installer CLI; `ultimate` starts the main
  instance.

## Measuring

Each landing reports lines removed and added (`git diff --shortstat`).

| Step                                                                                                                                   | Removed | Added |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----- |
| 1. Review off by default                                                                                                               | 230     | 41    |
| 2. Chapters out                                                                                                                        | 7766    | 188   |
| 3. Compaction nudge                                                                                                                    | 12      | 138   |
| 4. Automations rebuild                                                                                                                 | 9165    | 882   |
| 3b. Self-improvement                                                                                                                   | 1       | 47    |
| 5. The cut                                                                                                                             | 8474    | 88    |
| 5b. viewers, presence, share                                                                                                           | 1118    | 41    |
| 8. Keep only System                                                                                                                    | 8067    | 288   |
| I. Sender and review comments go (sender deleted; review is a plain diff viewer opened from the workspaces' progress and landing rows) | 2576    | 88    |
| B. Side chat off by default                                                                                                            | 11      | 33    |
| 6. @ultimate is the tally                                                                                                              | 6811    | 806   |
| 6b. Branches start from a handoff                                                                                                      | 48      | 34    |
| G. Get ready only (with tests; 2545 / 335 without)                                                                                     | 3326    | 458   |
| F. One goal (plan and goal become one goal ledger per conversation)                                                                    | 3393    | 699   |
| D. One message tool                                                                                                                    | 1292    | 432   |
| E. One board (with tests; 788 / 634 without)                                                                                           | 1241    | 752   |
| H. Settings page (with tests; 356 / 809 without)                                                                                       | 361     | 953   |
| 13. Prompts follow the code (no tests)                                                                                                 | 59      | 77    |
| 14. Questions into messages (with tests; 311 / 161 without)                                                                            | 369     | 194   |
| 15. Live views back (with tests; 377 / 1899 without)                                                                                   | 386     | 2680  |
| 16. Only one-shot timers are waits (with tests; 1 / 1 without)                                                                         | 3       | 45    |
