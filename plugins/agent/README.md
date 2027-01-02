# Ultimate core

Gives a project **@ultimate**: one lasting conversation that knows the project, plans, answers, and hands work to others. It has a memory that outlives
summaries and restarts. A Pi can also have one such session above all projects, called **Ultimate**.

## For people

- **Get one:** an owner of the Pi makes it, with "+ New" in the project or from the note under its message box. New projects get theirs from `ultimate.setup`. There is at most one per project.
- **Its model** is set under "Model families" in the settings (`ultimate.crew`), for the whole Pi or one project; without that it starts on the place's Session defaults. You can pick another in its chat.
- **It sets how the project lands itself:** checks, setup commands, push, target ([setup](../setup/README.md#a-projects-repository-settings-by-its-ultimate)). The Repository's Settings show it.
- **So it does** with the project's skills, session defaults and functions, and it puts a coordinator whose model fails on another one ([setup](../setup/README.md#a-projects-other-settings-and-a-coordinators-model-by-its-ultimate)).
- **Skills of the project's own** are folders with a `SKILL.md` in the repository's `.pi/skills/`; @ultimate writes one through a branch like any change ([setup](../setup/README.md#skills)).
- **Talk to it** as to any agent. Changes to files it hands to branches (`ultimate.branches`), questions and reviews to helpers (`ultimate.crew`).
- **Project memory** is a page of its own, and the same list on its Settings page: decisions, facts and lessons that no file holds, each with the conversation it was learned in. **Forget** deletes one for everyone.
  To have something kept, say it: "Remember that we write British English."
- **If its session is gone:** an archived one is restored from the note under the message box; a deleted one is made anew, and the memory stays.

## The memory

@ultimate alone writes it, with the tool `remember`. Every session of the project has its index in the prompt and reads the rest with `memory`; subagents have neither.

- A memory has a slug, a kind (decision, fact, lesson, archive), a line of at most 120 characters (refused only above 160) and a body of at most 2,000 (refused only above 2,500; archive: 10,000). 150 fit.
- Several changes in one call apply together or not at all.
- **Everyone who reads a session can read what an agent says or looks up there,** the memory included. Whoever may write to a session can ask its agent to read it out.
  So put no secrets into it.
- Removing @ultimate's thing from the project removes the memory. Its session stays.
- Don't move it to another project: its session stays behind, and the memory is shown to nobody until it is back.

## A long conversation

- **A compaction is a fresh start.** @ultimate writes itself a handoff with the tool `compact` (the goals, decisions, what is open, who waits on whom, what it does next), and goes on as a new session
  would: the prompt and tools as they are now, the memory, `<now>`, the handoff, and nothing else of its conversation. The chat stays one for people: the handoff stands where it began anew, as the card a chat starts with, the handoff folded in it.
  Everything before stays searchable for @ultimate (`pi__context__tools`). Its first words after it are one or two lines: that it is back, and what is open.
- **Where the context fills in the middle of a run,** it starts afresh by itself from a summary of all of it, which Durable makes while the run waits (with the patch fresh-start in [upstream](../../upstream/README.md);
  without it the newest messages stay beside the summary, as before). It declines a compaction in the background, whose summary would come while the run goes on. Helpers, coordinators and specialists compact as Pi Roam does, keeping the newest messages.
- **"Compact now."** has @ultimate do it at once. Nothing under way is cut off, and it says when it is back. `ultimate.automations` offers that in a bar once the context is 40% full.
- **"Run a self-improvement pass, then compact."**, which the bar's other button sends, first starts a branch that looks back at what went wrong since the last pass and proposes changes. It builds nothing; people
  decide. If nobody writes, the same happens by itself shortly before the prompt cache expires (`ultimate.automations`, "By itself"). The steps are in [docs/self-improve.md](docs/self-improve.md), which agents read as `ultimate.agent:self-improve`.
- **As a run starts,** @ultimate is told how things stand (`<now>`): who works, what waits for people, what landed, which plugins don't run. Every session of the project is told what
  changed in the memory. The page doesn't draw that note, but everyone who may read the session can get at it.

## What agents are told they are

Every agent of the Pi, in a project or not, is told that it is Ultimate, built on Pi Roam: this plugin rewrites Pi Roam's prompt section `identity`. In `codemode`, the list of what scripts can call, one line
stands for the namespaces that only change what agents get at a place; Ultimate above all projects keeps the whole list. If Pi Roam renames these sections or writes the list another way, its own text is back and nothing breaks.

## Ultimate, above all projects

For the Pi's owners. It knows the whole instance, helps run it, and passes project work on to that project's @ultimate.

- `ultimate.setup` makes it once there is a model. It then can't be removed; an owner can switch the plugins off.
- **Its memory has one more kind, taste:** how the owners like to work in every project (answers, tools, habits, where their code lives). Every project's @ultimate has those lines in its memory index, under "The owners' taste", reads them whole with `memory` (without the session they were learned in) and passes on in its briefs what a coordinator needs; a change reaches it as a note at its next run. So everyone who may read a project's @ultimate can read them, and its memory page says so. The other kinds stay the owners' alone; only Ultimate writes and only owners forget any of them. Its memory is in the sidebar under its row, and on its Settings page.
- It reads every chat of the Pi with its tool calls, as each project's @ultimate does, under the checks of [crew](../crew/README.md#reading-every-chat): `search_chats`, then `read_chat`.
- It has a memory of its own, `overview` (what waits for the owner, and a line a project; asked for it, one project whole, or only what works, waits or failed, across the Pi), and in code mode `ultimate__agent__global__set_up_project` (a project with its repository and @ultimate) and `…__repository_settings` (a project's checks, setup commands,
  push and target). Setting up a project, and changing those settings, work only when an owner asks for it; reading them works in any run ([setup](../setup/README.md)).
- **Each project's @ultimate writes to it** whenever that is worth it, with `ultimate__agent__standing__report`: work done or failed, something for the owner or another project. Each message wakes it, several in a row too; it answers only where needed.
  Pi Roam lets nobody else start with its Private session: they may only answer a message of its. Who may write to that @ultimate counts there as `ultimate.crew` says.
- **Its session is Private and Admin of the whole Pi.** Every owner reads it, also one who becomes an owner later. So can a person who is Admin of the whole Pi
  without being an owner, as Pi Roam lets them into every Private session: give nobody that role who shouldn't read it.
- **"Compact now."** and **"Run a self-improvement pass, then compact."** work there too, typed by an owner or offered by its own "Compaction nudge" ([automations](../automations/README.md#the-hint-about-a-full-context)), which also does the pass by itself as in a project. As only owners may read what the pass reads, a subagent in its own session does the pass instead of a coordinator, and its report reaches nobody else; what the owner wants changed is passed on to that project's @ultimate without it.
- **It updates the Pi,** Pi Roam and Ultimate, when an owner asks, with the installer's `ultimate update`, and goes back with `ultimate back`. Its steps are in [docs/update.md](docs/update.md) (`ultimate.agent:update`).
- **A change to Ultimate where no project holds its plugins,** as after the install, it never makes in place: it offers a setting, then a plugin of the person's own, which it builds as a project of its own, and searches the topic `ultimate-plugin` first ([docs/own-plugins.md](docs/own-plugins.md), `ultimate.agent:own-plugins`).
- What it may do in a run is decided by `ultimate.crew` ("The global Ultimate"). **Without that plugin nothing limits it.** To take Ultimate off a Pi, use the installer's `undo`,
  which takes these rights away first. Taken off any other way, the session stays Admin. Its Admin row taken away alone, the setup gives it back at once ([setup](../setup/README.md#what-it-does)).

## Suggestions for Ultimate

- **Ask @ultimate or the global Ultimate** to suggest something about Ultimate itself. It writes a short draft and gives you two links: one searches the ideas already in
  [Discussions](https://github.com/HazAT/ultimate/discussions/categories/ideas) (a 👍 there helps as much), the other opens GitHub's form for a new one in Ideas, filled in. Nothing is sent until you press
  "Start discussion" there, with your own GitHub account; you can change the text first.
- **Unasked,** it offers a draft only after you ran into a gap or a fault of Ultimate itself, once per topic, as one line with the link.
- **What the draft holds:** what it is about, in plain words, and a last line with Ultimate's release (or "a checkout") and Pi Roam's version. No paths, names, ids or code of your project. A body too long for
  GitHub's address (about 6,000 bytes) is cut, and the agent says so.
- **Switch it off** under Settings, Agent tools, "Feedback": for the whole Pi, or for one project in its Settings. It is on where nobody switched it off. Its tool is `draft_idea`.

## Adopting a project of the older Ultimate

Before these plugins, Ultimate was an app of its own. "Adopt the old project <name>." has @ultimate take over such a project: its memories, and a list of its extensions with the decisions behind them. The
steps are in [docs/adopt.md](docs/adopt.md) (`ultimate.agent:adopt`).

`adopt.ts` reads the old project and never writes to its store: it works on a copy in the user's cache, which it removes again. It refuses a store of a version it doesn't know.
It takes out what looks like a secret by its form, so not every one.

## Who may do what

| Who, in the project | May |
| --- | --- |
| Viewer | see that there is an @ultimate, and open its session |
| Participant | also read the memory |
| Editor | also forget a memory, and restore the archived session |
| Owner of the Pi | also make @ultimate, and start a new session where it was removed |
| The project's sessions | read the memory; only @ultimate's own writes it |

A guest of one session doesn't get the memory's page, but can ask the agent of that session for it. On a Pi Roam without the patch prompt-stays (`upstream/README.md`) the system prompt,
with the memory's index in it, reaches the browser of everyone who may read a session, though no page shows it.

## For other plugins

`contract.ts` has the kinds `StandingKind` (`ultimate.agent.standing`) and `GlobalKind`. `contract.server.ts` has `NowParts`, for lines of your plugin in `<now>` and the
overview, `GlobalNow`, which session is the one above the projects, and `MainModels`, through which `ultimate.crew` says what model a new @ultimate, coordinator or agent of a model family starts on. `contract.memory.ts` has the rules of the memory for a plugin that keeps one of its own, as [specialists](../specialists/README.md) does,
and `contract.web.ts` how it is drawn.

## When it is off

No memory and no `<now>`, agents are told that they are Pi again, and @ultimate is an ordinary session. What was stored stays. Twelve plugins belong to it, listed on its page under "Needed by", and Pi Roam offers to switch them off with it.
Left on alone, most still load, and `ultimate.crew`, `ultimate.goals` and `ultimate.setup` log errors. The other plugins go on as before.
