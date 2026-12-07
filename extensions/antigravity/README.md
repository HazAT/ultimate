Lets Ultimate's agents delegate a task to Antigravity through `agy acp` and get the result as an input.

Install the Antigravity CLI and run `agy` once interactively to log in. Enable `acp` and `antigravity` in the Extensions tab. An agent gets the deferred `antigravity` tool when its definition names it: `addTools: [antigravity]` in an overlay or `antigravity` in its `tools` list.

## The `antigravity` tool

`antigravity { task, conversation?, wait? }` opens an ACP conversation owned by the caller in the caller's working directory and sends the task, so it nests under the caller in the sidebar like a subagent while it runs. Pass the Ultimate ACP conversation id as `conversation` to send another task to the same conversation. Only the agent that started it can continue it with this tool.

[Google's Antigravity terms](https://antigravity.google/terms), §6 (rewritten around November 30, 2026), say that “running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, …, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, …)—is permitted”. Antigravity owns its login, model and history. Ultimate sends no system prompt or transcript history and offers the caller's eligible tools over [MCP](../acp/README.md). Delegated sessions run with `--dangerously-skip-permissions`, so use a worktree if Antigravity should change files.

The caller gets one `antigravity.result` input with Antigravity's answer, the stop reason (`SUCCESS` for `end_turn`), the Ultimate ACP conversation id, and token usage if Antigravity reports it. The card links to the transcript. Concluded callers get nothing. By default the tool returns at once; with `wait: true` it waits for the outcome or a steer.

A restart interrupts a running turn and never repeats its prompt, since it may have already changed files. The `interrupted` result includes the ACP conversation id if the session started.

## Telemetry

Antigravity's "Enable Telemetry" is saved with the Google account, not in agy's `settings.json`, so Ultimate cannot read or set it. While it is on, Google may use the tasks and the code agy reads for training (terms §3, §5). Turn it off in agy's `/config`.

## Sharing

Only one person's entitlement may be used. `acp` refuses browser actions from any Tailscale login other than the machine owner's. This tool runs for whoever is behind the agent that calls it, so don't enable it on an instance others drive.

`ULTIMATE_AGY_COMMAND` overrides the executable (defaults to `agy`). Tests use a fake agy.
