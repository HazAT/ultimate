/** Keep warm in the browser: its pings of @ultimate's prompt cache. Browser-safe. */
import { defineEvent } from '../../shared/events.ts'

/**
 * One ping of @ultimate's prompt cache: `read` and `written` cache tokens when it answered, `error` when it failed
 * (keep warm then waits for @ultimate's next answer).
 */
export const PingEvent = defineEvent<{ read: number; written: number } | { error: string }>(
  'keep-warm.ping',
)
