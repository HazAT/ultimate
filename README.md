# Ultimate

**Ultimate is moving to Pi Roam.** Thank you for using this app, and for every idea, bug report and pull request.
Development continues in [Ultimate for Pi Roam](https://ultimate.engineer/): the same way of working, built anew as
plugins. Whether and when you move is up to you; your projects stay as they are until you do.

- **First, take v2026.12.3** from the update item in the status line, before this repository switches over. A normal
  install then keeps finding the app's own updates by itself. If the button says **Upgrade with @ultimate**, press that.
- **To move,** run `npx ultimate@latest` in a terminal on the computer this app runs on. Then open the same project in Pi
  Roam and tell its @ultimate "Adopt the old project my-app.", with your project's name. It takes over useful decisions
  and memories and lists the extensions to rebuild. Your chats and the extensions' code are not imported.
- **To stay,** keep using this app. `npx ultimate@1` starts it, and its code will live on in the branch `durable`.

After the switch, [this repository's front page](https://github.com/HazAT/ultimate) is Ultimate for Pi Roam, and this page
is on `durable`. Missed the update? See [Keep up to date](#keep-up-to-date).

> [!NOTE]
> **A personal project, shared as inspiration.** Ultimate is not a library or a product with users to support. Copy
> what you like, fork it, do whatever you want with it. To make it work your way, ask Ultimate to change itself; it
> keeps your changes in `.ultimate/` folders that survive updates. Pull requests are welcome as shared ideas: most stay
> open, unmerged, as references anyone can adopt, and I merge only clear-cut fixes or improvements to the core. I
> change things as I go, fundamental ones included, without migration paths or regard for anyone building on top.
> Whether that works for you is your call. See [CONTRIBUTING.md](CONTRIBUTING.md).

A coding agent you specialize for the project you work on. Start it in your repository and it is Pi's coding agent in a
web UI. Then build what this project needs into it, such as custom tools, panels, subagents, skills, or whole screens,
and keep them in the project's `.ultimate/` folder. Everyone who works on the project boots the same specialized agent,
and it still feels familiar in every project, because the core is always the same.

Built on [Pi Durable](https://earendil.com/posts/pi-durable/): the conversation, every tool call, and every subagent are
committed to SQLite before anything is shown, so Ultimate can rewrite its own UI, extensions, and core without losing its
place.

What Ultimate is and why it exists, in plain words: [danielgriesser.com/ultimate](https://danielgriesser.com/ultimate/).

Want to talk about Ultimate? The best way to reach me is on X: [@DanielGri](https://x.com/DanielGri).

## How to use it

- **Specialize it for your project.** Working on a web shop? Ask Ultimate for what makes work on that shop easier: a
  tool that queries the staging catalog, a panel that shows the order pipeline, a reviewer that knows your checkout
  rules, a skill for releases. It writes them as extensions, agents, and skills into `<project>/.ultimate/`, and they
  go live while you talk.
- **Commit them with the project.** `.ultimate/` is part of the repository, so everyone who opens the project gets the
  same specialized agent. Ultimate asks once before it uses a project's setup, because project extensions run code.
- **One familiar core everywhere.** The conversation, Pi's tools, the model and login, and the way it works are the same
  in every project; only the project's own pieces differ. Your personal additions live in `~/.ultimate/` and follow you
  to every project.
- **Built-ins you switch on and off.** A fresh Ultimate is Pi's coding agent with its built-ins: subagents, goals,
  documents, automations, remote access and the rest ship in the clone (see "Building blocks" below).
- **A forest of conversation trees.** Talk to @ultimate in its conversation: it starts coordinator branches that do
  the work and report back (see "How work is organised" below).
- **You can build whole applications in it, too.** A surface is a full-screen app next to the docked agent.
  The point is an agent shaped for the project you work on.
- **Lean and malleable.** Like Pi and Pi Durable, the core stays as small as possible and everything else is
  replaceable, including Ultimate itself: it runs this repository and can change its own code while you talk.

## How work is organised: @ultimate and its branches

- **@ultimate is the project's context.** It is one ongoing conversation that compacts itself and keeps the project
  memory (decisions, facts, lessons by slug), shown in Settings → Memory (the brain button in the sidebar's project
  block). Start a project by talking to @ultimate: on its first input there it
  reads the README, AGENTS.md and the repository, and writes what it learns into memory with `remember` and into
  `.ultimate/`. @ultimate maintains memory with `remember` and the memory review
  (`extensions/lineage/README.md`). Standing agents are never concluded or cleared, only compacted.
- **A branch** is a feature, a fix, an experiment. @ultimate starts a coordinator branch: a fork of its own context
  (its latest compaction summary and everything since) with the task as its first message. A branch is never a
  subagent.
- **Talk to @ultimate in its conversation.** The user's standing agent starts and steers branches there.
  The first sidebar row (on phones, the top-bar **@ultimate** button) opens it; its messages and questions to you appear in that transcript.
  Conversations are not created by hand.
- **Branches ask you in their own conversation.** A coordinator sends its decisions to @ultimate, which weighs in
  (its picks, or deciding itself on a hands-off goal); the branch then asks you with a card there. The
  conversation of the standing agent that started the branch (usually @ultimate) shows a pointer to it, and your
  answer reaches that agent as a note.
- **Coordinators carry the work.** A branch is the conversation; the coordinator is the agent that runs it, so the UI
  labels it `branch · coordinator`. A branch plans, decides and verifies; subagents are for bounded execution and
  reconnaissance, and the lander is the final gate on main.
- **Zoom out when you need to.** Read @ultimate or any sibling with codemode `ultimate.entries(id)` and
  `ultimate.search()`; commits name the conversation that made them (`Ultimate-Conversation` trailer).
- **One `message` tool.** It wakes or steers another conversation; with `wake: false` it leaves a note for its next
  turn instead. An `automation` on `conversations.answered` tells you when another conversation finishes.
- **State divergence.** Reports and `workspace submit` say how the result differs from the task as given: new
  agreements, a different approach or changed scope. Say "None" when it matches.
- **Conclude** a conversation when its work is done; it stays readable and can be resumed. A branch whose submission
  lands is concluded by the landing, unless work is still under way (a subagent, queued input, a background command),
  and whoever started it wakes with the landing card; such a branch is concluded when a later run ends with nothing
  under way, or its starter wakes once to conclude it. A failed submission wakes the branch to fix it and submit again.
- **UI polish lands when the user says so.** For small look-and-feel work (an animation, a loading state, spacing,
  a card), run preview rounds (the `ui-preview-round` skill) and do not `workspace submit` until the user has clicked
  around and approved it. Larger UI features and anything with behaviour behind it land as usual.
- **Hands-off goals.** ⌘K Go hands-off… puts @ultimate on a goal while the user is away: it gives the go, decisions
  and preview approvals in their place and records each with its reason (`extensions/goal/README.md`).

[extensions/lineage/README.md](extensions/lineage/README.md) has the mechanics.

## Start

Paste this into Claude Code (or any agent) to get set up:

```text
Set up Ultimate, the standalone app, on this machine and get me to my first prompt.
Its source is the branch `durable` of https://github.com/HazAT/ultimate, or `main` only while `durable` doesn't exist yet.

Read these on that branch first; they are the source of truth, so follow them and don't invent steps: README.md (sections
"How work is organised", "Start", "Recommended models" and "In your project"), docs/running.md,
and extensions/claude-code/README.md.

Then:
1. Check the prerequisites from README "Start": Node 26, pnpm, Git 2.54 or newer, and a Chromium for the screenshot tools. Tell me
   what is missing and how to install it on my system; ask before installing anything system-wide.
2. Get Ultimate, either way (ask me which I prefer if I haven't said):
   - nothing to install: `npx ultimate@1` (or `pnpx ultimate@1`) runs it; on first run it clones Ultimate at the
     latest release into ~/.ultimate/clone and installs it (`npm install -g ultimate@1` keeps an `ultimate` command);
   - or clone that branch yourself (`git clone -b <branch> https://github.com/HazAT/ultimate`), then in it run
     `git remote set-head origin "$(git branch --show-current)"` (so updates follow that branch), `pnpm install` and
     `pnpm add -g "$PWD"` (`pnpm setup` first if pnpm's global bin is not on my PATH). It updates to each release the
     same way.
3. Model login, per "Recommended models": if `claude auth status` shows I'm logged in to Claude Code, Ultimate
   uses that login and this step is done. For Claude Code, install the CLI and let me run `claude auth login`
   myself; otherwise I log in from Ultimate's command palette (Ctrl+K, ⌘K on macOS) → "Log in to a provider".
   Never read, copy or handle my credentials.
4. Start it: give me the command to run in my own terminal, `npx ultimate@1` (or `ultimate` when installed) inside
   one of my projects (or `pnpm start` in a clone of Ultimate's own repository); don't keep it running as your background task, since your shell may kill
   it and the page stops answering. It opens a window and prints its URL (the first free port from 4747, so not
   always 4747), where Get ready asks for a login and a model the first time. Branches and landing need my
   project to be a Git repository with a first commit; if it isn't one yet, offer `git init` and a first commit.
5. In a few sentences, using README "How work is organised", explain what I'll see: @ultimate in the first
   sidebar row, the command palette, and branches doing the work. Then suggest a first prompt, such as "How do you
   work?" or a small real task in my project.

Stop and ask me whenever a step needs my password, a login or a decision.
```

By default you get Pi's coding agent in a web UI: read, write, edit, bash, codemode, and browser debugging tools,
with the conversation, model and thinking controls, login, and footer, plus every other built-in building block.

Needs Node 26, pnpm and Git 2.54 or newer.

You log in to a model provider on first start, not before. Ultimate shares `~/.pi/agent` with
`pi` (credentials, models, settings); personal skills and instructions go in `~/.ultimate/skills/` and
`~/.ultimate/AGENTS.md`. The
screenshot and browser tools need a Chromium: `/usr/bin/chromium`, Google Chrome, Playwright's cached Chromium, or
`ULTIMATE_CHROMIUM=<path>`.

```bash
cd ~/Projects/app && npx ultimate@1  # or pnpx ultimate@1; first run clones the latest release into ~/.ultimate/clone
npm install -g ultimate@1           # optional: keep an `ultimate` command instead
```

To work on Ultimate itself, clone its branch instead (`-b main` only while `durable` doesn't exist yet):

```bash
git clone -b durable https://github.com/HazAT/ultimate && cd ultimate
git remote set-head origin "$(git branch --show-current)"  # updates follow the branch you cloned
pnpm install
pnpm add -g "$PWD"  # once, in this clone, to get the `ultimate` command (`pnpm setup` first if pnpm's global bin is not on PATH)
pnpm start          # Ultimate on its own repository; opens http://127.0.0.1:4747
```

- **First start** on a machine shows Get ready: log in to a provider and choose a model. Continue opens @ultimate;
  its first input has it read the project and write what it learns into memory.
- **Logins** happen inside the UI: Get ready, or later the command palette (`Ctrl+K`, `⌘K` on macOS) → "Log in to a
  provider". Claude Code logs in with its own `claude auth login` (see "Recommended models"). Logins are shared with
  `pi`, and so is logging out; already logged in to `pi`, you skip this step. Log in on each machine; never copy
  `~/.pi/agent/auth.json` between machines, since a token refresh on one revokes the other's copy.
- **A folder with its own `.ultimate/`** asks once: its setup or your global one. Its extensions, agents, and skills
  stay off until you choose it in Settings → Extensions; the status line's setup item points there.
- **Settings → Extensions** (the Settings tab, or `Ctrl+K` → "Extensions…") lists every extension and turns it on or off
  live, for this project or everywhere, and can change the project choice.
- On another machine: `ssh -L 4747:127.0.0.1:4747 <host>`, then open `http://127.0.0.1:4747`. Ultimate only listens on
  loopback.

### Keep up to date

The [Ultimate changelog](https://danielgriesser.com/ultimate/changelog/)
([RSS](https://danielgriesser.com/ultimate/changelog/rss.xml)) says what landed, week by week, with links to the
code. A clone that tracks this repository unchanged already gets everything through the update item in the status
line. For a fork or a customised copy, paste the page's [follow prompt](https://danielgriesser.com/ultimate/changelog/#follow)
into @ultimate: once a day it checks for new entries, costing nothing on quiet days, and tells you what is worth
bringing into your copy, changing nothing without your yes. See what's new, pull in what you want; nothing requires it.

**Missed v2026.12.3 before the switch to Pi Roam, or developing the app in its own clone?** A clone you open as a
project in Ultimate never moves by itself. Once the branch `durable` exists, run this in the clone's folder; in a
development clone, land its open branches first. It moves nothing if the clone has changes or commits of its own, is on
another branch than `main`, or has a local `durable`:

```bash
cd ~/.ultimate/clone &&
  test "$(git branch --show-current)" = main && test -z "$(git status --porcelain)" &&
  git fetch origin && git merge-base --is-ancestor HEAD origin/durable &&
  git branch -m main durable && git branch -u origin/durable && git remote set-head origin durable
```

Then press **Check now** in the update item. Never merge the new `main` into this app: it is a different project.

### Recommended models

We recommend running @ultimate and the coordinators on Claude Code Opus 5.6 (`claude-code/claude-opus-5-6`); the other
agents are your choice. Both run on the default family, and the model you choose on Get ready becomes that family's
model with thinking high, so it is what @ultimate, new conversations and branches start on. Get ready pre-selects Opus
5.6 when Claude Code is logged in, otherwise `openai-codex/gpt-6-astra` with a ChatGPT login, otherwise the first
model you are logged in for. Later, the model picker changes only the conversation it is opened in; the default family
is changed in Settings → Agents & model families (⌘K → **Model families…**). To set Claude Code up, install the CLI
(`npm install -g @anthropic-ai/claude-code`) and run `claude auth login`; ⌘K → **Claude Code setup…** shows the login
status. The [Claude Code provider](extensions/claude-code/README.md) is experimental: it depends on Claude Code's
protocol and account limits, and subscription coverage is not guaranteed.

### Terminal status

`pnpm start` / `ultimate` shows a compact live terminal dashboard: the public URL, supervisor/core lifecycle,
core generation and PID, web readiness, registered extension services, and the last event. Routine
Vite output updates the dashboard instead of scrolling; warnings and errors remain in scrollback. Redirected
output is plain text with no dashboard escape sequences. Detailed, timestamped JSON lines (including routine
output and diagnostics) are appended to `<state home>/supervisor.log`; this file is not automatically rotated.
A log-write failure warns once and does not stop supervision.

Services are status reports, not separate processes. Automations reports `ready · durable scheduler` when the
harness opens; this does not claim that all runs are idle. Process topology and durable scheduling are unchanged.
Supervisor changes require a **manual stop and restart with `pnpm start`**; a core swap does not reload `bin/`.

### In your project

`ultimate [dir] [--port N] [--no-open]` starts Ultimate for a project (default: the current directory) and opens it
as its own chromeless window in a Chrome-family browser (`http://ultimate.localhost:<port>`), or a tab when there is
none. On macOS, when that origin is installed as a Chrome app, the window opens as that app, with its own Dock and ⌘-Tab
entry. Running it again for a running project opens another window instead. Ultimate's own source stays in the clone;
the tools and the conversation work in your project.

- **`.ultimate/` in your project** tailors it: `extensions/`, `agents/`, `skills/`, and an optional `settings.json`
  (`defaultSurface` picks the surface to open). Ultimate also reads your personal `~/.ultimate/` the same way. Lookup
  order is the clone, then `~/.ultimate/`, then the project; later names win.
- **State** lives in `~/.ultimate/projects/<name>-<hash>/` (`ULTIMATE_HOME` overrides it), so each project keeps its
  own conversations, and several projects can run at once on their own ports (the first free one from 4747).
  All project homes are in one central place, `~/.ultimate/projects/`; Ultimate can list other projects and their
  conversations with `ultimate.projects()` in codemode, including their URL when running.
- **Actions** let an extension's UI call its server code: `export const actions = { … }` in `server.ts`, then
  `useAction(ref, args)` in `web.solid.tsx`, with a typed `actionRef` from `@/sdk/solid`. See [actions](docs/extensions/actions.md).

### One Ultimate or many

Ultimate works both ways. Start it in one project and use it as an individual agent. Or run several: each project
is its own dedicated Ultimate process, on one machine or across several, and one Ultimate manages the others. It
reads their conversations, messages their @ultimate and watches their status; for example, a hub project whose
@ultimate checks the other projects and starts work in them. That is why every project gets its own process and
state home instead of one server for all of them.

The building blocks that make it possible:

- **Finding each other:** on one machine, every running instance shows up with its URL in `ultimate.projects()`
  and answers over loopback; no Tailscale needed. Across machines, list each instance in the `remotes` user setting,
  `{ "<machine>": { "<project>": "<url>" } }` ([Discovery and settings](docs/settings.md)).
- **Reading:** codemode's `ultimate.conversations`, `entries`, `search`, `trace` and `doc` take `{ project }` and
  read another running instance read-only ([Codemode](extensions/codemode/README.md#other-projects)).
- **Messaging:** `message {to: 'project:<name>', text}` sends another project's @ultimate a one-way message; it
  answers, if it does, with a message of its own ([Messages](extensions/messages/README.md#other-projects-ultimates)).
- **Watching:** the `status` action reports an instance's busy and idle agents, failures and broken extensions in one cheap call
  ([Status](extensions/status/README.md)).
- **Reaching other machines:** the [Tailscale](extensions/tailscale/README.md) extension serves each instance on
  your tailnet, to your own login only.

## Building blocks

Built-ins live in the clone's `extensions/`; each folder's README describes the building block. Most are on by
default, a few (such as `cloud`, `parallel` and `tailscale`) start off, and the core tier is always on. Switch them in
`~/.ultimate/settings.json` for this machine or `<project>/.ultimate/settings.json` for this project; see
[discovery and settings](docs/settings.md) for the list, precedence, project trust and live updates.

## Surfaces

A surface is a full-screen app made of extensions: the **Agent** surface is the conversation you start with; another
can be anything you build. Switch in the title bar, `⌘K` → "Switch to …", or `mod+1…9`. The agent
stays docked on every surface, and the choice is durable: reloads, other tabs, and restarts land on the same view.
`documents` provides the Documents tab; surface UI contributions themselves work without it.

## What to try

- Start a new project by telling @ultimate what it is about: it reads the project first, then starts your first
  coordinator branch.
- Ask it anything about this repository; watch tool calls, diffs, and thinking stream in.
- "Build a surface for …" — a whole app with its UI, server actions, and the agent docked beside it; switch to it while
  it is being built.
- "Build a small extension that …" — it reads [extensions/README.md](extensions/README.md), writes
  `<project>/.ultimate/extensions/<name>/web.solid.tsx`, and the UI switches to it in front of you.
- "Take a screenshot of yourself and tell me what looks off" — it can see and drive its own UI.
- "Delegate to a worker: …" — subagents run as their own conversations in the sidebar (`open #id`).
- "Use codemode to check which of your extensions failed to load" — one sandboxed script over its own runtime.
- Change something in `server/` and ask it to `restart`: a new process boots and type-checks next to the old one, and the
  conversation carries on in the new generation. A failed boot rolls back.
- Press `Ctrl+Alt+B` for the right panel: what concerns the shown conversation, such as Documents (the codemode
  store, and every other extension document).
- The **Settings** tab holds the configuration, one collapsible section each: models and logins, Claude Code, agents
  and model families, extensions, secrets, Tailscale, automations and the compaction nudge. ⌘K commands such as
  "Secrets…" open it at their section.
- Use @ultimate's row at the top of the sidebar (on phones, the top-bar **@ultimate** button) to ask for work, explore an idea, or start an independent line of work. Its messages and questions appear in its transcript, with answer cards beneath questions; open questions also wait in the Inbox until you answer or dismiss them, and @ultimate's mark turns amber meanwhile.

## How it is put together

[AGENTS.md](AGENTS.md) is Ultimate's guide to itself: which path holds what, how each layer reloads, and the
conventions. Everything that is not core plumbing is an extension folder with a `server.ts` (agent) and/or `web.solid.tsx`
(UI) facet; [extensions/README.md](extensions/README.md) is the guide to writing them.

## Develop

```bash
pnpm dev                          # the server alone, without the supervisor
pnpm check                        # format, lint, types
pnpm test                         # fast in-process tests on scripted model responses
pnpm test:e2e                     # tests that spawn real supervisors and instances
pnpm test extensions/<name>/      # one extension's tests (they live in its test/ folder)
```

## License

[MIT](LICENSE).
