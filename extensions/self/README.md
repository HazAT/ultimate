Ultimate's awareness of its own code: the replay-safe `restart` tool requests a type-checked core swap from the supervisor (`pnpm start`). Failed preparation returns diagnostics while the old core continues. The tool saves the next generation before activation; replay reports the running generation or activation rollback.

A landing that changed `server/`, `shared/`, `patches/` or `pnpm-lock.yaml` restarts the host by itself on a self-hosted checkout; call the tool for a core change landed any other way. `web/`, `extensions/` and `agents/` reload without a core swap.

An isolated conversation must first land into the running Ultimate clone. Restart requires that clone to be clean and its HEAD to equal the workspace's saved landed commit; otherwise it asks you to land first. A shared conversation, including one in a project subdirectory, uses ordinary restart behavior.

Restart affects all conversations. A restart first waits for the `onBeforeLoad` callbacks (the `update` extension's install of owed packages) and is refused when one fails. The `restart` tool and `POST /api/restart` then hold scheduling and give running tasks up to 90 seconds to finish their current step before swapping. The tool excludes its own task from the wait, and stopping its conversation cancels a pending drain. Send `{ "force": true }` to `POST /api/restart` to skip waiting; reconnect to `/api/events` to observe readiness.

`web.solid.tsx` renders restart results, core-stale and web-rebuild status indicators, watch-failure cards, and the
post-reload toast. While `server/` or `shared/` changed since this core booted, the status line shows
`core changed · restart` just left of `live gen N`; clicking it restarts the host, and a failed restart turns it into
`restart failed` with the reason in a popover. While tasks drain, the status line shows **Draining…**, with a task list
and **Restart anyway** to skip the wait. While a web bundle builds, switches or fails, an ephemeral indicator
appears beside the connection status; steady-state build details live in `status-line`.
After the page switched to a new web bundle (`server/web.ts`), a quiet toast above the bottom right of the status line
names the sources that changed for 4 s, or the landing that brought them when one was recorded within a minute.

A file watch that fails (EMFILE, ENOSPC) closes and is not retried: live reload of that folder stays off until the next restart. The core records it as an error notice naming the folder, the OS error and the fix (`watchFailure` in `lib/watch.ts`); the `watch-failed` reactor sends the first one of each core process (boot included) to @ultimate as a `self.watch-failed` input card, and later ones show only in the Activity panel.
