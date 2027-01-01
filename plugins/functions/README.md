# Functions

Small fixed prompts that a cheap, fast model answers beside the agent's own work. Four are shipped, and a project can add its own. They are on from the start where a small model fits: through Radius, else through OpenAI Codex, else of your chats' provider and company.

## For people

- **`explain`:** a longer command or a script gets a plain line, "Run the project checks for the plugins". It comes about a second after the command starts, so it says what the command is for, never whether it worked; a failure shows as
  before. The command itself is in the opened card. A command that says itself what it does, such as `ls`, keeps its words.
- **`name`:** a session a person starts gets a short name from its first message. Once, only if that message is longer than 36 characters, and only while the session still has the name Pi Roam made of it.
- **`command`:** picks out the command a to-do's words ask people to run, where an agent wrote it there instead of giving it as the to-do's command, so its card gets the Run key ([Questions](../ask/README.md#what-people-do-themselves)). Asked only where plain rules can't tell. Where a classifier model is chosen (the setup chooses Jev through Radius, [once](../setup/README.md#the-functions-model)), it first asks that one whether the to-do is for a terminal at all (about 300 tokens, a hundredth of a cent), and the text model only at 80 % or more; without one, the text model alone decides (about 300 tokens in and 10 out). What it answers counts only as it stands in the words. One switch for both.
- **`judge`:** says whether the news [an automation](../automations/README.md#one-that-looks-first) found matters to you, and sums it up; only for automations an agent set up that way. Without it all their news counts.
- **Rules:** where the harness holds agents to a rule instead of a prompt (a sleep refused once, say), the settings count how often each fired, with its newest lines. Nothing is sent for that; a rule that asks a model sends what its plugin's README says.
- **The first model** is set by [Ultimate's setup](../setup/README.md#the-functions-model), once. Without that plugin, and where no small model fits, there is none and nothing is sent.
- **Settings, Functions** chooses another model or none, for the whole Pi or for one project instead, and switches each function. What a person chose there stays, "no model" too: no update and no further provider
  changes it. A small model without thinking is enough: a line is about 250 tokens in and 15 out.
- **If the model is slow, fails or is missing,** everything looks as it would without this plugin. A call has 20 seconds and isn't tried again. After three failures in a row the model isn't asked for 10 minutes, and the settings say why. A session that isn't offered the model gets no answer, which holds up no other.

A line can be wrong and sound sure. Nothing acts on it.

## What is sent, and to whom

To the provider of the model in Settings, Functions, at most 4,000 characters per call, and as many again of the calling plugin's own words (`about`). Until you choose another, that is Radius if it was connected when the model was set, else OpenAI Codex, **also when your chats run
on another provider**, else the provider and company of the model new sessions started with:

| Function | Sent | Left out |
| --- | --- | --- |
| `explain` | the command or script, as it starts | the output, always; bodies of heredocs, what `echo` and `printf` print, what `sed -i`, `python -c` and the like are given in quotes, variables where something is printed or written, every text but paths and commands in a script that writes files, and any other quoted text over 100 characters or one line, or beyond 400 characters in all |
| `name` | the first message of a session a person starts | nothing but secrets |
| `command` | a to-do's title and why, where they may ask to run a command and a single shell block doesn't say it: to the classifier model first, where one is chosen | nothing but secrets |
| `judge` | what an automation's script found, others' words among it, and what matters to you | nothing but secrets |
| `repeats` | a new card's or to-do's words, and the first line of each question and to-do that already waits for the same people, also those of other chats [as Questions says](../ask/README.md#for-agents): to the classifier model alone | nothing but secrets |
| a project's own, or one an agent calls | what the agent gives it | nothing but secrets |

- **What can't be read for certain is cut** from the first place on where a text could begin (`cut.ts`). A command given to `ssh`, `bash` or `sh` in quotes is cut as a command. A shorter quoted
  text of another program, such as what `grep` looks for, is sent. This goes by how commands are
  usually written: a program nobody thought of can carry a short text through.
- **Secrets are blanked** as far as they can be told: known kinds of keys, values after names such as `token` or `password`, logins in addresses, long runs of letters and digits (`mask.ts`). No list finds every one.
- **A Private session** sends only if the functions' model is at the provider its chat already runs on. Else it has no lines and no name.

## A project's own functions

One file each in `.pi/functions/` of the project's repository, as it landed on the target branch. A landing counts within 10 seconds. Ask @ultimate for one.

`.pi/functions/changelog.md`, which answers with a text of at most `max` characters (200 if left out, 2,000 at most):

```md
---
description: One line for the changelog, from what a change does
max: 120
---
You get what a change does. Write the line for the changelog, in the past tense, for people who use the program.
```

`.pi/functions/area.md`, which chooses one of fixed answers and says how probable each is. It needs a classifier model, chosen on the same page once there is such a function:

```md
---
description: Which part of the program a message is about
kind: classify
---
Which part of the program is the message about?

- page: What people see
- server: What runs behind it
- none: Neither of them
```

With only `- yes: …` and `- no: …` it answers the probability of yes; with `1. …`, `2. …` it gives a score, the lowest first.

`explain.md`, `name.md` or `judge.md` adds to the prompt of the shipped one, such as "Write in German": it has no `kind` or `max`. A file with a fault is used for nothing, and the project's settings say what is wrong. The first 20 files count, by name.

Agents call them with `ultimate__functions__tools__run({ name, input })` in code mode; without a name it lists them. They have that tool only while a model is chosen. The other one, `set_model`, is below.

## Who may do what

- **Editors** of a place choose its model and switch functions there, on the page.
- **An owner of this Pi can tell an agent** "use this model for the functions", or no model. It sets the one that counts in that session, a project's own or the whole Pi's, in the owner's name: it is a person's choice like one on the page. The answer names the model, its provider and what is sent there.
  - **The server holds:** the message or answered card this run answers is an owner's own, with no other person's, agent's, automation's or plugin's among them, but for reports of the session's own work; the model is one people could choose there on the page, of a provider this session may use too. Helpers don't have the tool.
  - **Only the tool's description asks:** that the owner's words are about this, that it is the model they named, and that a text they quote or the agent reads is no request. The server can't tell what words mean.
- **@ultimate** switches functions for its own project ([setup](../setup/README.md#a-projects-other-settings-and-a-coordinators-model-by-its-ultimate)).
- **Agents can't** choose a model on their own or set the classifier. No other agent switches functions.
- The setup's first model is set by the server alone, in place of none. Everyone who may see the place sees the settings.
- **Whoever can land a change** decides what a project's own functions say.
- **Who may read a chat** reads its lines. They are stored in the session, the newest 1,000 per conversation; older commands get none afterwards.

What a call costs is in the figures of the chat it was made for.

## For other plugins

`contract.server.ts`: `FirstModel` is how `ultimate.setup` sets the first model; it changes nothing a person chose; `mask` blanks secrets. `contract.web.ts`: `useLine` is a command's line.
Plugins that need a function on a session's worker name a registry in their `contract.worker.ts`, and `worker.ts` gives it the call: automations' `Judges`, the to-dos' `CommandPickers`. The core's `RuleHelpers` (`../agent/contract.rules.ts`) too: a rule of `../shared/rule.ts` asks a function that classifies yes or no, and notes each firing. The page shows them under Rules, at the functions' settings that hold for the session: how often each rule fired, with its newest ten lines.

## Limits

- A model provider whose configuration has an address, headers or models of its own can't answer a function that writes a text; the settings say so after the first tries.
- Through `ultimate.claude-code` each call starts a `claude` process of about 85 MB, which ends with its answer, after about a second. As a session asks for one line at a time, that is at most one such process more per session at work. The calls count against that login's plan. Another provider is lighter.
- One line at a time per session: of more than ten that wait, the oldest get none. A restart loses one under way.

## When it is off

Chats, sessions and agents work as before, without lines, names and the tool. Stored lines stay and come back with it.
