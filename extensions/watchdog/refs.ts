/** Watchdog cards: a failed conversation with its error, last step and retry outcome, and a provider outage. */
import type { ConversationId } from '@earendil-works/pi-durable'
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
 * A provider outage: several conversations failed on the same model's temporary error at once. `down` when it is
 * noticed, `back` once the model answers again and the conversations it stopped are resumed, `gave-up` when it still
 * fails after the retry window.
 */
export type Outage = {
  /** The model that failed, as `provider/id`. */
  model: string
  error: string
  state: 'down' | 'back' | 'gave-up'
  /** When the first of its failures happened (epoch ms). */
  since: number
  /** When it reached this state (epoch ms). */
  at: number
  /** The conversations it stopped (`down`, `gave-up`) or resumed (`back`). */
  conversations: { conversation: ConversationId; title: string }[]
}
