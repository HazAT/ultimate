# Ultimate setup

Turns a Pi into Ultimate by itself once the plugins are installed: a Home, a first model, the session Ultimate above all projects, and @ultimate with a repository in each new project. The
command that installs the plugins is in `scripts/install/`. All a person has to do is choose a model provider.

## What it does

Each step fills what is empty, once, and leaves alone what somebody chose. Cut off anywhere, it goes on from there.

| Step | When | Left alone |
| --- | --- | --- |
| The Pi's address `/` opens **Ultimate's Home** | at once | any Start app but Pi Roam's own Home |
| **The model of new sessions**, Ultimate's too until "Model families" sets one | once a provider offers one | a model somebody chose |
| **The model of [Ultimate's functions](../functions/README.md)**, a small one, through Radius or OpenAI Codex where connected | once new sessions have a model | a model somebody chose there, and that somebody chose none |
| **Ultimate**, the session above all projects | once there is a model | one an owner made before |
| **A project with @ultimate** gets its own skills alone, not those of the home folder | once it has @ultimate | a project whose Settings have skills of their own |
| **A new project** an owner makes on the page gets its folder's name if it has none, its repository and @ultimate | once there is a model | every other project; Ultimate finishes one when an owner asks |

- **The model:** with Claude Code its Claude Opus 5.6, or what Claude Code recommends if that login doesn't have it; Home says so then. With any other provider the one Pi Roam would take.
- **The repository** is made only where the project's folder is the top of a git repository on This device, with a branch checked out and a first commit. Branches land on that branch, **without
  checks** and without a push. @ultimate says so once and offers to find some.
- **Ultimate can't be removed.** Archived, its session comes back; deleted, there is a new one with the same memory. An owner can switch the plugins off.

## The functions' model

Longer commands and the first message of a session go to a small model, which describes them in a few words ([what exactly](../functions/README.md#what-is-sent-and-to-whom)). The setup takes the
first of these that can be used, without thinking:

1. **Radius is connected:** Claude Haiku through Radius, or GPT Luna where new sessions start with a GPT model.
2. **OpenAI Codex is connected:** GPT Luna through Codex.
3. **Neither:** a small model of the same provider and the same company as the model new sessions start with.

**So with Radius or Codex connected, these commands and messages go there, although the chats may run elsewhere,** as with Claude Code. Only in the third case they go to the provider and company that new sessions start with, though a chat that was moved to another provider still sends there. A Private session sends
only to the provider its chat runs on. Settings, Functions chooses another model or none.

- **What counts:** the providers all new sessions of this Pi are offered, not those of one project. One with an address, headers or models of its own, as each in a `models.json` has, is passed over: functions can't use those yet.
- **Which one:** by its name; in the third case the first of Claude Haiku, GPT Luna, one called Flash-Lite, Flash, Nano or Mini. Of several the cheapest, then the newest. One that can't answer without thinking is left out.
- **The same company, where a provider passes on models of several,** such as OpenRouter: only Claude goes with Claude, GPT with GPT and Gemini with Gemini, by the models' names. With any other model there is none, as nobody can tell for
  certain who answers it: open models, `gpt-oss` too, are run by many.
- **None** where nothing fits. Home says so. It is looked for again when Pi Roam starts and when a provider or a project is added, so Radius or Codex connected later is taken then.
- **Once:** a person's choice stays, "no model" too. The setup's own stays as well when Radius or Codex is connected later, or new sessions get another model. Only when its provider is removed, the setup chooses anew; a Radius that is signed out stays.
- **Whom it tells:** the first page says it before a provider is chosen, and Home names the model and its provider as long as the setup's choice stands, with the way to change it. Only owners see that.
- **Claude Code** gets it too in the third case, although each call starts a `claude` process: it ends after about a second, and a session starts one at a time.
- A provider's plan or bill counts these calls as any other.

## Home

- **An owner of a Pi without a model** sees the choice of a provider. Where the `claude` command is found, one press uses it, or it says what is missing.
  "Not now" hides that on this device. It needs [Claude Code's plugin](../claude-code/README.md).
- **Then** Ultimate, the sessions, Pi Roam's tour, the projects, a new project, the model of new sessions, and that of the functions.
- **Everybody else** sees the projects shared with them.

Pi Roam's own Home stays under "Switch app".

**An empty chat of @ultimate** says what it is for and offers things to press. A press only writes into the message box; nothing is sent by itself. No agent reads that greeting, and it goes with the
first message.

## A project an owner tells Ultimate to set up

An owner names a folder, a repository's address or both in Ultimate's chat, and it calls `set_up_project`. That message is enough; nobody has to confirm. The answer says what was done and what is missing.

| The folder | What becomes of it |
| --- | --- |
| the top of a repository with a branch and a commit | used as it is |
| missing or empty | a new git repository with an empty first commit |
| missing or empty, with an address | a clone, with this machine's own git access |
| has something in it, with an address | refused, unless it is a clone of that address |
| files without a repository, or a repository without a first commit | not touched: a project without a repository |
| inside a larger repository | a project without a repository |
| has a project already | that one gets what it lacks; with several projects there, nothing changes |
| on another machine | refused |

- A password in an address is left out before git sees it. Your message still has it.
- A new folder is there whole or not at all, also after a crash. A clone is stopped after 15 minutes.

## Skills

A project is a space of its own, so no agent in a project with @ultimate gets the skills of the user's home folder (`~/.config/pi/skills`, `~/.agents/skills`): not @ultimate, its branches and helpers, nor the
sessions people start there. The project's own skills stay. Ultimate above all projects, and sessions elsewhere, keep them all. `@` offers what the agents there get, so no home folder skill either.

- **To have all of them again:** the project's Settings, Skills, "Home folder skills". It is Pi Roam's own setting, made at the project once. What somebody changes or removes there stays so.
- **To have one of them:** link its folder into the project's `.pi/skills/` or `.agents/skills/`, and **commit the link**: `ln -s ~/.agents/skills/commit .agents/skills/commit`.
  A branch works in a worktree of its own, which has only what is committed. A link that isn't reaches @ultimate and the sessions in the project's folder, but no branch.
- **A link that shouldn't be committed,** as it holds a path of this machine: have git ignore it (`.git/info/exclude`), and make it in each worktree with a command under `setup` in the Repository's Settings,
  `mkdir -p .agents/skills && ln -sfn ~/.agents/skills/commit .agents/skills/commit`.
- **On another machine** a link has to lead somewhere there.

## Who may do what

- Only an owner's own new project, or an owner's message in Ultimate's chat, sets one up. A schedule, a report, another session's message or somebody who is no owner can't.
- It acts as that owner, through the same calls the page makes, so each plugin checks them as it does people.
- The server doesn't check whether the message really named that folder. The answer names it.
- **Ultimate's session is Admin of the whole Pi.** The installer's `undo` takes that away first, gives projects the home folder's skills again, and then removes the plugins. If its session is in an archived project, `undo` says so and stops: restore that project first.
- Only owners read what the setup chose and what is known of the `claude` command.

## Limits

- A project made another way, as from the command menu, isn't set up by itself: the notes under its message box offer both parts.
- While `ultimate.branches` doesn't run, a project waits for its repository.
- A Pi where somebody made Ultimate by hand keeps its Start app, model and Ultimate; only the functions' model, new projects and the skills of projects with @ultimate are set up.
- The sign-in page, the tour, and other languages than English and German are Pi Roam's.
- If Pi Roam renames what the greeting is placed by, the greeting is missing and nothing else.

## When it is off

Its Home is gone, and new projects are set up by hand. What it made stays, Ultimate with its rights and the projects' setting of skills too.
