/** Watchdog cards: a failed conversation with its error, last step and retry outcome, and a provider outage. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { docRef } from '../../shared/extension-api.ts'
export type Failure = {
  conversation: ConversationId
  title: string
  error: string
  step: string
  hint?: string
  retried: boolean
  /** How many automatic continuations ran before this report, when more than one. */
  retries?: number
}

/**
 * A provider outage: several conversations failed on the same model's temporary error at once, or on the same
 * provider's network error. `down` when it is noticed, `back` once it answers again and the conversations it stopped
 * are resumed, `gave-up` when a model still fails after the retry window (a network outage never gives up), `ended`
 * when its task was aborted or its live state is gone.
 */
export type Outage = {
  /** Its task, under which `OutagesDoc` keeps its live state. */
  id: number
  /** What failed: the model as `provider/id`, or the provider when the network to it failed. */
  failing: string
  /** A network error (DNS, refused, reset or timed-out connection) caused it. */
  network?: true
  error: string
  state: 'down' | 'back' | 'gave-up' | 'ended'
  /** When the first of its failures happened (epoch ms). */
  since: number
  /** When it reached this state, or while `down` when it last probed (epoch ms). */
  at: number
  /** The conversations it holds (`down`, `gave-up`) or resumed (`back`). */
  conversations: { conversation: ConversationId; title: string }[]
  /** How many runs failed on it. */
  failed: number
  /** How many fires of recurring automations it held. */
  skipped: number
}

/** On the root: each outage's live state by its task id, kept for the last 20 finished outages. */
export const OutagesDoc = docRef<{ outages: Record<string, Outage> }>('watchdog.outages')
