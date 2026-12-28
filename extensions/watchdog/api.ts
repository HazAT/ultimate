/** Watchdog: the failed runs it reported, newest first, for other extensions to summarize, and a point that lets one extension recover a failed run. */
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Failure } from './refs.ts'

/** A reported failure and when its run failed (epoch ms). */
export type ReportedFailure = Failure & { at: number }

export interface WatchdogService {
  /** The last 20 reported failures whose run failed at or after `since` (epoch ms), newest first. */
  failures(since: number): Promise<ReportedFailure[]>
}
/** Reported failures; `want` it, since watchdog is optional. */
export const WatchdogApi = defineApi<WatchdogService>()('watchdog')

export interface RecoverService {
  /**
   * Called inside the commit that handles a failed run of conversation `id` with `error`, before watchdog decides to
   * retry or report. Return true after changing the conversation so that a new run can succeed, such as moving it to
   * another model; watchdog then continues the run at once and counts no retry.
   */
  recover(tx: Tx, id: ConversationId, error: string): Promise<boolean>
}
/** Recovery of a failed run; one extension implements it, and watchdog `want`s it. */
export const Recover = defineApi<RecoverService>()('watchdog.recover')
