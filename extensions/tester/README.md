Runs an agent's tests as a durable background run and delivers the result as its next input, so steers and follow-ups never wait behind a test suite.

## The `test` tool

`test { command, wait? }` takes only test commands (`pnpm|npm|yarn|bun test`, `test:*`, `run test[:*]`, `vitest`,
`vp test`, `node --test`, `node scripts/test.ts`); anything else is refused with a pointer to bash. It starts a
`tester.run` task on the root, which runs the command in the caller's working directory in its own process group
(pid files in `<home>/tester/`, swept on open) and writes its output to `<home>/tester/<run>.log`. A restart reruns
the command; each waiting conversation still gets the result exactly once.

The result is a `tester.result` input (`whenBusy: 'steer'`, one per run and conversation): passed or failed, the
exit code, the log path, up to 20 failing test lines and the log's last lines. Concluded conversations get nothing.
Without `wait` the tool returns at once. With `wait: true` it blocks until the run ends or a steering message
arrives, then returns one line; the result still comes as the input.

An identical request while a run is going joins it as another waiter (`tester.runs` on the root, by key); different
keys run in parallel.

## Reuse

The key is the snapshot tree of the working directory (tracked, changed and untracked non-ignored files, written
through a temporary index), the trimmed command and the Node version. A pass with the same key is delivered without a
run ("reused"). When `tester.select` is set in the project's `.ultimate/settings.json`, a pass of the same command
and Node version at commit C is also reused when `<select> C` prints a selection with no whole suite and no test
files ("reused: no affected tests since C"). Ultimate's own is `node scripts/test.ts affected --list --json`. A
failing selector means a fresh run, with its reason in the result. Only passes are kept: the last 100, in
`tester.cache` on the root.

## Bash refusal and overrides

The tester wraps `bash`: a command that runs tests is refused with the `test` call to make instead, unless the call
passes `testReason`. Such a call runs as usual and adds a row `{ conversation, agent, at, cwd, command, reason }`
(`agent` is the conversation's definition, when it has one) to `tester.overrides` on the root, keeping the last 200.
Read them with the `overrides` action (newest first), for example from codemode
`tools.action({ extension: 'tester', action: 'overrides' })`, or with `ultimate.doc('tester.overrides', 1)`.
With the extension off, bash refuses nothing.
