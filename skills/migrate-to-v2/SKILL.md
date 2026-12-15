---
name: migrate-to-v2
description: Finish migrating an existing Ultimate instance from main to v2 after the automatic startup migration has run. Use when an Inbox to-do points to the migrate-to-v2 skill, or when upgrading a project home or user config from main to v2.
---

# Migrate an instance from main to v2

Ultimate v2 runs the mechanical storage migration automatically on first start before SQLite opens. This skill covers
the judgment calls that need an agent (and, where unclear, the user).

## What startup already handled automatically

- **Chapters flattened:** when `chapters.json` existed, startup created a full backup under
  `<home>/backups/pre-v2-<timestamp>/` (with `manifest.json`), promoted the active chapter's `state.sqlite` and
  `trace.sqlite` into `<home>/`, and removed `chapters.json` and `chapters/`.
- **Inbox upgraded:** the `todos` document converted from v1 to v2.
- **Automations cleaned:** in-flight v1 `ultimate.automation-delivery` tasks migrated; scripts, prompt runs, `idleFor`
  conditions, `automations.escalated`, `health.changed`, and `dream:`/`goal.reminder:` records were dropped (a notice
  lists every dropped record); legacy `Cleanup` moved to key `cleanup`; retired fields were stripped.
- **Orphan tasks aborted:** non-terminal tasks of deleted `main` task kinds were settled as orphaned.
- **Migration summary saved:** the full structured record lives in document `v2.migration` on conversation `#1`.

## Step-by-step checklist

1. **Read the migration record.** In codemode:

   ```js
   return await ultimate.doc('v2.migration', 1)
   ```

   Note `chapters` (promoted chapter name and backup folder), `droppedAutomations`, `abortedTasks`, and `openPlans`.
   Also check recent notices in `ultimate.trace()` or the Inbox if any dropped automations were listed there.

2. **Review dropped automations.** v2 automations only wake conversations on three triggers: `schedule`, `event`, or
   `condition` (`context`). Scripts, prompt runs, `idleFor` waits, `automations.escalated`, `health.changed`, `dream:*`,
   and `goal.reminder:*` are gone.
   - Dropped **Dream** automations (`dream:*`, "Dream before compaction", "Dream after a pause") are replaced by the
     built-in `compaction-nudge` automation (40%) and `@ultimate`'s built-in self-improvement offer at compaction —
     **do not recreate them**.
   - Every script and prompt automation is dropped, not only Dream ones. A recurring script is best replaced by a
     system timer (systemd or launchd) that runs it and messages the project's `@ultimate`; a plain wake with no script
     becomes a v2 `schedule` automation.
   - For each other item in `droppedAutomations`, check whether the user still wants a wake-based replacement (inspect
     the backup's `state.sqlite` read-only if you need its old schedule or prompt text).
   - Recreate clear wake schedules/events with `automation create`, or ask the user when intent is ambiguous.
   - Check `ultimate.conversations()` for any leftover unconcluded run conversations created by dropped automations and
     conclude them with `tools.action({ extension: 'conversations', action: 'conclude', args: { ids } })`.
   - If the project previously set a custom `compaction.nudge` percentage in settings, update the built-in
     `compaction-nudge` automation with `automation update` (default is 40%).

3. **Finish or convert open plans.** `plan` (`ultimate.plan`) was replaced by `goal`.
   - Read `openPlanConversations` from `await ultimate.doc('v2.migration', 1)` — startup already reconstructed each
     `ultimate.plan` document from its base and delta revisions and filtered out concluded conversations, leaving only
     active conversations with unfinished epics or tasks.
   - For each listed conversation ID, inspect its history with `ultimate.entries(id)`. Because `ultimate.plan` is no
     longer a registered document kind, `ultimate.doc('ultimate.plan', id)` cannot read it; if you need the full
     reconstructed plan JSON, run this in codemode:
     ```js
     const rows = await tools.sql({
       query:
         "SELECT r.kind, r.content FROM documents d JOIN document_revisions r ON r.document_id = d.id WHERE d.kind = 'ultimate.plan' AND d.scope_kind = 'conversation' AND d.owner_id = ? AND d.retired_at IS NULL ORDER BY r.seq",
       params: [conversationId],
     })
     const lastBase = rows.findLastIndex((r) => r.kind === 'base')
     if (lastBase < 0) return null
     let plan = JSON.parse(rows[lastBase].content)
     const at = (root, path) => path.reduce((cur, key) => cur[key], root)
     for (const row of rows.slice(lastBase + 1)) {
       for (const op of JSON.parse(row.content)) {
         if (op[0] === 'r') {
           plan = op[1]
           continue
         }
         if (op[0] === 'p') {
           at(plan, op[1]).splice(op[2], op[3], ...op[4])
           continue
         }
         if (op[0] === 'm') {
           const arr = at(plan, op[1])
           arr.splice(0, arr.length, ...op[2].map((i) => arr[i]))
           continue
         }
         const parent = at(plan, op[1].slice(0, -1))
         const key = op[1].at(-1)
         if (op[0] === 's') parent[key] = op[2]
         else if (op[0] === 'd') Array.isArray(parent) ? parent.splice(key, 1) : delete parent[key]
         else if (op[0] === 'a') parent[key] += op[2]
         else if (op[0] === 't') parent[key] = parent[key].slice(op[2])
       }
     }
     return plan
     ```
   - For each unfinished epic or task on an active branch, either finish it or open a `goal` carrying the remaining
     criteria and tasks; conclude abandoned branches.

4. **Clean leftover worktrees.** Earlier chapters or interrupted previews/landings may have left checkouts under
   `<home>/worktrees/` or `<home>/previews/` that the active workspace index no longer knows about.
   - Run `git worktree list` (in addition to checking `<home>/worktrees/` for any unregistered directories) and compare
     against `await ultimate.doc('ultimate.workspaces', 1)` — stale clean checkouts left under `<home>/previews/...`
     (such as old preview or lander worktrees) only show up in `git worktree list`.
   - Before removing an unreferenced worktree, check `git -C <path> status --short` and unmerged commits. Remove clean,
     obsolete worktrees with `git worktree remove`, run `git worktree prune` if any listed directories are already gone,
     and ask the user before deleting any directory with uncommitted work or unmerged commits.

5. **Clean deleted extension names and retired settings.**
   - Inspect `<project>/.ultimate/settings.json` and `~/.ultimate/settings.json` (if `~/.ultimate/settings.json` is a
     symlink into a separate dotfiles or config repository, report what needs changing instead of editing through it).
   - Remove deleted extension names from `extensions.enable` and `extensions.disable` so startup stops emitting
     "Unknown extension" notices: `acp`, `antigravity`, `debug`, `dream`, `health`, `info`, `notices`, `page-agent`,
     `phase`, `plan`, `presence`, `questions`, `reel`, `review`, `screen-recorder`, `sender`, `share`, `side-chat`,
     `splash`, `todos`, `video`, `viewers`.
   - Before you remove any name from `extensions.enable`, `extensions.disable` or an agent's lists, check whether
     `~/.ultimate/extensions/<name>` or `<project>/.ultimate/extensions/<name>` exists. If it exists, the name is a
     personal or project extension of the user. Keep it. This applies to every removal in steps 5 and 6.
   - Do not remove `keep-warm` from either list. Keep Warm is on by default, so removing it from `extensions.disable`
     would turn pings back on and use the user's plan. The old `keep-warm.ping` task is retired; `keep-warm.ping`
     is now an event, and the current task is `keep-warm.renew`.
   - Remove retired `compaction.nudge` (now managed by the `compaction-nudge` automation). Keep personal
     `modelFamilies.families` overrides in `~/.ultimate/settings.json` rather than project settings.

6. **Audit project and user agent overlays and prompts.**
   - Search `<project>/.ultimate/agents/`, `~/.ultimate/agents/`, and project skills/instructions for removed tool or
     concept names:
     - `tell`, `ultimate.tell`, `note`, `notify` → replace with `message` (`wake: false` for notes; `conversations.answered`
       event automation for waits).
     - `plan`, `ultimate.plan` → replace with `goal`.
     - `chapter`, `dream`, `continue`, `side-chat` → remove or replace with `threads` where relevant.
     - `antigravity`, `acp`, `page-agent`, old `review` team → remove (use the shipped `reviewer` definition).
   - Remove `chapters:` from agent definition frontmatter: v2 refuses the definition with `Unknown field`. Removing it is
     safe on `main` too (its default was `continue`).
   - Remove removed tools from agent definitions' `tools:`, `addTools:` and `denyTools:` lists: `note`, `notify`, `tell`
     and `sender` (→ `message`), `plan` (→ `goal`), `todos` (→ `todo`), `side_chat_handoff`, `draft_answers`, `phase`,
     `health`, `debug`, `onboarding`, `ui`, `video` and `video_ask`. v2 skips a tool a named definition lists but the host
     lacks, without an error, so a stale entry quietly drops that ability: add its replacement when the agent needs it.
   - Again, do not edit symlinked dotfiles; list needed edits for the user.

7. **Check the project's own extensions and scripts.**
   - Read load errors from `ultimate.extensions()` in codemode.
   - Search `<project>/.ultimate/extensions/` and the project's scripts for removed APIs: `lib/chapters.ts`,
     `host.chapter`, `chapters/` paths (now under `<home>/backups/pre-v2-*`), `todos` actions (now `inbox`),
     `invoke('dream', …)`, and `@pierre/diffs`.
   - Fix mechanical cases directly. When a fix changes behaviour or has more than one reasonable shape (what replaces a
     dropped script automation, losing an idempotency key, rewriting a feature), ask the user with the tradeoffs and a
     recommended pick before changing it.

8. **Verify health and keep or retire the backup.**
   - Confirm key conversations, Inbox items, and automations look intact.
   - **Rollback:** older `main` builds cannot open a store once `todos` has upgraded to v2. To roll back, stop
     Ultimate and restore `chapters.json`, `chapters/`, and root `state.sqlite*`/`trace.sqlite*` from
     `<home>/backups/pre-v2-<timestamp>/` (see its `manifest.json`).
   - Keep `<home>/backups/pre-v2-<timestamp>/` until the user confirms the upgrade is good; ask before deleting it.

9. **Close the loop.** Mark the `v2 migration: …` Inbox to-do `done` once the steps above are finished (or summarize
   anything waiting on the user).

## Reference table: main → v2 changes

| Change                            | What `main` held                                                                                                                                                                                                          | Handled automatically                                                                                                                 | What needs judgment                                                                                                                                                                                                                                                                                                                          | How to detect                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Chapters removed                  | `chapters.json`, `chapters/<name>/state.sqlite` + `trace.sqlite`                                                                                                                                                          | Backed up to `<home>/backups/pre-v2-<timestamp>/`, active chapter promoted to `<home>/`, old layout retired                           | Verify right chapter is live; delete backup later after confirming                                                                                                                                                                                                                                                                           | `v2.migration` doc (`chapters`), `<home>/backups/pre-v2-*`                |
| Inbox upgraded                    | `todos` doc at version 1                                                                                                                                                                                                  | Migrated in place to v2 (`kind: 'todo'`)                                                                                              | None                                                                                                                                                                                                                                                                                                                                         | `v2.migration` doc (`todosMigrated`)                                      |
| Automations simplified            | Scripts, prompt runs, `idleFor`, `automations.escalated`, `health.changed`, `dream:*`, `goal.reminder:*`, retired fields                                                                                                  | Removed with a notice listing every dropped item; legacy `Cleanup` moved to key `cleanup`; v1 `ultimate.automation-delivery` migrated | Decide which dropped automations to recreate with `schedule`/`event`/`condition` (do **not** recreate Dream automations — `dream:*`, "Dream before compaction", "Dream after a pause" — replaced by built-in `compaction-nudge` at 40% and `@ultimate`'s built-in self-improvement offer at compaction); conclude leftover run conversations | `v2.migration` doc (`droppedAutomations`), Inbox/event notices            |
| Deleted task kinds                | Non-terminal `acp.*`, `antigravity.run`, `goal.reminder`, `keep-warm.ping`, `lineage.notify`, `lineage.rewind`, `phase.classify`, `side-chat.*`, `task`, `ultimate.automation-idle`, `ultimate.automation-run`, `video.*` | Aborted and settled as orphaned on open                                                                                               | Confirm no lost pending notifications (e.g. old `lineage.notify`)                                                                                                                                                                                                                                                                            | `v2.migration` doc (`abortedTasks`)                                       |
| `plan` → `goal`                   | Open `ultimate.plan` docs on branches                                                                                                                                                                                     | Reconstructed (excluding concluded conversations) and listed in `v2.migration` (`openPlans`, `openPlanConversations`)                 | Finish active plans or convert remaining tasks into a `goal`                                                                                                                                                                                                                                                                                 | `v2.migration` doc (`openPlanConversations`), then `ultimate.entries(id)` |
| Deleted extensions in settings    | Old names in `extensions.enable` / `disable`                                                                                                                                                                              | Harmless "Unknown extension" notice                                                                                                   | Remove deleted names from project/user `settings.json`                                                                                                                                                                                                                                                                                       | Settings → Extensions notices or inspecting `settings.json`               |
| `compaction.nudge` setting        | Custom percent or `false` in `settings.json`                                                                                                                                                                              | Built-in `compaction-nudge` defaults to 40%                                                                                           | Update or pause `compaction-nudge` automation; remove old key                                                                                                                                                                                                                                                                                | Check `compaction.nudge` in `settings.json`                               |
| Tool & concept renames in prompts | `tell`, `note`, `notify`, `plan`, `chapter`, `dream`, `antigravity`, `acp`, `side-chat`, `page-agent`                                                                                                                     | None                                                                                                                                  | Rewrite custom agent overlays/skills to `message`, `goal`, `threads`, `reviewer`                                                                                                                                                                                                                                                             | Search `.ultimate/agents/` and `~/.ultimate/agents/`                      |
| Agent `chapters:` field           | `chapters:` in agent definition frontmatter                                                                                                                                                                               | None; v2 refuses the definition with `Unknown field`                                                                                  | None; remove the line (safe on `main`)                                                                                                                                                                                                                                                                                                       | `ultimate.agents()` errors, search agent definitions for `chapters:`      |
| Agent `tools:` lists              | Removed tools (`note`, `notify`, `tell`, `sender`, `plan`, `todos`, `side_chat_handoff`, `draft_answers`, `phase`, `health`, `debug`, `onboarding`, `ui`, `video`, `video_ask`) in `tools:`/`addTools:`/`denyTools:`      | None; v2 skips a listed tool the host lacks, without an error                                                                         | Remove the names; add the replacement (`message`, `goal`, `todo`) when the agent needs that ability                                                                                                                                                                                                                                          | Search agent definitions' `tools:`, `addTools:` and `denyTools:` lines    |
| Project extension APIs            | `lib/chapters.ts`, `host.chapter`, `chapters/` paths, `todos` actions, `invoke('dream', …)`, `@pierre/diffs`                                                                                                              | None                                                                                                                                  | Fix mechanical cases; ask the user when a fix changes behaviour or has several shapes                                                                                                                                                                                                                                                        | `ultimate.extensions()` load errors, search `.ultimate/extensions/`       |
| Leftover worktrees                | Stale checkouts under `<home>/worktrees/` or `<home>/previews/` not in `ultimate.workspaces`                                                                                                                              | None                                                                                                                                  | Inspect for uncommitted work/unmerged commits; remove clean checkouts and prune                                                                                                                                                                                                                                                              | `git worktree list` + `<home>/worktrees/` vs `ultimate.workspaces`        |
| Retired entry kinds & dead docs   | `board.reply`, `lineage.finished`, `lineage.abstract`, `dream.*`, `side-chat.*`, `review.comments`, `lineage.roots`, `keep-warm.state`                                                                                    | Safe; ignored or shown as plain entries in old transcripts                                                                            | None required                                                                                                                                                                                                                                                                                                                                | Historical entries/documents only                                         |
| Cloud backup keys                 | Older chapter backups under `<key>@<chapter>`                                                                                                                                                                             | v2 backs up under the plain key `<key>`                                                                                               | Optional cleanup of old remote chapter snapshots if using `cloud`                                                                                                                                                                                                                                                                            | Remote backup listing (when `cloud` is enabled)                           |
