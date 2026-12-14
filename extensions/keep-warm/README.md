Keeps @ultimate's prompt cache warm while you are away, so your next message reads the conversation from the cache instead of writing it again.

## Why

Claude Code caches @ultimate's prompt for an hour (`ttl: "1h"` in `@earendil-works/pi-claude-code`); the Anthropic API
does too with `PI_CACHE_RETENTION=long`. This extension also asks for the hour on every Claude request through
`github-copilot` (pi-ai's `cacheRetention: "long"`, `ttl: "1h"`), for every agent: measured, a 6.7k-token prompt
idle for 10 minutes was read from that cache, while the same prompt on the 5-minute cache was written again. A one-hour cache write costs twice the input price, a read a tenth of it, and
each read renews the hour. After a break of over an hour a 500k-token context is written again (~$4 at API prices)
instead of read (~$0.10).

## How

- Each final answer of @ultimate on `claude-code`, Claude on `github-copilot` (or `anthropic` with long retention) starts a `keep-warm.renew` task
  on the root conversation that sleeps until 54 minutes after that answer (pi-ai's `getCacheWarmingDelayMs`).
- When it wakes it pings only while that answer is still @ultimate's newest, @ultimate has no run, your last input to
  it is under 8 hours old, the cache is still inside its hour, and pi-ai's `evaluateCacheWarming` (idle phase) says a
  ping pays for itself at the context's size. Otherwise it ends; a newer answer started its own task.
- The ping replays @ultimate's committed context as its next request would send it (with the `You are conversation
  #N.` identity), plus one line asking for `ok`, without a `sessionId`, so Claude Code runs it in a one-shot process.
  Nothing is written to the transcript; the usage is added to @ultimate's (`accountResponse`).
- After a ping it sleeps another 54 minutes and checks again. Each ping is a line in Activity (cache tokens read and written); a failed one is a red line, and the task ends until
  @ultimate's next answer. A pause holds the scheduler, so nothing is sent while Ultimate is paused.

On by default; turn it off in Settings → Extensions (`keep-warm`). Pings spend your plan, so that switch is yours.
