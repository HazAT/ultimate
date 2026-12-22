---
name: old-database-check
description: Boot the current commit on a paused copy of a real old Ultimate database inside a Linux sandbox, and prove a supervised restart or run a command against it. Use for any server, preview or measurement on copied real data, and before submitting a change to crash recovery, replay or report delivery.
---

# Check a change on an old database

A copied database still names live checkouts by absolute path, and startup work such as releasing concluded worktrees
runs even while paused. So copied data only ever opens in `run.sh`'s sandbox: never with `instance start`,
`pnpm start` or any other server.

Commit first (only `HEAD` is tested), then name a backup, never the live `state.sqlite`:

```bash
.ultimate/skills/old-database-check/run.sh ~/.ultimate/projects/<home>/backups/pre-swap-<time>.sqlite
```

It copies the backup, pauses the copy, boots a private clone under the supervisor, restarts it and ends with
`restart proven` and exit code 0. That means: paused before and after the restart, every event handler caught up, and,
once the core has stopped cleanly, the same pending tasks, two start events and no other new entry, and an unchanged
source. A change that is meant to write entries on open fails here; read the kinds it names.

A command after the backup runs in the same sandbox instead of the restart, against `http://127.0.0.1:4799`, from the
clone and with the state in `/check/state`:

```bash
.ultimate/skills/old-database-check/run.sh <backup> node my-check.ts
```

- **Inside** there is `/usr`, Node and one scratch folder (`/check`, the only writable place besides an in-memory
  `/tmp`), its own processes, and a network with nothing but loopback. No home, project, login, socket or model is
  reachable. `inside.sh` checks this first and refuses to start anything when it does not hold.
- **Output** goes to whoever reads the terminal: print ids, kinds and counts, never contents.
- **Cleanup** is automatic on success, failure, Ctrl+C and TERM. Only a `kill -9` of `run.sh` or a power loss leaves the
  folder it printed first as `scratch:`. Remove that one folder, never a pattern: others may be running. This does
  nothing while any process of its run is alive:

  ```bash
  D=/var/tmp/ultimate-old-db-<its suffix>
  flock -n "$D/lock" rm -rf "$D" || echo "still in use"
  ```

- **Limits:** Linux with bubblewrap only. If the sandbox does not start, stop and report it; there is no other way.
  Model calls, logins and anything else that needs a network cannot be tested here: use a fresh preview.
