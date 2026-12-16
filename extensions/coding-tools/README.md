Commits made through `bash` carry an `Ultimate-Conversation: <id>` trailer via process-local Git config hooks; commits outside the tool and repository hook files are untouched. Existing attribution is preserved when a commit is rebased, cherry-picked or amended; messages without attribution receive the current conversation's trailer when the message hook runs.

All five hooks are scoped to the Git worktree resolved from the bash call's initial working directory. Child processes still inherit the hook configuration, but commits in fixture repositories (including repositories under that worktree) are neither attributed nor recorded. A commit deliberately made in a second repository or another worktree from the same command is also not attributed or recorded. Calls starting outside a Git worktree install no hooks.

Commit attribution needs Git 2.54 or newer: older Git silently ignores config-based hooks.

Each commit made through `bash` is also recorded as the durable event `coding-tools.committed` (`refs.ts`): the conversation, the full sha, its parents, the repository, the linked worktree and branch, the subject, and for an amend or rebase the commit it replaced (`rewrittenFrom`). So the link survives a discarded worktree, a deleted branch or garbage collection. Per bash call, `post-commit`, `post-applypatch` (`git am`, apply-backend rebases), `post-merge` and `post-rewrite` hooks (same `GIT_CONFIG_*` mechanism) append one line each to a temp log unique to that invocation; every hook ends in `|| true`, so it never fails a commit. When the call ends, even with an error or a timeout, the tool reads and removes the log and emits one event per commit the hooks saw being made. A merge counts when it made a merge commit (not a fast-forward or squash); a rewrite only adds `rewrittenFrom` to a commit made in the same call, so a rebase resumed in a later call records each commit once. Cherry-picks, reverts and rebased commits count; commits made during a rebase have no `branch`, since HEAD is detached then.

The events commit on their own right after the bash call, with its trace context, not in the tool result's commit: Pi settles the result after the wrapper returns. A crash between the git commit and that commit loses its event; the trailer remains. Commits made outside an agent's `bash` (the user in a terminal, extensions' own `git` calls such as the lander's merge commit) are not recorded. Find them with `debug {call: 'events', events: ['coding-tools.committed']}` or the System stream's Events filter.

Pi's coding tools and how the transcript shows them: `read` as a numbered, highlighted excerpt; `write` with its size and content; `edit` as a unified diff with old and new line numbers; `bash` as a terminal with streamed output, exit status, and duration. `bash-command.ts` parses the command with [unbash](https://github.com/webpro-nl/unbash) (display only): the card stays collapsed once finished (open while running or failed) and its header condenses the command to its programs: pipes as arrows, list operators between steps, repeats folded (`sed ×2 · rg → head`), a heredoc's target file, and a literal leading `cd` as the directory on the right. Expanded, each step gets a highlighted row and every heredoc body is highlighted by its target file or interpreter. Unparsable commands stay raw.

`read`, `edit` and `write` calls on one file take turns in this process (`inFileTurn` in `server.ts`), in the order
their paths resolve: Pi runs a round's calls in parallel, and its edit and write empty the file before writing it, so a
`read` sent beside an `edit` of the same file used to see an empty file ("Offset 785 is beyond end of file (1 lines
total)"). Pi's own queue orders only `edit` and `write`; `bash` and other processes take no turn.

A `read` of an `http://` or `https://` path fails at once with a hint to fetch it with `web_fetch` or `curl`: Pi would
resolve it under the working directory and fail with `ENOENT: <cwd>/https:/…`.

Bash calls without `timeout` have a 600-second tripwire ceiling. `ULTIMATE_BASH_TIMEOUT` overrides that default
in seconds and is read at each call; it must be positive and finite. A tripwire timeout stops the process and reports
how to request a longer explicit timeout. Both it and Pi's ordinary error for an explicit timeout first name
`background: true` for servers and long runs, so an agent backgrounds a test suite instead of raising the timeout.

A bash call with `interruptible: true` (waits and polls: CI checks, deploys, a file appearing) ends early when a steer
is queued in its conversation: the tool watches the conversation's `pi.inbox` and cancels the command, which kills its
process, then returns the output so far followed by "[Interrupted by a steering message after Ns; …]" (last, so
tail truncation keeps it) as an ordinary result, so the run goes on and the steer is placed at the next boundary
instead of after the wait. Follow-ups never interrupt. A marked command that changes things (`git push|commit|merge`,
an `install` or `migrate` word) is refused with a hint to split it, so a steer can never cut it mid-way.

`refusals.ts` refuses deletions that can hit the user's data, in every bash call, background or not, and in the
string of `sh|bash|zsh|dash -c`. `rm`, `rmdir`, `unlink`, `mv` and `find … -delete|-exec rm` are refused when a
target resolves to `/`, the home folder, `/Library`, `/Applications`, `/System`, `/usr`, `/private` or `~/Library`, or
anything under them; `/tmp`, `/var/folders`, `~/Library/Caches`, Xcode's DerivedData and one simulator device under
`~/Library/Developer/CoreSimulator/Devices/<udid>` stay open. Targets resolve as the shell would: against the call's
cwd and every folder a literal `cd` before them may have moved to (conditional, backgrounded or in any pipeline stage; past 16 candidates a relative target is refused with a hint to split the call), through
symlinks (and their targets for `find` and `mv`; a deleting `find` that follows links (`-L`, grouped as in `-xL`, or `-follow`) is refused) and the disk's case; a variable or glob in the name checks the folder
before it, and an exempt folder's child counts only when its name is known. A target that starts with a variable or command expansion (`"$C/…"`, `"$(cmd)/…"`) is
refused too, since an empty value turns it into a path under `/`; `${C:?}`, `${C:-literal}`, `$HOME` and `$PWD` pass,
and so does a bare `"$dir"`, which empty deletes nothing. The guard reads only the command line: a script file the
agent runs, `eval`, `xargs rm`, a `cd` to a variable, automation scripts and external agents' own shells go unchecked.

A bash call with `background: true` (dev servers, watchers) starts the command in its own process group through
`spawnGroup` (`lib/process-group.ts`) and returns at once with the group id, a log of its output and `kill -- -<pgid>`.
The pid file and log live in `<home>/background/<conversation>/`, named after the Ultimate process that started them.
After spawning, the call commits a check that the conversation and its owners are not concluded, together with the
group's entry in the root's `coding-tools.background` document (`BackgroundGroups` in `api.ts`) and the event
`coding-tools.background-started`; a concluded conversation or a failed commit stops the new group at once. The
document lists the groups that still run: the commit that reports a group's end removes it, and the lander
counts a conversation with a group there as under way, so a landing leaves it open until the run after the exit.
Concluding emits `conversations.concluded` with the conversation and every conversation it owns; the
`stop-background` reactor takes their groups from the document into a durable effect that stops them and removes
their files. Each open stops the groups an earlier process started and drops them from the document, so a restart
ends every background process; the agent starts it again. A pid is signalled only while its pid file still names it with the start time it recorded.

When a background group ends on its own or is killed, the process that started it writes one
`coding-tools.background-ended` entry (`refs.ts`) to the conversation, keyed by the group's name: the command, the
exit code or signal, the log path and its last 20 lines. It is submitted as input: it starts a run in an idle
conversation and steers a busy one, so the agent hears of the exit instead of polling the log. It is skipped once the
conversation or an owner is concluded, so the groups a conclusion stops wake nobody. The watch is the group's own `ended` promise, nothing durable: a restart
stops every background group anyway, so no exit outlives the process to report. The transcript shows it as a
collapsed `&` card with the exit status, opening on the log tail.

Any running bash call can be cancelled from its card (the × next to its timer): the action
`cancel {callId}` (`refs.ts`) records the call in the conversation's durable `coding-tools.cancelled` document, which
every bash call watches like the inbox above, so a cancel reaches a call started before an extension reload. The call
kills its command and returns the output so far followed by "[Cancelled by the user after 5m 09s; …]" as an ordinary
result; the run goes on and the card shows `cancelled`. A restart ends a running call anyway (Pi recovers it as
interrupted). Calls never remove their own marks, since one can land as a call ends; each cancel drops the marks of
calls no longer running, and a cancel of a call that is not running fails.

On a successful `write` or `edit` of a `*.solid.tsx` file, the tool result points to the discovered `solid-ui`
skill. The first `write` that creates an `extensions/<name>/` or `.ultimate/extensions/<name>/` folder likewise
points to `write-extension`. Each hint appears at most once per conversation; a successful `read`, or a foreground
`bash` with a literal `cat` or `sed` read of the skill, suppresses it. The conversation keeps these marks across
restarts. Missing skills and failures checking for hints do not affect the write or edit.

Pi's `prepare` hook only changes the command, cwd, and environment, not the timeout, so one wrapper injects the
default and formats execution timeout errors.

Foreground and background commands start with `unset NODE_ENV`. The host's Vite server sets `NODE_ENV=development`
whenever it is unset, and every shell would inherit it: a project's tests would then run in development mode, unlike
in the user's own terminal or CI.

`server.ts` installs Pi Durable's read, write, edit, and bash tools (named `coding-tools`, like this folder). `web.solid.tsx` registers one renderer per tool name under `tools`; `diff.ts` turns the edit tool's `details.patch` (or Pi's display `details.diff`) into rows.
