Runs an agent's tests as a durable background run and delivers the result as its next input, so steers and follow-ups never wait behind a test suite.

## The `test` tool

`test { command, cwd?, wait? }` takes one test command (`pnpm|npm|yarn|bun test`, `test:*`, `run test[:*]`, `vitest`,
`vp test`, `node --test`, `node scripts/test.ts`), optionally behind `timeout`/`env`-style wrappers or `VAR=x`
assignments, with no `&&`, `;`, pipes, redirects or substitutions; anything else is refused with what to do instead.
Pass `cwd` (an absolute path, `~/…`, or relative to the caller's working directory) to run the command in another
directory such as a monorepo subdirectory or another Git checkout; it must exist and be a directory, and the command
runs and is keyed there. One `cd <dir> && ` in front is still accepted when `<dir>` is the top of a Git checkout inside
the project folder or the caller's working directory, such as a nested repository the project ignores; the command then
runs and is keyed there. It starts a `tester.run` task on the root, which runs the command in that directory
(defaulting to the caller's working directory) in its own process group (pid files in `<home>/tester/`, swept on open)
and writes its output to `<home>/tester/<run>.log`. A restart reruns the command; each waiting conversation still gets
the result exactly once.

The result is a `tester.result` input (`whenBusy: 'steer'`, one per run and conversation): passed or failed, the
exit code, the log path, up to 20 failing test lines and the log's last lines. Concluded conversations get nothing.
Its `ms` counts from the run's first start, so it matches the run card; when a restart ran the command again, a note
says so. Without `wait` the tool returns at once. With `wait: true` it blocks until the run ends or a steering
message arrives; a run still going then returns its id, time so far, log path and last lines, and the result still
comes as the input.

A run that prints nothing for 10 minutes is stopped and fails with a note; set `tester.idleTimeout` (seconds) in the
project's `.ultimate/settings.json` for a suite that is quiet longer.

An identical request while a run is going joins it as another waiter (`tester.runs` on the root, by key); different
keys run in parallel.

## Reuse

The key is the snapshot tree of the working directory (tracked, changed and untracked non-ignored files, written
through a temporary index), the trimmed command and the Node version. A pass with the same key is delivered without a
run ("reused"). A pass is cached when the working tree is identical when it was requested and after it ran; an edit made and reverted while it runs is not detected. Otherwise the result says "Not cached: files changed during the run". A run whose log cannot be written counts as failed. When `tester.select` is set in the project's `.ultimate/settings.json`, a pass of the same command
and Node version at commit C is also reused when `<select> C` prints a selection with no whole suite and no test
files ("reused: no affected tests since C"). Ultimate's own is `node scripts/test.ts affected --list --json`. A
failing selector means a fresh run, with its reason in the result. Only passes are kept: the last 100, in
`tester.cache` on the root.

The extension also provides `workspaces.check-cache` (`CheckCache` in `extensions/workspaces/api.ts`), so lander checks
on a clean integration checkout reuse exact-tree passes whose snapshot descends from the landing's `base` commit (preventing
revert false hits), and clean lander passes are recorded back into `tester.cache` for later `test` runs and retries.

## Bash refusal and overrides

The tester wraps `bash`: a command that runs tests is refused unless the call passes `testReason`. A lone test command
(or `cd <dir> && <test>`) is told the `test` call to make (with `cwd` for `cd <dir> &&`); a compound one is told to run
the test command alone with `test` (passing `cwd`, or using the package manager's `--dir`/`-C` for another package).
Such a call runs as usual and adds a row `{ conversation, agent, at, cwd, command, reason }`
(`agent` is the conversation's definition, or null) to `tester.overrides` on the root, keeping the last 200.
Read them with the `overrides` action (newest first), for example from codemode
`tools.action({ extension: 'tester', action: 'overrides' })`, or with `ultimate.doc('tester.overrides', 1)`.
With the extension off, bash refuses nothing.
