Folds background work into expandable runs in every conversation.

Turn compact transcript on or off from Settings or the **Toggle compact transcript** command. In @ultimate and every other conversation, tool calls, thinking and background updates share one fold. User-facing messages and answers stay in the transcript.

While work streams, the fold shows its current phase and active step immediately. Expand it to see the individual steps.

**Live work summary** shows, while someone views the run, the thinking summaries the model already shows in the expanded transcript, scrubbed of recognized credentials. New lines roll in from below, word by word, and the run's earlier ones dim above them, up to five lines in all, with the fifth fading out at the top. A redacted summary clears them. When the model gives no summary (thinking off, redacted or unsupported), a short narrator line takes its place. It is on by default and can be turned off separately in Settings. It is unavailable when **Compact transcript** is off. The phase and active step still appear immediately, even when no summary model is available. The last line stays on the settled fold while you switch conversations in the same browser session.

The browser sends a short digest after the first meaningful work, and only refreshes it when the work changes. `narrate` accepts a run key, phase, recent steps, and optional prompt, thinking and previous line. The browser redacts recognized credentials before sending it, and the server repeats the scrub before calling the configured summary model. Redaction covers common credential patterns; it is not a guarantee against arbitrary unlabeled secrets. Do not put secrets in prompts. The action does not record its arguments or result in the call trace.

Concurrent requests for one conversation share a single model call. Refreshes are spaced by at least 4.5 seconds within a run. While a thinking summary is on screen the browser asks at most once, and only when the run has no line yet, so the settled fold has one. Recent lines use bounded in-memory caches (120 entries in the browser and server); they are never saved with the transcript.
