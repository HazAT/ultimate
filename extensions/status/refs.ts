/** Status: the counts the projects rail shows for each running instance. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { Failure } from '../watchdog/refs.ts'

export type Status = {
  /** When this answer was made, epoch ms. */
  at: number
  /** Commits on origin the clone lacks, from Update's last check; absent while Update is off or cannot read the clone. */
  head?: { behind: number }
  /** Failed runs Watchdog reported since `since`, newest first, at most 20. Absent while Watchdog is off. */
  failures?: (Failure & { at: number })[]
  /** Messages waiting on the user's answer. */
  waiting: number
  /** Branches, standing agents and ownerless resident chats running a turn now, themselves or through a conversation they own. */
  busy: number
  /** Branches neither concluded nor running a turn, themselves or through a conversation they own. */
  idle: number
  /** Every discovered extension; `error` is why its server facet failed to load. */
  extensions: { name: string; enabled: boolean; error?: string }[]
}

/** `{ since? }` (epoch ms, default 24 hours ago) → this Ultimate's status. Read-only. */
export const StatusAction = actionRef<{ since?: number }, Status>('status', 'status')
