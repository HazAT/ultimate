/** Update in the browser: whether the Ultimate clone is behind origin, release channels, and updating it. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'

/** Release channel: `stable` tracks the latest `vX.Y.Z` tag merged into `origin/<default>`; `nightly` tracks `origin/<default>`. */
export type Channel = 'stable' | 'nightly'

/** Breaking-change markers found in `HEAD...<target>` before applying an update. */
export type MigrationInfo = {
  /** Newly added Markdown guides under `migrations/` (excluding `migrations/README.md`), sorted. */
  files: string[]
  /** `package.json` bumps the semver major version in the incoming target. */
  majorBump?: true
}

/** Which layers a range touches, by how they go live (AGENTS.md "Layers and how they reload"). */
export type Layers = {
  /** `server/` or `shared/`: the restart swap. */
  core: boolean
  /** `bin/`: a human restart of the supervisor. */
  bin: boolean
  /** `pnpm-lock.yaml` or `patches/`: an install, then a restart. */
  lockfile: boolean
  /** Anything else (`extensions/`, `web/`, `lib/`, `agents/`, docs): hot reload. */
  live: boolean
}

export type UpdateState = {
  /** The clone Ultimate runs from. */
  root: string
  /** Its default branch, e.g. `main`. */
  branch?: string
  /** The clone's HEAD commit. Absent on a preview, which never reads the clone. */
  head?: string
  /** Running semver version from `package.json` on disk, when present. */
  version?: string
  /** Incoming target's semver version from `package.json`, when behind and present. */
  targetVersion?: string
  /** Configured update channel from `~/.ultimate/settings.json` (`stable` by default). */
  channel: Channel
  /** Latest `vX.Y.Z` release tag merged into `origin/<branch>`, when one exists. */
  latestTag?: string
  /** The `vX.Y.Z` tag `stable` is targeting (when `channel === 'stable'` on a non-dev checkout). */
  targetTag?: string
  /** `true` when `channel === 'stable'` on a non-dev checkout and `HEAD` is on `origin/<branch>` ahead of `latestTag`. */
  waitingForRelease?: true
  /** `true` when `channel === 'stable'` on a non-dev checkout and `origin/<branch>` has no `vX.Y.Z` tag yet. */
  noReleases?: true
  /** `true` when `projectRoot === ultimateRoot` (self-hosted dev checkout: tracks `origin/<branch>` regardless of `channel`). */
  devCheckout?: true
  /** Commits on the active target that the clone lacks, as of the last fetch. */
  behind: number
  /** Commits of the clone's own that origin lacks. */
  ahead?: number
  /** The newest of them (at most 5), newest first. */
  commits: { sha: string; subject: string }[]
  /** 2–4 plain lines on what the range brings, from the summary model; absent without one. */
  summary?: string[]
  /** What those commits touch. */
  layers?: Layers
  /** Pending migration guides or major version bump in the incoming range, requiring `@ultimate` before switching. */
  migration?: MigrationInfo
  /** DiffsHub's view of the range, for a GitHub origin. */
  compare?: string
  /** Why Update refuses: uncommitted changes, another branch, diverged, the lander landing. */
  refused?: string
  /**
   * The only refusal is a diverged branch, and the clone is the project this Ultimate serves: `merge` asks @ultimate to
   * merge origin into it through a branch the lander lands.
   */
  merge?: true
  /** Why the last fetch failed; the counts are from the fetch before. */
  error?: string
  /** When origin was last fetched (ms), by any Ultimate on this clone. */
  fetchedAt?: number
  /** `pnpm-lock.yaml` differs from the installed packages, or the last install failed: an install is owed. */
  install: boolean
  /** Packages were installed, or `server/` or `shared/` changed in HEAD, since this server started: a restart loads them. */
  restart: boolean
  /** The last update this server made, until it restarts. */
  updated?: UpdateResult & { ok: true }
  /** A preview of another Ultimate: it never checks or updates the clone, and shows no item. */
  preview?: true
}

export type UpdateResult =
  | {
      ok: true
      from: string
      to: string
      commits: number
      layers: Layers
      install: 'done' | 'failed' | 'skipped'
      /** The install's last output lines when it failed. */
      installError?: string
    }
  | { ok: false; refused: string }

/** No arguments → the clone's update state, from the last fetch (fetched hourly in the background). */
export const StateAction = actionRef<null, UpdateState>('update', 'state')
/** No arguments → fetch origin now (bypassing the hourly gate, under the clone's lock), then the refreshed state. */
export const CheckAction = actionRef<null, UpdateState>('update', 'check')
/** `{ channel }` → save `update.channel` in `~/.ultimate/settings.json` and return the refreshed state. */
export const SetChannelAction = actionRef<{ channel: Channel }, UpdateState>(
  'update',
  'set-channel',
)
/**
 * Fetch origin, fast-forward the clone's default branch to the channel's target and install when the lockfile changed.
 * Refuses a dirty, diverged or switched clone, while the lander lands into it, and when incoming commits add a
 * `migrations/*.md` guide or bump the major version unless `{ allowMigration: true }` is passed.
 */
export const UpdateAction = actionRef<{ allowMigration?: boolean } | null, UpdateResult>(
  'update',
  'update',
)
/**
 * The user's alone: ask @ultimate to merge `origin/<branch>` into the diverged clone through a coordinator branch;
 * @ultimate's conversation id. Only while `merge` is offered.
 */
export const MergeAction = actionRef<null, { id: ConversationId }>('update', 'merge')
/**
 * Read incoming `migrations/*.md` guides pre-switch via `git show` and hand the upgrade over to `@ultimate`; returns
 * `@ultimate`'s conversation id. Only while `migration` is present and the clone is otherwise updatable.
 */
export const UpgradeAction = actionRef<null, { id: ConversationId }>('update', 'upgrade')

/**
 * The clone fast-forwarded `from..to` (`commits` commits) touching `layers`; `install` says whether packages were
 * installed. The clone lives outside storage, so this commits on its own right after the change.
 */
export const Applied = defineEvent<{
  root: string
  from: string
  to: string
  commits: number
  layers: Layers
  install: 'done' | 'failed' | 'skipped'
}>('update.applied')
/** Update was refused for `reason` (uncommitted changes, another branch, diverged, the lander landing, pending migration). */
export const Refused = defineEvent<{ root: string; reason: string }>('update.refused')
