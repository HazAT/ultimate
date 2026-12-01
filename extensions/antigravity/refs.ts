/** Antigravity in the browser: the result card's entry. Browser-safe. */
import { defineEntry } from '@earendil-works/pi-durable'

/**
 * The outcome of Antigravity run `run`: `task` handed to the unmodified `agy -p` in `cwd`, admitted once to the
 * conversation that started it. `status` is agy's own terminal status (`SUCCESS`, `ERROR`, `CANCELED`, …), `failed`
 * when agy printed no result, or `interrupted` when Ultimate restarted during the run (never rerun). `conversation`
 * is agy's conversation id, to continue it; `response` its answer; `error` what went wrong and how to fix it; `log`
 * the raw stream-json and stderr; `tokens` its total token count.
 */
export type AntigravityResult = {
  run: string
  task: string
  cwd: string
  status: string
  conversation?: string
  response: string
  error?: string
  exitCode?: number
  log: string
  ms: number
  tokens?: number
}
/** The `AntigravityResult` above, as the input its caller reads. */
export const AntigravityResultEntry = defineEntry<AntigravityResult>('antigravity.result')
