Lets Ultimate's agents hand a whole task to Google's Antigravity agent, the unmodified `agy -p` CLI, and get its result back as an input.

Install the Antigravity CLI and run `agy` once interactively to log in, then enable `antigravity` in the Extensions tab.
An agent gets the deferred `antigravity` tool when its definition names it: `addTools: [antigravity]` in an overlay
(this repository's `.ultimate/agents/` gives it to @ultimate and coordinators) or in its `tools` list.

## The `antigravity` tool

`antigravity { task, conversation?, wait? }` starts an `antigravity.run` task on the root that runs, in the caller's
working directory and its own process group:

```sh
agy -p <task> --output-format stream-json --dangerously-skip-permissions [--conversation <id>]
```

That is all Ultimate passes: no system prompt, tools, MCP servers, model choice or transcript. agy stays the agent with
its own tools, model, settings and history, which Google's terms (December 1, 2026, §6) permit for a harness calling
the unmodified CLI as a tool or subagent. The login stays inside agy; Ultimate never reads it. Every tool permission is
granted, so agy can change and run anything in that directory: call it from a worktree when it should edit files.

The result is one `antigravity.result` input (`whenBusy: 'steer'`) to the caller: agy's terminal status (`SUCCESS`,
`ERROR`, …), its answer, its conversation id (pass it as `conversation` to continue), the error and how to fix it,
duration, total tokens and the log (`<home>/antigravity/<run>.log`, the raw stream and stderr). Concluded conversations
get nothing. Without `wait` the tool returns at once; with `wait: true` it blocks until the run ends or a steer.

A restart stops a running agy and never starts it again, since a second run would repeat its edits. The run is
delivered as `interrupted` with agy's conversation id when agy had printed it.

## Telemetry

Antigravity's "Enable Telemetry" is saved with the Google account, not in agy's `settings.json`, so Ultimate cannot
read or set it. While it is on, Google may use the tasks and the code agy reads for training (terms §3, §5). Turn it
off in agy's `/config`. The tool description and each result card say so.

## Sharing

Only one person's entitlement may be used. `acp` refuses actions from any Tailscale login other than the machine
owner's; this tool runs for whoever is behind the agent that calls it, so don't enable it on an instance others drive.

`ULTIMATE_AGY_COMMAND` overrides the executable (defaults to `agy`). Tests use a fake agy.
