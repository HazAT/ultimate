## Running the server

- `pnpm install`, then `pnpm start` runs the supervisor on Node 26. It owns the public TCP port and single-instance lock, prints the URL and opens it as a Chrome app window (`http://ultimate.localhost:<port>`, a tab without a Chrome-family browser; on macOS the installed Chrome app of that origin, found by its `CrAppModeShortcutURL` in `~/Applications/Chrome Apps.localized`, when there is one); `--no-open` or `ULTIMATE_NO_OPEN=1` disables opening.
- Run `pnpm add -g "$PWD"` once in the clone, then `cd ~/Projects/app && ultimate`. `ultimate [dir] [--port N] [--no-open]` starts in that project, or opens a window of it when it already runs; `pnpm start` in the clone uses the clone as the project.
- Project config belongs in `<project>/.ultimate/`: extensions, agents, skills, and optional `settings.json` (JSON object; `defaultSurface` selects the preferred surface). Discovery is built-in, user `~/.ultimate/`, then project config; later names win. User config is independent of `ULTIMATE_HOME`.
- Server facets can export `actions`, a map of async `(args, ctx)` functions callable from codemode with `tools.action({ extension, action, args? })` or from the UI by `POST /api/extensions/:name/actions/:action` with `{ args, conversationId? }`, returning `{ result }`. `ctx` has `host`, optional `conversationId`, `signal`, and `exec(command, args, { cwd?, timeout? })`; exec uses the project cwd, no shell, a 1 MiB output cap and a maximum 30 second timeout.
- `pnpm dev` runs the core standalone; the `restart` tool requires `pnpm start`.
- The browser gets a production bundle of `web/` and every enabled browser facet (`server/web.ts`), built by `server/web-build.ts` in a child process into `<home>/web/<id>/` and served precompressed; the bundler's memory goes when that child exits. While a page is open, a change to a bundled source rebuilds it about 150 ms later (a build takes about 2 s) and the page reloads onto the new `system.web.id`, resuming its view and drafts, the reading position, the focused field's caret and keys typed during the switch (`web/src/sdk/resume.ts`). With no page open a change only marks the bundle stale: the next page load gets the last bundle this process built at once and starts the build, then reloads onto the new one like any open page. A process that has not built yet (a fresh start or a core swap with a stale bundle), or a settings or trust change that changes which facets are in the bundle, still holds page loads until the build is done. A browser facet that does not build is left out: its loader rejects with the build error, so its error card shows while the rest runs, and a notice names the file; any other build failure keeps the previous bundle and raises a notice. In the server process Vite only loads server facets (`ssrLoadModule`) and watches files: no browser dependency optimizing, no HMR socket.
- A landing that changed `server/`, `shared/`, `patches/` or `pnpm-lock.yaml` restarts the host by itself (`workspaces` extension); call `restart` for a core change made any other way. `web/`, `extensions/` and `agents/` never need it. Once `server/` or `shared/` differ on disk from what the core booted with, the process holds every extension reload, web build and project trust change (one notice says so): new extension code could expect documents or contracts the running core does not have, so it waits for the new core, which loads everything at once. A page with no bundle yet gets a 503 to retry. Should the core files return to what it booted with, the held reloads run. Each swapped-in core copies the database into `<home>/backups/pre-swap-<time>.sqlite` (the newest two kept) before anything opens storage, so a migration it runs can be undone; a rollback to the old core takes none. A database whose write-ahead log is empty, as a clean shutdown leaves it, is copied as a file (a clone where the filesystem supports it, such as btrfs or XFS); otherwise the copy is a `VACUUM INTO`. `POST /api/restart` accepts the same swap; reconnect to events to observe the new generation. The supervisor type-checks and prepares a new child without storage, then waits for the old harness to close before opening the new one and resuming work. Failed checks/preparation keep the old child serving. An old child that misses its 10-second release deadline rolls the swap back, and the error names the teardown step it stalled on (the extensions whose open runs are still ending, the API or the Harness); a stopping child that misses its 10-second exit deadline gets the same line in the log before the supervisor kills it.
- A crashed child restarts with backoff. A failed boot counts as a failure, and so does a crash within 60 seconds of `ready`. After three failures in a row the supervisor serves diagnostics and retries on changes in `server/`, `shared/`, or `extensions/`.
- With Tailscale enabled, the server logs its HTTPS URL as `Ultimate: https://… (remote)` when Tailscale registers it (usually after startup), and logs again when it is no longer served; under the supervisor these are core log lines. The interactive dashboard also keeps the current remote URL at its top, with the local URL underneath, and updates it when remote access changes.
- Binds only `127.0.0.1`; `--port`, then `ULTIMATE_PORT`, then the project's `.ultimate/settings.json` `port` fix the port (taken, the start fails), otherwise the supervisor chooses the first free port from `4747`.
- `ULTIMATE_HOME` overrides state storage; the default is `~/.ultimate/projects/<basename>-<sha256(projectRoot) first 8 hex>/`. Different projects can run concurrently, each its own dedicated process, so one Ultimate can manage the others (see [One Ultimate or many](../README.md#one-ultimate-or-many)). Never run two storage owners on the same home.
- `ULTIMATE_GENERATION` defaults to `1` and labels the process in system info.
- Pi's models, settings, and auth are shared with `~/.pi/agent`; the `models` extension logs in to providers.
- `pnpm check` checks format/lint/types; `pnpm test` runs the fast in-process tests with temporary homes (about 60 s today), each scripting its model responses on Pi's faux provider (`prepareHarness({ faux })`, test-only); `pnpm test:e2e` runs the `test/e2e` folders, the tests that spawn real supervisors and instances, on a scripted OpenAI-compatible endpoint (`test/e2e/scripted-model.ts`). The core's and integration tests are in `test/`, each extension's in `extensions/<name>/test/`; pass a path to run a part (`pnpm test extensions/<name>/`). Test servers find no Tailscale CLI (`TAILSCALE_COMMAND`), so they stay off the tailnet.
- UI and behaviour are verified on a preview: `instance start` runs a clean Ultimate with every agent on `instance.model` (default `openai-codex/gpt-6.1-sol`, fast; its own home; provider logins are read from `~/.pi/agent`, never copied; Pi's `models.json` and `settings.json` are copies in `<home>/user/.pi/agent`, so a provider test edits those; its provider catalog cache, `models-store.json`, is a copy in `<home>/user/.ultimate`). Its user config is a private copy in `<home>/user/.ultimate` (`ULTIMATE_USER_HOME`), taken at start with links resolved: settings, model families, agents, skills, user `extensions/`, trust, onboarding and secrets, so a preview's clicks and edits never change the real `~/.ultimate` (a running preview does not pick up later edits to the user's extensions); only the Tailscale registry stays shared through a link. An explicit `home` must be an absolute path: `~` is not expanded. Seed it by prompting it as a user would, then look with screenshot or browser (the `verify-ui` skill has the checklist). It spends tokens; stop it when done.
- Restart flows need a supervised scratch server, since a preview runs `server/main.ts` without the
  supervisor and cannot restart. From the checkout under test, with the host's variables cleared (an agent's shell
  inherits the live server's `ULTIMATE_*`), on an empty user home so the real user extensions in `~/.ultimate` do
  not load into it:
  `H=$(mktemp -d); env $(env | grep -o '^ULTIMATE_[A-Z_]*' | sed 's/^/-u /') ULTIMATE_HOME=$H ULTIMATE_USER_HOME=$H/user pnpm start --port 4799 --no-open`.
  It reads Pi's logins from `~/.pi/agent` but refreshes provider catalogs into `$H/user/.ultimate/models-store.json`,
  as every server on a user home of its own does. It reads and writes the real `~/.pi/agent/models.json` and
  `settings.json`: test a provider or `models.json` change on a preview (`instance start` with `model: null`), never here. The home must be its own: never the project's default home, which
  is the live server's. Tailscale follows user settings, so with it on there the scratch server publishes on its own
  tailnet port (`https://<machine>:4799`, registered under the scratch home) for the user to open remotely, and frees
  only that port when it stops; the live server's address is untouched. Stop it and delete the scratch home when done.
  A state you cannot reach is reported as unverified, never faked by injecting entries.
- `tsconfig.swap.json` is the server-only type-check gate for swaps.
- `tsconfig.json` type-checks everything, browser and server; `pnpm check` runs it. File names say where code runs
  (`*.solid.tsx` and `*.web.ts` in the page, `*.shared.ts` in both), and lint keeps browser code off Node and server
  code off browser modules.
- The standalone server shuts down on SIGINT/SIGTERM; reopening resumes durable work. A supervised core ignores both
  and logs a warning: the supervisor stops it over IPC, so such a signal either reached the whole group while the
  service stops Ultimate, or came from outside (an agent's kill by port or name). Stop Ultimate through the supervisor (`pnpm start`'s process, or its service).
- Closing a server or releasing it for a core swap disposes the stacks the extensions' `onOpen` callbacks deferred their cleanups on, then closes the Harness before disposing them, so work running at shutdown stays pending and resumes
  on the next open instead of faulting on a disposed extension.

## Starting fresh

`pnpm reset [dir] [--dry-run] [--yes]` starts a project's Ultimate from an empty state. It deletes nothing: `state.sqlite`, `trace.sqlite`, parked `state.stale-*` databases (each with its
`-wal`/`-shm`), `conversations.json`,
`previews.json` and `supervisor.log` move to
`~/.ultimate/backups/reset-<time>/<home>/`, and it prints that folder and the `mv` that restores it.

- Stop Ultimate first (`systemctl --user stop ultimate`); it refuses while the
  home's `ultimate.lock` or `storage.lock` is held, and holds both while it moves files.
- Kept: settings, secrets, logins, `project.json`, the lander checkout, worktrees and `ultimate/*` branches. It lists
  worktrees with uncommitted changes and branches not merged into the project's HEAD.
- It journals its progress in `<home>/reset.json`: an interrupted reset finishes into the same backup when run again,
  and `ultimate` refuses to start while the journal exists. `pnpm restore` uses the same journal
  (`extensions/cloud/README.md`).

`pnpm restore [name|key]` is its counterpart for cloud backups: it moves the same files into
`~/.ultimate/backups/restore-<time>/<home>/` and installs a backup in their place (see "Cloud backups" in
`extensions/cloud/README.md`).
