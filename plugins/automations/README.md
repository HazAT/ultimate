# Automations

An automation sends a session a message later and wakes it: at a time, at an interval, when another session answers, or when its context gets full.

## For people

Ask an agent: "remind me in two minutes", "look at the build every weekday at nine". The project's **Automations** in the sidebar list them, where you
can pause them, send one now or delete it. There is no form to make one.

| Kind | Agent's argument | Fires |
| --- | --- | --- |
| Once | `in: "2m"` or `at: "2026-12-01T09:00"` | once |
| Interval | `every: "15m"` | each minute at the most often, each year at the least |
| Cron | `cron: "0 9 * * 1-5"`, `timeZone: "Europe/Vienna"` | at those minutes, on that zone's clock |
| Answer | `answers: <session>` | once, at that session's next final answer |
| Context | `context: 60` | when the context of the session it sends to gets that full, in percent; again only after it fell 10 points below that (for a line under 20, to half of it) |

`timeZone` is the server's when left out. When the clocks go forward, a skipped time fires an hour later. When they go back, a time that comes twice
fires once; a line for every hour fires in both.

Agents have `create`, `list`, `update`, `pause`, `resume`, `run` and `delete`, in `ultimate__automations__schedule` in code mode.

## What a fire does

- It puts one message into the session's main conversation and starts the session if it sleeps. A busy one reads it after its run. The message names the automation, its
  schedule and who set it.
- **It arrives once,** also across a restart. What came due while the server was down is one message after its start.
- An answer is noticed within 2 seconds. After the computer slept, a time can be up to 30 seconds late.
- **Its session is archived:** the automation pauses at its next fire and says why. Restoring the session doesn't resume it. **Deleted:** its automations go with it.

## The hint about a full context

From 40% on, the bar below the message box of @ultimate's main chat that says how full the context is (`ultimate.context`) stands out in colour. A press opens
its panel, which then begins with **Self-improve, then compact** and **Compact now**. Each sends that as your message; what @ultimate does then is in
`ultimate.agent`'s README.

- Closing the panel sends nothing, and the hint stays.
- **Not this time** sends nothing either, and takes the hint away.
- A press on one of the three buttons counts for everybody. The hint comes again once the context fell more than 10 points below the line and passed it anew.
- It is the automation "Compaction nudge" of the project: an Editor can pause it there or change the percentage under ⋯. It can't be deleted.
- People who may write to the session get the hint. Ultimate above the projects has none, and nobody has one while `ultimate.context` is off.

**By itself.** While the hint stands and nobody writes, @ultimate does the first of the two by itself 50 minutes after its newest request; the panel says at what time. An hour after that request
its prompt cache is gone, and the next message would write the whole conversation into it anew.

- **Only where the cache lasts an hour,** as the provider's own figures for the newest answers say (`cacheWrite1h`): Claude Code always, Anthropic and Bedrock with long retention.
  Elsewhere, and after a change of the model, the hint only offers.
- **Anything that has @ultimate answer starts the time anew,** also a report or a reminder. While it works or somebody types it waits, at most until 58 minutes after the request. Then it is
  too late, and nothing happens by itself, as after a night with the computer asleep.
- **Once, until the context has filled again.** **Not this time** calls it off until then, and pausing the automation turns off both, the hint and this.
- The message in the chat is the plugin's, in nobody's name. A pass spends some of your plan and may bring you a card with proposals. @ultimate starts none, and only compacts, where there is
  nothing to learn from or no pass can start.

## Who may do what

By the role at the session the automation sends to:

| | Viewer | Participant | Editor, Admin |
| --- | --- | --- | --- |
| See its automations and who made them | yes | yes | yes |
| Make one | no | yes | yes |
| Change, pause, resume, run or delete | no | those they made or set | all |

- Who made or set one can still pause and delete it as a Viewer.
- **It runs on the right of whoever set it last.** If that person may no longer write to the session, it sends nothing, pauses and says why.
- **An agent acts for the person who asked it,** and both need the right. An automation's message counts as from the person it runs for.
- Waiting for a session's answer needs the right to read that session.
- **What it can't know:** Pi Roam doesn't tell the server which person caused a run. The session reads it from its chat, so a message by somebody else during a run counts for the
  rest of that run.

## Limits

- A project's list holds 200. Deleting the list deletes all of them, also those of Private sessions whoever deletes it can't see.
- No other events start one, and none reaches another Pi.

## For other plugins

`contract.server.ts`, for server code only. It is trusted and checks no caller:

```ts
const automations = await ctx.get(Automations, {});
await automations.ensure({ plugin: "acme.reports", key: report, title: "Reports", session, name, text, schedule, for: actor }, ctx);
await automations.pause({ plugin: "acme.reports", key: report }, ctx);
await automations.remove({ plugin: "acme.reports", key: report }, ctx);
```

`ensure` makes the automation of this key or brings it in line; the same call again changes nothing. A pause stays unless you give `paused: false`. `for` names the person or agent whose right is checked at each fire. Left out, it
runs on the plugin's own.

## When it is off

Nothing fires, goals (`ultimate.goals`) get no reminder, and the hint about a full context is gone. What was set up stays, and what came due meanwhile arrives as one message each once it is on again.
