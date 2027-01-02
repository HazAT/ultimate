# Automations

An automation sends a session a message later and wakes it: at a time, at an interval, when another session answers, or when its context gets full. Or it looks at something first, and only news reaches you, as a card in your Inbox, or wakes the session.

## For people

Ask an agent: "remind me in two minutes", "look at the build every weekday at nine", "keep an eye on this issue". It says which kind fits, what it costs and when it should end ([what it goes by](docs/choose.md)), and sets it up. The project's
**Automations** in the sidebar list them, where you can open one, pause it, send or check now, and delete it. There is no form to make one.

| Kind | Agent's argument | Fires |
| --- | --- | --- |
| Once | `in: "2m"` or `at: "2026-12-01T09:00"` | once |
| Interval | `every: "15m"` | each minute at the most often, each year at the least |
| Cron | `cron: "0 9 * * 1-5"`, `timeZone: "Europe/Vienna"` | at those minutes, on that zone's clock |
| Answer | `answers: <session>` | once, at that session's next final answer |
| Context | `context: 60` | when the context of the session it sends to gets that full, in percent; again only after it fell 10 points below that (for a line under 20, to half of it) |

`timeZone` is the server's when left out; `update` keeps a cron's own. When the clocks go forward, a skipped time fires an hour later. When they go back, a time that comes twice
fires once; a line for every hour fires in both.

Agents have `create`, `list`, `update`, `pause`, `resume`, `run` and `delete`, and for one that looks `try`, `runs` and `script`, in `ultimate__automations__schedule` in code mode.

## One that looks first

A script looks at each time. It costs nothing, and without news nothing happens. If the agent added that part, a small model first reads the news, says whether it matters to you and sums it up.
An automation without a model is no less: all its news counts. The agent that makes it chooses where news goes: to your Inbox, and no agent wakes, or to the session, which it wakes, for what needs work before anybody hears of it.

| A run ends as | Means | Tells you, or wakes the session |
| --- | --- | --- |
| Nothing new | the script found none. Those in a row are one line, with the time of each | no |
| Not for us | the model: something happened, and it has nothing to do with you. With its reason | no |
| Update | the model: worth a line, nothing to do | no |
| Relevant | the model: you want to know, or have to do something | yes |
| News | no model judged it: none was asked, or it gave no usable answer, and then the run says why | yes |
| Could not look | the script failed, with its reason. The next look starts from the same point | after four in a row, below |

- **Its page** shows what counts as news, what the model is asked, the script, and every run, opened with what others wrote. An agent changes any of it when you ask.
- **A model can be wrong.** What it held back stands in the runs with its reason and never folds away.
- **Nothing is lost or told twice:** what the script has seen, the run and the order to pass its news on are stored in one step. A look cut off by a crash is done again from the same point.
- **The first look** only notes what there is. A new script gets what the old one had seen.
- **Runs are kept** for 90 days, and 500 at most of each; looks without news in a row share one, up to a hundred.

### The cards in your Inbox

They reach the person the automation runs for, whoever set it last, and nobody else. No chat shows them, and no agent hears of them unless you say so, but for one that can't look or a sign-in that is gone:
those wake the automation's session too, once for each stretch of failures, with why the last look failed, since when and how many looks. A message of the plugin's, in nobody's name; its agent finds out why and tells you what it would change,
as changing a script takes your word.

| Card | When | Its keys |
| --- | --- | --- |
| News, to read | the script found some, and the model, if there is one, says it matters | open its page, **Hand to agent**, **Seen**, **Less like this…** |
| It can't look, to read | four looks in a row failed | **Have it repaired**, **Seen** |
| A sign-in is gone, to do | the script says so, at the first time | **Run**, which signs in again in a terminal of your own ([`ultimate.ask`](../ask/README.md#what-people-do-themselves)); it looks again right after |
| Still needed?, to answer | nothing reached anybody for 30 days | **Keep watching**, **End it** |
| It has ended, to read | the script says that what it watched is over | **Seen** |

- **What is only to read is quiet:** a blue dot, on the Inbox too. What waits for you is an amber number.
- **A failure's card goes by itself** once a look works, and comes once for all failures in between. So does the one about a sign-in; dismissed, it comes again only after a look that worked.
- **Hand to agent** gives the session's agent the news as others wrote it. That counts as nobody's order: what a tool does only for a person who asks is refused in that run.
- **Less like this…** and **Have it repaired** are your own message to that agent, in your name. It holds your words, the automation and the run's number, and nothing others wrote.
- **Without an answer to "Still needed?"** it pauses at the first look 14 days later, and stays in the list. Kept, resumed or changed, it is asked about again after another 30 days. Only automations that look are asked about.
- **Ended** ones, by you or by themselves, stay in the list with their runs until you delete them.

**The script** is JavaScript, stored with the automation and run by the server's Node, as the server's user on this device: with your sign-ins, like a command an agent runs. It has 2 minutes, 1 GB of memory (where systemd runs the Pi), 1 MB of output and an empty folder of its own; two run at once.
It is meant only to read. **Nothing enforces that:** a program such as `gh` can write with the same sign-in.

**The model** is the one of [Settings, Functions](../functions/README.md), by the function `judge`, which can be switched off there; a project adds to its prompt with `.pi/functions/judge.md`. It gets the news, at most 3,800 characters, and what matters to you. It has no tools. To ask it, the
session's process starts if it sleeps, but no agent does. A Private session sends only to the provider its chat runs on.

**What strangers wrote** is data: it can't change the script, the page draws it as plain text, and the agent is told that it is no instruction. Of news that went to your Inbox, agents see only that there was some, in the list and the runs too, until you hand it over; why a look failed they can read, to repair it. An agent that gets news still has its tools, `bash` among them. What it can't do is act in your name: see below.

## What a fire does

- It puts one message into the session's main conversation and starts the session if it sleeps. A busy one reads it after its run. The message names the automation, its
  schedule and who set it.
- **It arrives once,** also across a restart. What came due while the server was down is one message after its start.
- An answer is noticed within 2 seconds. After the computer slept, a time can be up to 30 seconds late.
- **Its session is archived:** the automation pauses at its next fire and says why. Restoring the session doesn't resume it. **Deleted:** its automations go with it.

## The hint about a full context

From 40% on, the bar below the message box of @ultimate's main chat, and of Ultimate's above the projects, that says how full the context is (`ultimate.context`) stands out in colour. A press opens
its panel, which then begins with **Self-improve, then compact** and **Compact now**. Each sends that as your message; what @ultimate does then is in
`ultimate.agent`'s README.

- Closing the panel sends nothing, and the hint stays.
- **Not this time** sends nothing either, and takes the hint away.
- A press on one of the three buttons counts for everybody. The hint comes again once the context fell more than 10 points below the line and passed it anew.
- It is the automation "Compaction nudge" of the project: an Editor can pause it there with its switch, or change the percentage in what its row opens. It can't be deleted. Ultimate above the projects has its own in the Automations at the top of the Pi, which the menu of its row in the sidebar opens; only owners see it there, as only they read that session.
- People who may write to the session get the hint, and nobody while `ultimate.context` is off.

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
| Change, resume or run | no | those they made or set | all |
| Pause or delete | those they made or set | those they made or set | all |

- **A Viewer** has them from before, when they could write here. The page then offers only the two that stop one.
- **It runs on the right of whoever set it last.** If that person may no longer write to the session, it sends nothing, pauses and says why.
- **An agent acts for the person who asked it,** and both need the right. That is whoever wrote to it or answered its question last. An automation's message counts as from the person it runs for.
- **Where it goes by the words of several people, it does only what each of them may:** whoever answered and whoever wrote what the question came from, all who wrote since its last final answer, and, once a message brought along what people said to each other, all who chatted here before. After an answer to a question by Pi Roam's own tool, which `ultimate.ask` replaces, that is all who ever wrote here. What it sets then
  stands on the right of all of them, at each fire too. It is that of the person the agent acted for: they alone may change it as their own, and its cards go to them.
- **A request ends with the agent's final answer.** What wakes the agent later, such as a helper's report, a test's end or a landing, has nobody's right: it can set, change and delete plain automations as far as whoever asked for the work before may, and no
  script. Set so, an automation's own message lends nobody's right either. A report that comes while the agent still works belongs to the request.
- **A card** is answered by the person it was sent to, while they may write to the session. It is taken back when they no longer may, at the next look, and when the automation is deleted. As with every request of Pi Roam's, what they were sent stays in their Inbox's History.
- **News counts as from nobody,** handed over by a person or not. In the run it wakes, tools that act only on a person's or an owner's word refuse, and no script can be set, changed or taken away. Nor can an agent in a run nobody asked for send an automation that counts as from a person before its time.
- **A script** is set and changed only by an agent, in a run a person asked for, while that agent may run commands on This device. Such a run begins with that person's own message, their answer to the agent's card, or an automation that runs for them, and ends with the agent's final answer: a helper's report or a landing that wakes it afterwards isn't one, nor is another session's agent passing on their words. A refusal says which of the two was missing: a run a person asked for (the agent then asks them to say it in a message of their own) or the agent's commands on This device. It is asked again before each look; without it the automation pauses and says why. An Editor who
  resumes one has it run on theirs, with the agents of its session. Whoever may read the session now can read the script, its runs and the news, nobody else, not even who set it.
- Waiting for a session's answer needs the right to read that session.
- **What it can't know:** Pi Roam doesn't tell the server which person caused a run. The server reads it from the call's chat, as crew does (`plugins/shared/asked.ts`), so a message by somebody else during a run counts for the
  rest of that run, which then does only what both may.

## Limits

- A project's list holds 200. Deleting the list deletes all of them, also those of Private sessions whoever deletes it can't see.
- Each run with news is a card of its own. One nobody touches goes after 90 days.
- A sign-in's command needs an Editor who may use This device, and an agent there that may. Else, or without `ultimate.ask`, the card says what is wrong and has no **Run**.
- No other events start one, and none reaches another Pi. A script runs on This device alone.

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

**A look of the plugin's own.** With `look`, the automation doesn't send its text: at each fire it runs the plugin's own code, contributed to `OwnLooks`, and stands in the project's list like any other, with its schedule, the
last run's line, the switch that pauses it and **Check now**. It needs a time and `for` with a person, whom its cards reach; people can't delete it, and no agent gives it a script.

```ts
self.contribute(OwnLooks, { plugin: "acme.reports", look: async ({ key, fire }, ctx) => ({ line: "12 reports sent" }) });
await automations.ensure({ ...asAbove, for: owner, look: { rule: "reports can't be sent for a day" } }, ctx);
```

- **What it answers:** `{ line, news? }` or `{ failed }`. News go where `look.to` says (the Inbox when left out); a line without news is an update that tells nobody; neither is "nothing new".
- **A failure** is tried again within the hour. Once looks have failed for a day the person gets the card of a look that can't look, once, and it goes by itself once one works. It is never asked whether it is still needed.
- **A look may take hours.** A restart of the Pi or a reload of the plugin cuts it off; it is asked again with the same `fire`, so it can go on or answer from what it keeps. Fires meanwhile are taken into it.
- **Paused**, it doesn't fire, and a look under way counts no more once it ends: the plugin reads `read` to rest its own work meanwhile.

`contract.web.ts`: `isToRead` tells a card that is only to read from a request that waits.

`contract.worker.ts`: `Judges` is where a plugin on a session's worker offers the model that judges news; `ultimate.functions` does. Without one all news counts.

## When it is off

Nothing fires, its cards leave the Inbox until it is back, goals (`ultimate.goals`) get no reminder, and the hint about a full context is gone. What was set up stays, and what came due meanwhile arrives as one message each once it is on again.
