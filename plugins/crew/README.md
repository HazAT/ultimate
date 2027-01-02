# Crew

How agents work in a project that has @ultimate (`ultimate.agent`): shared principles, helpers with a role, long tests in the background, and rules on
which sessions of other projects an agent may reach.

## What it does

- **Principles.** Each main conversation of such a project is told how work is done there and how to write to people. Subagents don't get that; a
  role tells them what they are part of. The rules for changing files go to everyone but @ultimate, which changes none.
- **Looking things up.** The principles have agents check on the web what is current before they rely on memory, and helpers are told the same in a line. A helper has only `curl` and `gh` for it, unless its starter gives it more tools.
  What it may cost and how to stop it: [the main page](../../README.md#what-agents-look-up-on-the-web). Ultimate above all projects may search freely too: an MCP tool that is plainly a lookup by its name (`search`, `fetch`, …), or a web search or fetch even where it costs (`tools_webSearch_run`), needs no owner's run.
- **The guard.** `write` and `edit` are refused to @ultimate and its helpers, since changes go through branches. `bash` can still write: there only the
  prompt speaks against it, with one exception: repairing the Pi itself while no branch can land. While
  it can't be found out whether a session is @ultimate's, both tools are refused.
- **A helper's tools.** A subagent started without a list of `tools` gets `read`, `write`, `edit` and `bash`, not all its starter has; one of @ultimate's only `read` and `bash`. `tools: null` gives
  it all of them. A fork keeps its starter's.
- **A command ends after 10 minutes** where an agent gave it no `timeout`, on every machine, in every session of the Pi, for helpers and in code mode too. The agent gets the output so far and reads why. One that it gave a `timeout` keeps that, a longer one too. In the main conversation of a project's @ultimate and of Ultimate above all projects a minute is the most (below). Any command that hangs ends earlier ("The watchdog").
  What the command put into a process session of its own (`setsid`, a server that detaches itself) goes on, as after Stop. Terminals, `test` and the lander's checks have limits of their own.
  When it began and its limit go to the command's card with it (its details, which the model doesn't see), so the card can count (`../transcript/README.md`).
  **Which step runs:** a command of several steps on the machine the Pi runs on gets a DEBUG trap in front of its first line (`../shared/command-trace.ts`). It writes each simple command's time, line and words to a file in the temporary folder, which is read
  each second, matched to the card's steps and removed at the end. `$?`, `$_`, `PIPESTATUS`, `set -e`, `set -x` and the output stay as without it, and line numbers too; the trap goes after 300 commands, and one the command sets itself replaces it. Only `trap -p`
  and `ps` show it. One step, a command that can't be read into steps, another machine or Windows: nothing is put in front; a bash older than 5 skips it.
- **Tools** for main conversations, `ultimate__crew__tools__…` in code mode. Each can be switched off in a place's Settings, under Agent tools ("Crew"):
  - `test({ command, timeout? })` runs a long command in the background. Its result wakes the agent. A branch's own session (`ultimate.branches`) calls it directly, as `crew_test`. A project's @ultimate and Ultimate above all projects don't have it
    (below).
  - `cancel({ run? })` ends one run of the session; without `run` the one that is going, and when several are it refuses, naming each. It answers which it stopped. Only a removed session has all of its runs ended.
  - `role({ role, task, files?, background? })` prepares a helper for Pi Roam's `spawn` (`background: true` leaves out `once` and its answer's `schema`, so the helper reports by message); `files`, relative to the caller's folder and read at the call, follow the task whole (`shared/handed.ts`), so the helper needn't read them.

## What a project's agents get

Agents in a project with @ultimate get the tools of their project, not all of this Pi's (`profile.ts`). Ultimate above all projects, and sessions outside projects, keep everything.

- **Every agent of the project:** Pi Roam's and Ultimate's tools, the plugins found in the folder of the project's repository, MCP servers at the project or below it (and those of its `.mcp.json`), and of Radius's MCP server its web search and fetch (`tools_webSearch_run`, `tools_webFetch_run`).
- **Withheld:** the tools of plugins from elsewhere (another project's folder, a Pi-wide install) and of MCP servers above the project, such as Radius's billing, API keys and budgets. Code mode's list leaves them out, a search for tools doesn't find them, and a call is refused, from helpers and threads too whatever they were given. One line at the end of the list names what is withheld and the way to it.
- **The Repository setting `tools`** ("Tools from elsewhere" in its Settings) names what the project's agents get all the same: a group by the name agents call it, or single tools of one, a line each. @ultimate sets it with its `repository_settings`, under the same rules as the other settings.
- **Coordinators get less:** of Pi Roam's and Ultimate's groups only those the work of a branch calls: their branch, tests and helpers, asking, agent to agent (the way to @ultimate), the places' things, widgets, documents, boards, terminals, port forwards, model tools, review comments, automations, functions and the docs. Settings and switches of places, plugins, MCP servers, sessions and models are withheld from them. A new session by `handoff` is the same session, with the same tools.
- **More for one coordinator:** it asks @ultimate by the group's name, as the refusal says. @ultimate gives it with `give({ branch, tools })`, the whole list for that branch, from the coordinator's next request on, also in the middle of its work; only what the project's agents have, so a tool from elsewhere needs the Repository setting first. Given right after `start`, it may still miss the branch's first request.
- **What it can't see:** Pi Roam's Settings still show a plugin's or server's tools as on; only the Repository's row says what is withheld. A tool of a server whose name matches no held server (a file server of the project) counts as the project's.

## Side conversations

A session somebody starts with the + beside "Sessions" is one, in a project with @ultimate: to brainstorm, to ask, to try something. Its start screen says so, with three keys that put the start of a message into
the box. Its agent is told the same. It knows the project's rules and memory, not @ultimate's chat.

- **Its chat starts with a card** in place of "Start of conversation": who one talks to (Ultimate in this project, a side chat), what its agent was given (the parts of its system prompt, its tools and skills,
  the project memory, its context at the start: those of a coordinator's handoff card, folded), and that real work goes up to @ultimate with "Hand off to @ultimate". Its tab, its row in the sidebar and the line above its answers
  have @ultimate's U in grey. A chat with a [specialist](../specialists/README.md) starts with such a card too, in its colour, and so does @ultimate's own chat, and that of the Ultimate above all projects, in purple: what
  it is and how one works with it. The card stands only at the very start of a chat.
- **Beside the Ultimate above all projects:** a session of the Pi's own, outside the projects, gets the same card, sign and line, and the way to Ultimate; there work for a project goes to that project's @ultimate. Only owners are
  told of that Ultimate, so for others it is a plain session. It is for a one-off question beside Ultimate's long chat, and while owners alone read it, its agent is told so and reads what Ultimate reads ([below](#a-side-chat-beside-ultimate)).
  It has no draft: what should last goes up as its agent's report, or as the owner's own message that begins with Ultimate, picked behind @ ([below](#writing-to-another-agent-with-)).
- **Pi Roam has no part for the start of a chat,** so the card is put on the page right after its line, in the pane of the session's main conversation (`entry-card.tsx`). Where that line changes its name, Pi Roam's line stays.
- **Handing off.** "Hand off to @ultimate" below the message box, or the same in your own words, has the agent write a draft: what is wanted, what was decided, what is open. You change it in its card and send it. What you
  changed stays in your browser until then. It arrives in @ultimate's chat as your message, with the way back to the session, which goes on as before. The agent isn't told whether you sent it.
- **Who may:** people who may write both in the session and to @ultimate. A draft goes once, whoever sends it.
- **In whose name:** the server takes the text and the sender from that person's own signed-in call. An agent can only draft. The code of plugins on the page runs as whoever is signed in, here as everywhere in Pi Roam. @ultimate is told that an agent wrote the draft.
  It opens nothing that needs an owner's own typed words, as setting models or looking into another project.
- **Who reads it:** everyone who can open @ultimate's chat, also when the session is Private; the card says so. The session's name isn't sent. Its id is, and the page shows the name only to who may open the session.
- **Files are asked, not enforced:** the agent is told to try things in a scratch folder, to give lasting changes to a branch or @ultimate, and to change the project's own folder only when somebody says so there. `write` and `edit` work.
  Changes there that aren't committed stop a landing that touches the same files, and have `ultimate.loader` wait.
- **Sessions of branches, chats with a [specialist](../specialists/README.md), @ultimate's own, and projects without @ultimate** get none of this. Without a repository its agent isn't told of branches.
- **The tool,** `draft_for_ultimate`, stays where the crew tools are switched off, as the key and the agent's words do.

## Writing to another agent with @

In a session's main chat, a message that **begins** with `@` and another agent's name goes to that agent, as your message, and its answer comes back into this chat. Anywhere else in a message the name only says whom you mean, and the agent here answers.

- **Whom:** the @ultimate of another project, this project's own from any other session of it, its open coordinators, and Ultimate above all projects. The list behind `@` has those you may write to, before people and files.
- **A [specialist](../specialists/README.md) of the project** you write in, by its name and sign, where you may start a chat with it (Editor and up). The message starts a new chat of it in your name, as its row's + does (or takes your last one there while nobody wrote in it), and the answer comes back here as any other's. To go on with it, open that chat from the card. Not from its own chats, and not those of other projects.
- **The line above the message box** says where the message goes before you send it. "Ask the agent here instead" keeps it here. What you quote first doesn't change whom a message begins with. Nothing leaves for an agent the line didn't name.
- **Whose words:** your page sends it over your own connection, by Pi Roam's rules for what you may do there. It counts there as if typed there. No agent can bring one about: the server only waits for the answer.
- **One message, one answer.** Pi Roam records which answer settled which message, and only that one is taken, also when others write there, the agent is at work or the Pi restarts. Where one answer settles several messages, the card says so. Where none can be told for certain it says that.
- **The answer wakes nobody.** The agent here reads it with the next message somebody sends.
- **It asks back, fails, is stopped, archived or deleted:** the card says so. What follows a question of its stays in that chat.
- **Who reads it:** the answer and that agent's name stand here only if everybody who may read this chat may open the other one, and that one isn't Private. Else the card says only that it answered, and whoever asked can bring the answer in. That of Ultimate above all projects is never shown by itself.
- **There** the message ends with a chip that leads back; it names this chat only to those who may open it.
- **The connection breaks:** the page tries for a minute, then puts the words back into the box. Sent again from there unchanged, in any tab and after a reload, it is the same message and doesn't arrive twice. Written anew it is another one.
- **Files and pictures** go along if that agent can read them. If not, nothing is sent, and the message box says which one.
- **In threads, on the start screen and on question cards** a name only names.

Limits: an answer that comes while you are elsewhere marks nothing as unread. Pi Roam's own entries, its models among them, still stand in the list behind `@`.

## Helpers

| Role | For | Tools | Answers |
| --- | --- | --- | --- |
| `reviewer` | reading a range of commits for faults | `read`, `bash` | findings as data; the call waits |
| `tester` | trying something in a running app, recording what moves and watching it | `read`, `bash`, `write`, `video_view` | a verdict as data, with seconds in a clip; the call waits |
| `scout` | answering a question about the code | `read`, `bash` | text; the call waits |
| `worker` | making one commit | `read`, `bash`, `write`, `edit` | a message when done |
| `designer` | making one commit on how something looks | `read`, `bash`, `write`, `edit` | a message when done |

```ts
return await tools.pi__subagents__tools__spawn({
	name: "review-1",
	...(await tools.ultimate__crew__tools__role({ role: "reviewer", task: "Review d121672..04b0ca1. …" })),
});
// { result: { findings: [{ file, line, severity, why }], blocked: "" } }
```

That the reviewer and the scout change nothing is asked of them, not enforced: they have `bash`.

## Model families

Which model and thinking level Ultimate, the coordinators and each kind of helper run on: **review** (reviewer, tester), **fast** (worker), **tiny** (scout) and
**design** (designer). It is one setting for the whole Pi, "Model families" in its Settings, also behind "Their models" on the Agents page. As shipped all are empty.

- **Ultimate** is one long session, so a change moves the sessions that are there, from their next answer on; one above all projects goes by the whole Pi's. New ones start on it.
  A model somebody picks in the chat stays until the setting changes. Empty, each keeps the model it has, and a new one takes the place's Session defaults.
  Another model reads a long chat without the prompt cache once, so that answer costs more.
- **Coordinators** start on theirs, whoever starts them; those at work keep what they have. Empty, they take the model of whoever starts them. A branch that a specialist's chat
  starts runs on that specialist's own model, where people set one for it (Agents page, or the tool below), before this row; its helpers go by their families as always.
- **Fallback** is where a coordinator goes whose run failed because its model isn't available (Pi Roam's `no_model`, after its own wait of a few seconds). It is moved to this model, told to go on,
  and whoever started it gets a note: the old and the new model, the provider, which reads its whole chat from then on. It stays there until somebody moves it back. Nothing moves it
  for another failure: an error the model answered, a rate limit Pi Roam waits out, a refusal. Empty, one not offered to that session, or the one it is on already: it stops, as before.

- **What wins for a helper:** a model the agent names for that one helper, which it does only when a person asks, then the family's, then the model of whoever starts it.
- **A project can have its own** with "Override here". They replace all seven: one left empty there is empty, whatever the whole Pi has.
- **A change counts from the next helper on.**
- **A model that isn't offered** starts nothing. The agent, or the person who makes an @ultimate, is told which one it is. An @ultimate that is there stays on its model until the one set is
  offered; the Agents page says "not available" meanwhile.
- **Who may set it:** Editors of the whole Pi for all of it, Editors of a project for that one, on the page. An owner of this Pi can also tell an agent (below). No agent may on its own.
  @ultimate may put one coordinator whose model fails on a model chosen here ([setup](../setup/README.md#a-projects-other-settings-and-a-coordinators-model-by-its-ultimate)).
- Another company's model reads your code too.
- **Speed:** a row on a GPT model through OpenAI Codex has a key Standard, Fast (and Ultrafast where the model has it). Its agents' requests then ask OpenAI for that
  speed, while they run on that row's model: answers come faster, and the ChatGPT plan's limits go faster too, Fast 2 to 2.5 times, Ultrafast 6 times (OpenAI's Codex
  pricing, "Speed multipliers"). The page says so under the table. Which model offers which is a list in `families.ts`, from what OpenAI's Codex service listed on 31 Dec 2026:
  Ultrafast only on GPT-6.2 Sol, and only on plans that have it; one without it gets standard speed without a word. The service takes Fast as `service_tier: "priority"` and refuses `"fast"`.
  A helper's family is read from the role its first message names; a coordinator counts as the coordinators' row or, moved there, the fallback's. Radius has no speeds; a chat
  with a specialist, a side chat and an agent moved to another model run at standard speed. An agent can't set the speed with the tool below; only the page can.

### By telling an agent

"Run the reviewers on X", "put the coordinators on Y, high thinking", "no model for the scouts any more": an owner writes that in any session, and its agent sets it with `ultimate__crew__families__set`. The rows not named stay.
It sets the setting that counts in that session, a project's own or the whole Pi's, in the owner's name. The answer has, for each row, the old and the new model with their thinking level and provider, from when on it counts, and whether for the
whole Pi or one project.

- **The server holds:** the message or answered card this run answers is an owner's own, with no other person's, agent's, automation's or plugin's among them, but for reports of the session's own work (a helper, a branch, a test), which alone are
  no such message. The model is one people could choose there on the page, of a provider this session may use too. All rows are looked up first and set in one step, or none is. Of an old model whose provider is withheld from the session, the answer has the model and not the provider.
- **Only the tool's description asks:** that the owner's words are about this, that it is the model they named, and that a text they quote or the agent reads is no request. The server can't tell what words mean.
- **A name counts only whole,** a model's name or its id. One that is unknown, or that several providers offer, changes nothing, and the agent gets those that fit.
- **"Only here" or "everywhere"** is refused where another setting counts: an agent makes no project its own models, and sets the whole Pi's from no project that has its own.
- **Without a thinking level** the row keeps the one it has, else it is `medium`, as on the page; where the model can't, its lowest.
- **Who has the tool:** the main conversation of every session, and forks and threads beside it, as with the functions' `set_model`: helpers don't, nor does anybody where the setting is disabled.
- **One specialist's own model:** "Triage on X" sets it with `ultimate__crew__families__set_specialist`, held as above, where the Agents page keeps it and only where that owner could choose it there
  (Editor of the project). It counts for that specialist's new chats and the branches they start; `null` gives it back to its file's family.

First values can come from the Pi's own `pi.json`. They fill only what has no model; `ultimate`, `coordinator` and `coordinatorFallback` are names there too. What somebody emptied stays empty until the value in the file changes:

```json
{ "kinds": { "ultimate.crew.families": { "value": { "tiny": { "provider": "<the provider's id>", "model": "<the model's id>", "thinking": "medium" } } } } }
```

## A project's own agents

A project can have helpers of its own, and add to the five above: one file each in `.pi/agents/` of its repository. Ask @ultimate for one, or
write the file yourself. It lands like any change and counts from then on.

A new helper, `.pi/agents/migration-reviewer.md`:

```md
---
description: Reviews changes to stored data. Can older versions still read it?
tools: read, bash
family: review
---
You review changes to what this project stores. Read the range in your task, then every place that reads the same data.
End with `safe` or `not safe`, and why.
```

An addition to a shipped one, `.pi/agents/reviewer.md`:

```md
---
description: Block only on concrete problems, never on style.
---
In this project a query without an index is a P1.
```

- **The file's name is the helper's:** small letters, digits and dashes, a letter first, at most 40. `name:` may repeat it.
- **`description`:** one line, at most 200 characters, without `<` or `>`. People read it on the Agents page, and agents pick by it. An addition may leave it out.
- **`tools`:** one or more of `read`, `bash`, `write`, `edit`. Whoever starts the helper can add more for a task. It never gets one they lack themselves.
- **`family`:** the model family it starts on, `review`, `fast`, `tiny` or `design` ("Model families"). Left out, it runs on its starter's model.
- **The rest is what it is told,** after the sentence every helper gets and before its task.
- **A shipped helper's name only adds:** its own text comes first, and its tools, its family and the form of its answer stay. `ultimate` and `coordinator`
  take no additions; what they should know belongs in `AGENTS.md`.
- **Limits:** the first 20 files by name, 20,000 bytes each. No other fields, so no `model:`, and no values over several lines.
- **A file with a fault** is used for nothing, and the Agents page says what is wrong with it. A shipped helper then works as shipped.
- **Only what landed counts.** The server reads the newest commit of the target branch at each start of a helper, so a branch can't use its own changed
  agent before it landed. Who can land a change decides what these agents are told, as with `AGENTS.md`.
- **Agents learn of them** from a line each in their prompt. That list stays as first shown until the context is made anew; `role` knows a new one at once.

## The Agents page

Each project with @ultimate has a row "Agents" in the sidebar: @ultimate, coordinator (the agent of a branch), its specialists, each the way to its own page, the five helpers and the project's own, each with what it is for, its tools and
its model; an Editor chooses a specialist's there. Everybody who sees the project sees that; the prompts are for Editors and up. A helper's role also stands in its first message, which everyone
who may open its tab can read.

## Tests in the background

- `test` may run only where the session's agents have Work on the machine, and on This device only. Elsewhere it says to use `bash`.
- The agent's turn ends meanwhile. The result comes as a message to the conversation that started it: exit code, duration, the end of the output, the log file.
- **While it runs, its chat says so,** in a card above the message box, for everybody who may read the chat: the command and for how long already, several at once each in a row. Unfolded it shows the whole
  command, the last 4,000 characters of the output as they come, and the limit. The result takes its place in the chat. The sidebar names the command too. The card is drawn by `ultimate.subagents`.
- **Stop** in that card is for who may stop the session's agent: Participants and up. The agent is told who stopped it, and that it neither passed nor failed. When the agent itself cancels a run, no message comes.
- **An output is shown as it was printed,** without a terminal's codes. A value that looks like a secret is masked in the result the agent gets ("Secrets in tool output"), not in the card while the test runs.
- It is stopped at its time limit, 30 minutes unless given, 4 hours at most, and counts as failed then; also once it hangs ("The watchdog").
- **A reload of this plugin leaves it running:** the new code takes it over. **A restart of the Pi ends it.** It isn't started again; the agent is told that it neither passed nor failed.
- Logs are in `~/.local/share/ultimate-crew/tests/`, 50 MB each at most, for 14 days.
- A process that leaves the command's process group (`setsid`) outlives the time limit, a cancel and a restart.
- Subagents have no `test`: their last answer is their report, so they can't end a turn to wait.
- **A project's @ultimate and Ultimate above all projects hand tests on,** so their chat shows no test running: the tool isn't offered to their main conversation, and a call by name is refused with the two ways instead. A wait
  for something to happen is an automation whose script looks at an interval and wakes the session once it happened (`ultimate.automations`); a test suite, a build or another long command goes to a helper, which runs it
  with `bash` and reports, or to a coordinator. Coordinators, specialists and the project's other agents keep `test`.
  Their own commands take a minute at most: one cut off at a minute, or named a longer `timeout`, answers with the same ways, and so does a terminal they'd open or type into (`pi__terminals`). Their helpers' commands
  have the usual limits.

## Secrets in tool output

What any tool gives an agent back shows a value that looks like a secret as `‹masked, N chars›`, so the agent can tell that one is there; a line below says how to use it without printing it: let the command that needs it read it
itself (`$(…)`, a file, an environment variable). It holds in every session of the Pi, @ultimate, coordinators, helpers and specialists alike, also outside Ultimate's projects (an always-installed `afterTool` hook, `masked.ts`).

- **Which tools:** all of them: `bash`, `read`, a script's own calls and what it answers, other chats read, terminals, a background test's result. Its text, a script's values and the diagnostics are masked;
  the arguments an agent wrote are not.
- **What counts** (`../shared/secrets.ts`): known shapes (`sk-…`, `ghp_…`, `github_pat_…`, `xox…`, `AKIA…`, `AIza…`, `npm_…`, `glpat-…`, `cfast_…`, `tskey-…`, a JWT, a private key's block, indented or written out in JSON too), a password in an
  address (after the user's name, before the `@`), and a value of 8 characters or more, with letters and digits both, right behind a name or header that says what it is: `…token`, `…secret`, `password`, `api_key`, `…credential`, `private_key`,
  `access_key`, `CF-Access-…`, `Authorization`, `Bearer`. Each of them on a line, however many; quoted, the whole value up to its quote, quotes written out (`\"`) too. In a script's value, a string under such a name counts as well.
  A name in code (`token: sessionToken`, `secret: Uint8Array`, `apiKey: keyOf(x)`, `token: oauth2.accessToken`), a number, a reference (`"$TOKEN"`, `"!pass show x"`) and a count (`tokens: 12345`) stay.
- **It lowers the risk; it doesn't close it.** A secret that looks like none passes (a password of letters only or with spaces, a value under an unknown name), and so does one the agent changes before it is shown (reversed, cut in two,
  encoded). What a person reads in the page while a command runs, and the card of a running test, show the output unmasked; the agent never gets that. An agent that needs a value in a file it edits meets the mark in `read`
  and has to change that line with a command instead. Where masking changed an output that a timeout the agent set cut short, the note that it was cut is missing.
- **Where it hides what isn't secret,** as a value in a test file of this repository, build it in the code (`"ghp_" + "a1".repeat(18)`), so that the file shows no such shape.

## Memory

A command that grows without end is ended alone; the Pi and the other sessions go on. This holds for every session of the Pi, also outside Ultimate's projects.

- **The limit** is 40 % of the machine's memory in whole GB, at least 4, and 2 GB of swap besides. All commands of one session share one, its helpers' and dev servers left running too. Each background test, check and
  setup command of a landing, and npm install of the loader has its own.
- **At the limit** the system ends the largest process there, often a few more. The agent is told so below what its call answered; for a test or a check it is the last line of the output.
- **How:** the session's process moves itself into a systemd scope of its own, `ultimate-memory-….scope`, with its commands in a part that has the limit. The process itself may use 1 GB more. Pi Roam's shell and the commands
  stay as they are. `systemctl --user list-units 'ultimate-memory-*'` shows the scopes; they go with their last process, or when the Pi's own unit is stopped.
- **Where it doesn't work** everything starts without a limit, and nothing says so: on a Mac, without systemd 253 or newer and its `busctl`, and for a Pi that doesn't run under the user's systemd, as one started over SSH
  or in a container. On any Linux the kernel is still told to end a command rather than the Pi's server when the whole machine runs out; a very large server can be picked all the same.
- **Not covered:** terminals people open, commands on other machines, and what puts itself in a scope of its own, as Chromium may. Several sessions near their limit at once can still fill the machine.
- A Pi that an agent starts from its shell stays within that session's limit.

## Other projects' sessions

In Pi Roam a session may by default read, message and stop every other session of the Pi, whoever asks. In a project with @ultimate it goes by what the
run answers:

| The run answers | A session of another project |
| --- | --- |
| messages of one person, or their words passed on to it | what that person may do there at that moment |
| messages of several people | nothing |
| an automation, a branch's report, a helper, another session's agent | nothing |

- A person's answer to a question counts as their message. A message from another project's session may be answered, once.
- Sessions of the same project aren't affected. `list` leaves out sessions of other projects the person may not open.
- If the server can't be asked, the call is refused.

**What stays open:** a right taken away doesn't stop a call already running. What an agent brings back stands in a chat that others may read. And `bash` on This device runs as the server's user, who can read every project's sessions
from disk. Whoever may write to an agent with `bash` there can get at them; only taking that machine from the agents prevents it.

## Sessions that stand stopped

Ultimate above all projects lists every session whose run failed or was stopped by hand and that stands so, with `ultimate__crew__tools__stuck({ project? })`, and tells chosen ones, or all of one cause,
to go on with `ultimate__crew__tools__go_on({ sessions | cause, project?, note })`: for a full disk or a provider that was down, once that is mended (`stuck.ts`). Which runs count as stopped, and their words, are
`shared/stopped.ts`, as for a branch that stopped ([branches](../branches/README.md)).

- **What it lists:** the sessions Ultimate's agents may open, coordinators, each project's @ultimate, specialists and side chats alike, with the project, Pi Roam's code (`model_error`, `interrupted`, `faulted`, …, `stopped`), the words, since when, the start
  of the failure's text and the agent's last words, masked as `read_chat` masks. Those two only where `read_chat` could read that chat in Ultimate's: else `hidden` says why.
- **Checked by the server at each call:** only Ultimate's main conversation, in a run of owners alone, as `read_chat`; `go_on` also needs an owner's word in that run (their message, card answer, passed words or automation), not an agent's message alone.
  It tells only those that still stand stopped then, each once per stop; a message from Ultimate's agent, as Pi Roam's own message would be, which wakes it.
- A coordinator that only ended its turn isn't listed: Branches asks the owners about that one ([branches](../branches/README.md)).
- **The harness asks by itself** (`stopped-watch.ts`): each minute it looks, and once a run failed two minutes ago and still stands so, the owners get one card, "Agents stopped", in Ultimate's name, with each
  agent's project, why and since when and the start of its error. Runs a person stopped aren't asked about, nor branches' sessions: Branches asks about those in cards of its own, which this card counts. One more that stops, or one that
  goes on, takes the card back, and the next look raises one for those that stand. **Start them again** wakes Ultimate with the owner's own message, which names them by session and cause alone (names and errors are others' words):
  it looks whether the cause is gone, then `go_on`, or tells them what still blocks. **Leave them** leaves them; the same stops aren't asked about again, while a stop after one went on is new. Ultimate's `<now>` names them while the card is open.
  A card is stored (`stopped-cards`) before it is raised, under an id of its own, and kept while a stop it names still stands: a load finds it again and asks nobody twice.

## Reading every chat

A project's @ultimate, Ultimate above all projects and its side chats read any chat of the Pi, to see how work went there: `ultimate__crew__tools__search_chats({ query })` finds where,
`ultimate__crew__tools__read_chat({ session, conversation?, after? })` reads it, oldest first (`read.ts`).

- **What it gives:** what people and agents said, and each tool call with its arguments and its result, each cut at 2,000 characters, in pages of about 30,000; `next` is the `after` of the next page.
  `conversations` names the session's main conversation, its helpers and threads, also helpers that finished, which Pi Roam archives and keeps apart (`archived`). Search finds what people and agents wrote in live sessions (Pi Roam's own search), then the steps kept of finished branches'
  archived sessions, their helpers' and threads' too ([branches](../branches/README.md#a-finished-branchs-chat)). Other archived sessions can't be read: Pi Roam gives nobody an archived session.
- **Checked by the server at each call:**
  1. Only the main conversation of a project's @ultimate, of Ultimate, or of a side chat beside it that owners alone read then; never a helper, thread, coordinator or specialist.
  2. Only in a run nobody but owners of this Pi had a hand in: their messages and card answers, Pi Roam's questions they answered, their words passed on, their automations, the Compaction nudge, and reports
     and agents' messages that only owners could have spoken through, as for the global Ultimate below.
  3. What it answers stands in the reading chat, so everybody who may open that chat must be able to open the chat read, also a guest of that one session. A finished branch's archived copy only where owners alone may open the reading chat: nobody can tell any more who else was let into that session or kept out of it.
  4. A Private chat only where owners alone may open the reading chat, and owners alone may open the Private one: so Ultimate's own chat, and an owner's Private session nobody else was let into.
  5. What looks like a secret by its form is masked before anything is cut, in words, arguments, results and names; a session's name long enough to be cut from its first message loses its last word.
  It is looked at again once the chat is read, and a hit of a search for whom it no longer holds is left out. A refusal says why and what would let it, and names Ultimate above all projects where its own chat may read it.
- **What stays open:** the agent may retell what it read elsewhere, in its own words; only its prompt says not to. A secret that doesn't look like one passes. A person given a role in the reading chat later reads what stands
  there already, as with every tool that brings words back. `bash` on This device still reads every store on disk; the prompt says to use these tools instead.

## A side chat beside Ultimate

A session of the Pi's own beside Ultimate above all projects, which owners alone read, is one of its side chats: for a one-off question, an old conversation, why something was decided (`beside.ts`). Its agent gets what Ultimate has for reading:
`read_chat` and `search_chats` as above, `ultimate__crew__tools__memory({ read? })` for Ultimate's memory and `ultimate__crew__tools__overview(…)` for how the Pi stands, as Ultimate's own `memory` and `overview` answer. What should last goes up with
`ultimate__crew__tools__report({ message })`, into Ultimate's long chat as the side chat's agent's words, which wake it: advice, never an owner's word, also where it quotes one. Ultimate keeps in its memory what it judges should last, and may answer once.

- **Checked by the server at each call,** as for reading chats: the session is beside Ultimate now (at the top of the Pi, where Ultimate stands, and nobody but owners may read it), the call is in its main conversation, and owners alone had a hand in the run. Reads are looked at again before they go back, and a report right before it is sent. Shared with somebody who is no owner, or moved into a project, it has none of this from the next call on; its tools go at its next request.
- **Not given, though Ultimate has them:** writing the memory (`remember`: Ultimate alone keeps it, from the reports), `compact` (Ultimate's own chat), and what changes the Pi or speaks for an owner elsewhere: `pass_on`, `link`, setting up projects and their repository settings, Admin of the Pi and reaching any session on an owner's word. Those hang on Ultimate's own guard (its Admin row and the yes of the owner who made it); a second session holding them would be a second way past it. A side chat reports what is wanted, and Ultimate does it.
- **A side chat of a project's @ultimate** stays as it was: a draft the person sends.

## A person's words passed on

A project's @ultimate and Ultimate above all projects pass a person's words on to another project's @ultimate, or to Ultimate, with `ultimate__crew__tools__pass_on({ to, note, steer? })`, so that nobody asks them twice (`pass.ts`).

- **The run is the proof.** The server takes the words of the one person whose own message or card answer the run answers, with the card's questions; the agent names only where to and adds its note. A run that answers another person, another agent or an automation too passes nothing. A card that ended a run answered what that run read, so the answer to a card asked about another agent's report counts alone; what came in after the card still counts. This holds for every tool that asks whose words a run answers.
- **Refused** for words from a Private chat, where somebody who reads the target may not read the chat they were said in, where that person may not write in the target, back into the project they were said in, and where the run answers words said in more than one chat (typed there and passed on there, say), so that each of these checks sees the one place they all come from. Ultimate's own chat is Private so that only owners read it: an owner's own typed message there passes on all the same, as only it is copied, and only to where that owner may write. A card answer there is refused, as its options and questions are the agent's words for owners: the agent asks the owner to say it in a message.
- **Once per place:** each message or answer goes to each @ultimate once; passed again, the first pass answers. Passed on from Ultimate it keeps its origin, so it can go on to a project but not around in circles.
- **There** it is a card, "<name>'s answer in <project>, passed on by its @ultimate", with their words, the questions, the agent's note apart and the way to where it was said. In the run that answers it, it counts as that person's message, with their rights there and checked again at use, for a day: for specialists, other projects' sessions and goals.
- **Never** for what needs a message or answer typed there: settings, set-up, models, and the global Ultimate's list of what needs an owner's yes. Not for automations' scripts either.
- **What stays open:** the agent picks where the words go, and the person doesn't see that beforehand.

## Linked projects

An owner can say once that two projects work together; their two @ultimates then write to each other in any run, also one another agent woke (`links.ts`).

- **Made** by `ultimate__crew__tools__link({ projects })` in either @ultimate or in Ultimate's chat, in a run that answers that owner's own message or card answer: the server checks it as for every owner-only tool. Refused for a project without @ultimate and for a Private @ultimate. Only the two @ultimates are linked; coordinators and specialists go through their own.
- **Messages** go with `ultimate__crew__tools__write_linked({ project, message })`. There they are a card, "<project>'s @ultimate", with the way to its chat, and the agent reads them as that agent's advice. Its author is that agent, so they never count as a person's word: in the run they wake, `pass_on`, the owner-only tools and other projects' sessions are refused. A person's request still goes by `pass_on`. Pi Roam's own message to the linked @ultimate is refused, so each one is counted and named.
- **A cap** per link, both ways together: 10 messages an hour and 40 a day. The first refusal of a day leaves a note in the Inbox of whoever made the link.
- **Paused**, one way, while somebody who may read where it goes may not read where it comes from. It goes again once that is no longer so.
- **Ends** by an owner's words (`unlink`), with End on its row in the sidebar, after 7 days without a message either way, and once either @ultimate or its project is archived or removed, an @ultimate turns Private, or whoever made it is no owner any more. The server looks every 10 minutes, and at each message.
- **Shown** as a row among the project's things in both projects ("works with <project>", the age of its last message, "paused"), only to those who may see both; a line in both chats and in Ultimate's when it is made and when it ends, which wakes nobody; a line in each @ultimate's `<now>`, and so in Ultimate's overview.
- **Without a link:** where a project's repository holds Ultimate's own plugins (where the loader finds `ultimate.agent`), every @ultimate and that project's write to each other the same way, about Ultimate's faults and wishes for it: a line in each other @ultimate's `<now>` names it. A card "About Ultimate · advice", the same cap per pair (no note, as nobody made it), refused for a Private @ultimate and while somebody who reads where it goes may not read where it comes from. It never ends and shows no row; a Pi without such a project has none.
- **What stays open:** a loop under the cap still costs up to 40 runs a day. What one @ultimate writes stays in the other's chat for good. One may act on the other's advice as if it were asked; only its prompt says otherwise.

## The global Ultimate

The one session above all projects (`ultimate.agent`) is Admin of the whole Pi, so the server decides about each of its tool calls, its subagents' too:

| The run answers | It may |
| --- | --- |
| an owner's message, or their answer to a question | everything; what is on the list below only if that owner made it |
| an automation set by an owner | everything but the list, and no new automation |
| only reports, its "Compaction nudge" by itself, or messages of other sessions' agents that only owners speak through | go on, but write only to a project's @ultimate (as its advice, never a person's word there), to sessions it wrote to before or whose agent wrote to it, read only those it wrote to, stop none, and set up no automation |
| also somebody who is no owner, or an agent such a person could speak through | use no tool at all |

**An agent's message** counts while only owners may write to its session (a role on it or above it, also through a group or an invite), and only they ever had a hand in it, in any of its chats: a message, an answer, a to-do they ended,
an automation in their name. The same holds for each agent and branch that session heard from, and for whoever started it as a branch. A role counts as it is at each call; what somebody wrote stays written after they lost it.
A report of this session's own helper, any helper at work during the run, and the end of a to-do go by who had a hand in them. If something doesn't count, Ultimate reads it, tells the owner here what it says and where it comes from, and
the owner says in a message of their own what is to be done. On a Pi whose people are all owners nothing is refused by this.

- **Can't be told, so it doesn't count:** a message from a session that is archived or deleted by now, one from a session that heard from a deleted one or has a note of a private branch, and an answer whose giver was removed from the Pi.
- **What counts how:** an archived session that one heard from goes by who takes part in its place now. News of an automation's script, and what an agent read in files, on the web or in other chats, are nobody's words; nor does it
  count that somebody dismissed a question. What an owner sends on here from a thread, and the answer to a message they sent another agent with @, are the owner's.

**The list, which needs a message of the owner who made it:** removing a place or a thing for good; moving or hiding one; roles, making and changing groups, invites and what is Private or shared; installing a
plugin source or making a new plugin, removing one or switching one off (updating a source that is there, or trying it again, stays free); generating images, which can cost money; deleting an automation; MCP servers, mcp.json files and each MCP tool that isn't plainly a lookup; a model provider's configuration; the Pi's public address; a port made public.

A tool can ask for more itself: `repository_settings` ([setup](../setup/README.md#a-projects-repository-settings-through-ultimate)) changes settings here only for an owner's own words with no other message or report beside them; it reads them in any run.

The server doesn't see whether the message asked for exactly this, and `bash` on This device gets around all of it. There only the prompt holds.

## The watchdog

No agent hangs unnoticed for hours. Each minute the server looks at every busy agent of every project with @ultimate, helpers included, and at the Ultimate above all projects.

- **A sign of life** is a new step in its chat: a message, a tool call, a tool's result. While it runs a tool, also a command of its session that works, or another of its agents that moves. Words streaming in count only once the answer is whole.
- **After 30 minutes without one** whoever answers for it is woken with a message: for a helper its session's agent, for a coordinator, specialist or side session the project's @ultimate, for an @ultimate the Ultimate above all projects, for that one the owners, in their Inbox. `<now>` names it with the time since when, for @ultimate those of its project, for the one above every project's @ultimate, and `overview` lists all of them.
- **After an hour** its run is stopped, and it is told to go on.
- **The owners hear of it** only where that didn't help: still silent half an hour after the stop, or silent again within three hours of it. That second stop is the last: the agent stays stopped. A note in the Inbox of every owner of this Pi, at most one for the same agent in three hours.
- Nothing is stored. After a load or a restart it starts over from the times in the chats, and the same message isn't placed twice; an agent that hangs again may be stopped once more before the owners hear of it.

**Commands.** A command, one with a long `timeout` too, ends once it has printed nothing for 20 minutes while its processes did no work: no CPU time, no reading or writing (files, pipes and the network alike), no process started or ended. The agent reads why. A background test run ends the same way, as failed. So a render or build that prints nothing but works goes on, and a test that waits on a server that never answers doesn't wait four hours. Something that waits on purpose (`sleep`, a server in the foreground) has to print now and then. The processes are read from `/proc`: on another machine, through `ssh` or where `/proc` can't be read, nothing ends early, and the command counts as working.

**What it doesn't catch:** a command that is busy without end and prints nothing (a loop at full CPU) runs until its `timeout`, a test to its time limit; a run that failed, or an agent that ended its turn without finishing its work, is no silence, and `<now>` and the sidebar say so as before; sessions outside projects with @ultimate; a model that streams one answer for over an hour.

## When it is off

No principles, watchdog, side conversations with their handoff, messages to other agents with @ (what is on its way there arrives, and its answer comes once it is on again), roles, model families (each @ultimate keeps its model, coordinators take their starter's), own agents of a project, background tests, memory limit for sessions or Agents page; helpers get all their starter's tools. **The guard on @ultimate and both sections above are gone too:** Pi Roam's own
rules hold, and the global Ultimate is an Admin without limits.
