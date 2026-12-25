Lets agents search the web and read web pages through DeepSeek's Search & Fetch APIs (needs a DeepSeek model-provider login or `DEEPSEEK_API_KEY`). It provides `web_search` and `web_fetch` as a default-off alternative to `parallel`; turn it on in Settings → Extensions.

The key comes from your DeepSeek provider login when present; `DEEPSEEK_API_KEY` in the Secrets panel (⌘K → Secrets, obtained from https://platform.deepseek.com) overrides it. With `secrets` enabled, the user-global secret store takes priority over `DEEPSEEK_API_KEY` in the server environment, which takes priority over the provider login. Missing credentials produce a tool error and one process-local notice, never an in-chat credential form. The key is fetched through the model runtime at call time; the extension never reads or stores provider credential files itself.

`deepseek-web` registers the same `web_search` and `web_fetch` tool names as `parallel`, so only one of them can be on: whichever loads second fails with `web_search is already provided by …`.

Adapted from `parallel` (parameter schemas, details shapes, output limiting and renderers; MIT, Copyright (c) 2026 haza, itself ported from HazAT/pi-parallel) — see `LICENSE`. `ULTIMATE_DEEPSEEK_TEST_URL` overrides the API base only for local fake-server tests; never set it in production.

## Tools

- `web_search` queries DeepSeek's Search API (`POST /v1/tools/search`) and returns ranked pages with title, URL, date, and a summary, plus full page content when `needContent` is true. The query supports DeepSeek's operators: `site:`, `-site:`, `-term`, `-"phrase"`, `"exact phrase"`, `lang:zh,en`, `after:YYYY-MM-DD`, `before:YYYY-MM-DD`. `count` is 1–50 (default 10); `needContent` defaults to false.
- `web_fetch` fetches one public webpage URL or an array of up to 20 URLs through DeepSeek's Fetch API (`POST /v1/tools/fetch`), four at a time, and returns clean markdown per page. Per-URL failures are reported alongside any pages that succeeded; the tool is an error only when no page was fetched.

Calls are read-only and replay-safe, with a 120-second timeout and cancellation. Text output is capped at 50 KiB / 2000 lines; structured details carry results, excerpts, pages (content capped at 20,000 characters per page), and errors. For raw files, APIs, JSON feeds, and localhost, use curl instead.

## Cost and limits

DeepSeek bills $0.75 per 1,000 successful search requests and $0.75 per 1,000 successful fetch requests. Failures, empty results, and timeouts are not billed. Account rate limits are 100 QPS for search and 25 QPS for fetch. HTTP 402 means the account needs a top-up at https://platform.deepseek.com; 408, 429 and 5xx responses are transient and may be retried, while other 4xx responses are not.

## UI

`web_search` and `web_fetch` render from their `details`, collapsed while they succeed:

- **search:** the query, the top three domains, and `n results`; expanded, each result's title as a link, its domain, date, and a three-line excerpt.
- **fetch:** the URL or the top domains, and `n pages`; expanded, each page's title and source link, and its content as markdown behind a disclosure (open for a single page).
- **Failures:** counts in the header (`1 failed`) and one compact line each when expanded. A failed call opens itself to show the error with its HTTP status.
- **Missing or rejected key:** Add key (Replace key) beside the header opens the Secrets panel at `DEEPSEEK_API_KEY`; while `secrets` is off, Turn on secrets opens the Extensions panel.

The renderers request nothing from the web: links load only when followed, and fetched markdown renders without images.
