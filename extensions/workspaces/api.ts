/**
 * Workspaces: isolated Git worktrees for conversations and the lander that merges them into their target branch.
 * Other extensions create, look up, land and discard a conversation's worktree through this service.
 */
import type { Context } from '@earendil-works/chord/context'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { git } from '../../lib/git.ts'
import type { Workspaces, workspaces } from './workspaces.ts'

type Implementation = ReturnType<typeof workspaces>

export type WorkspaceService = {
  /** The worktree of conversation `id` (path, branch, target, state), or undefined when it has none. */
  get: Implementation['get']
  /** Give conversation `id` a new worktree of `cwd`'s repository inside `tx`; throws when `cwd` cannot be isolated. */
  create: Implementation['create']
  /** Wait for an isolated conversation's checkout to be ready. */
  ready: Implementation['ready']
  /** Fast-forward the worktree of `id`'s owner to the worktree tip of subagent `id`; returns what landed. */
  land: Implementation['land']
  /**
   * Queue the clean, committed worktree of top-level conversation `id` for its lander with `divergence` (what differs
   * from the request, or 'None'); the lander reports to `id` and wakes it only when a check fails.
   */
  submit: Implementation['submit']
  /** Remove the worktree of `id` without landing it. */
  discard: Implementation['discard']
  /** Free the worktrees of concluded conversations `ids` and their descendants; returns the ones kept (busy, unlanded). */
  release: Implementation['release']
  /**
   * After a run of `id` ends, while `current(tx)` holds (no newer run took over): a branch that landed while busy is
   * concluded now when nothing is under way; when only its own work (a reply, a subagent, a background command) remains, its starter
   * wakes once with a `workspaces.still-open` input. A new run or queued input defers to that run's end.
   */
  settleLanded: Implementation['settleLanded']
  /** Run `git` with `args` in a directory; rejects with Git's message. Use it instead of spawning Git yourself. */
  git: typeof git
  /** The worktree index document (`ultimate.workspaces` on the root), for reads inside a transaction. */
  doc: typeof Workspaces
  /** Inside `tx`, check for a queue entry for `id` or a nonterminal lander in its `report` phase for `id`. */
  landingPending(tx: Tx, id: ConversationId): Promise<boolean>
}
/** Worktrees and landing; core, so `need` it. */
export const WorkspacesApi = defineApi<WorkspaceService>()('workspaces')

export { CheckRan, SubmissionFailed, SubmissionLanded, LanderReportEntry } from './refs.ts'
export type { LandedData } from './refs.ts'
export type BranchesService = {
  /** The conversation that started branch `id`, which hears that its submission landed. */
  starter(id: ConversationId, ctx: Context): Promise<ConversationId | undefined>
  /** Inside `tx`: whether branch `id` has work of its own that will wake it again, so a landing leaves it open. */
  working(tx: Tx, id: ConversationId): Promise<boolean>
}
/** What a landing asks about the branch it landed; messages provides it. `want` it. */
export const Branches = defineApi<BranchesService>()('workspaces.branches')
export type CachedCheckPass = {
  /** When the cached check passed, in Unix milliseconds. */
  at: number
  /** The cached check's last non-empty output line, when it printed one. */
  summary?: string
}
export type RecordedCheckPass = {
  /** How long the check ran, in milliseconds. */
  ms: number
  /** The trailing lines of the check's output. */
  tail: string
  /** Where the check's full log lives (for example, `lander conversation #35`). */
  log: string
  /** Identifier of the run that produced this pass. */
  run: string
  /** Commit SHA of `HEAD` before the check started; recording skips if `HEAD` moved or the tree is dirty. */
  expectedHead: string
}
export type CheckCacheService = {
  /**
   * Find a cached passing run of `command` on the clean checkout at `cwd` whose snapshot descends from `base`
   * (rejecting pre-`base` commits that happen to share the same tree SHA). Returns undefined on a miss or dirty tree.
   */
  lookup(
    cwd: string,
    command: string,
    base: string,
    ctx: Context,
  ): Promise<CachedCheckPass | undefined>
  /**
   * Record a passing run of `command` on the clean checkout at `cwd`, only when `HEAD` still matches
   * `result.expectedHead` and the working tree is clean.
   */
  record(cwd: string, command: string, result: RecordedCheckPass, ctx: Context): Promise<void>
}
/** Cached passing checks the lander reuses and populates; tester provides it. `want` it. */
export const CheckCache = defineApi<CheckCacheService>()('workspaces.check-cache')
export const tier = 'core'
