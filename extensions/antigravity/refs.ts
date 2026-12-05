/** Antigravity in the browser: the result card's entry. Browser-safe. */
import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'

/**
 * The outcome of `task` delegated through `agy acp` in `cwd`, admitted once to its caller. `status` is the ACP
 * stop reason (`SUCCESS` for `end_turn`), `error` if a request failed, or `interrupted` if the turn was stopped
 * without replaying it. `conversation` is the Ultimate ACP conversation id, to open the transcript or continue it;
 * `response` is the answer and `tokens` is the turn's total if ACP reported it.
 */
export type AntigravityResult = {
  run: string
  task: string
  cwd: string
  status: string
  conversation?: ConversationId
  response: string
  error?: string
  ms: number
  tokens?: number
}
/** The `AntigravityResult` above, as the input its caller reads. */
export const AntigravityResultEntry = defineEntry<AntigravityResult>('antigravity.result')
