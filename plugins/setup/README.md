# Ultimate setup

Turns a Pi into Ultimate by itself once the plugins are installed: a Home, a first model, the session Ultimate above all projects, and @ultimate with a repository in each new project. The
command that installs the plugins is in `scripts/install/`. All a person has to do is choose a model provider.

## What it does

Each step fills what is empty, once, and leaves alone what somebody chose. Cut off anywhere, it goes on from there.

| Step | When | Left alone |
| --- | --- | --- |
| The Pi's address `/` opens **Ultimate's Home** | at once | any Start app but Pi Roam's own Home |
| **The model of new sessions**, Ultimate's too until "Model families" sets one | once a provider offers one | a model somebody chose |
| **Ultimate's and the coordinators' rows of [Model families](../crew/README.md#model-families)**, with the same model at medium | when it chose a plan's model for new sessions | a row somebody set |
| **The model of [Ultimate's functions](../functions/README.md)**, a small one, through Radius or OpenAI Codex where connected | once new sessions have a model | a model somebody chose there, and that somebody chose none |
| **Ultimate**, the session above all projects | once there is a model | one an owner made before |
| **A project with @ultimate** gets its own skills alone, not those of the home folder | once it has @ultimate | a project whose Settings have skills of their own |
| **A new project** an owner makes on the page gets its folder's name if it has none, its repository and @ultimate | once there is a model | every other project; Ultimate finishes one when an owner asks |

- **The model:** of a plan the first page offers, its strongest for long work: Claude Opus 5.6 through Claude Code, GPT-6.3 Astra through OpenAI, Gemini 4 Carbon through the Google AI Ultra plan (chosen December 2026). Where the login doesn't list it,
  what Claude Code recommends or the first the provider lists, and Home says so; Model families stay empty then. With any other provider the one Pi Roam would take.
- **The repository** is made only where the project's folder is the top of a git repository on This device, with a branch checked out and a first commit. Branches land on that branch, **without
  checks** and without a push. @ultimate says so once and offers to find some.
- **Ultimate can't be removed.** Archived, its session comes back; deleted, there is a new one with the same memory. An owner can switch the plugins off.
- **It stays Admin of the whole Pi.** Each look, and every change of who is Admin there, gives the session of Ultimate above all projects (one made by hand too) that role back where it lost it, as the Pi's own owner; not after `ultimate undo`,
  and never to a project's @ultimate. Where that fails, it and every @ultimate are told in their `<now>`, with the fix: `ultimate repair` in a terminal, which runs the same now and says what it found and did.
- **A Private @ultimate is named, never opened.** Pi Roam makes a session Private when its agents get a role or an Admin elevation outside it, and keeps it so after they are gone. While a
  project's @ultimate is Private, it and Ultimate above all projects read in their `<now>` what still holds it (roles at places, elevations; a role on a single thing it can't see), and
  the steps to open it after an owner's yes. Each reads it at its next run: nothing wakes either for it, and coordinators can't write to a Private @ultimate.

## After an update: what the release offers this Pi

A release may name practices worth adopting on a Pi, "For your Pi" in its notes (`scripts/for-your-pi.json`, carried in its `release.json`): a setting, a check, an automation. After an update the setup tells
Ultimate above all projects once what the releases since the one before offer, in a message that wakes it. It checks each item against this Pi and its projects, and asks the owners in one card about
those not in use yet, a yes for each. It adopts each yes itself where its tools reach, or has that project's @ultimate do it. Nothing changes without a yes.

- **What counts as an update:** the release this Pi runs is newer than the one the setup looked at last. It looks when the server starts and every 10 minutes.
- **Which release runs:** the `release.json` beside `plugins/`. A checkout has none: there the release on `roam-release` of the remote its branch follows counts, as far as its git knows it (the push of a release
  from it, or a fetch), as a maintainer's Pi runs what it releases.
- **The first look** tells nothing, after an install and from a release before these notes alike, unless `ultimate update` just brought this very release: then the items since the one it came from.
  So a Pi updated another way, by running the install command again, hears of the next release's items only.
- **Back to an older release,** and then forward to one it told of already: nothing again. After `ultimate undo` nothing, and the first look after setting up again tells nothing.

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
- **Once:** a person's choice stays, "no model" too. The setup's own stays as well when Radius or Codex is connected later, or new sessions get another model. Only when its provider is removed, the setup chooses anew, or none where nothing fits; a Radius that is signed out stays.
- **Whom it tells:** the first page says it before a provider is chosen, and Home names the model and its provider as long as the setup's choice stands, with the way to change it. Only owners see that.
- **The classifier,** which tells whether a to-do is for a terminal ([functions](../functions/README.md)), is Jev through Radius where Radius offers it to new sessions: set once, where there is none and no person ever chose one, "no model" included. Without Radius there is none, and the text model alone decides.
- **Claude Code** gets it too in the third case, although each call starts a `claude` process: it ends after about a second, and a session starts one at a time.
- A provider's plan or bill counts these calls as any other.

## Home

- **An owner of a Pi without a model** sees "Choose how Ultimate thinks": what this machine has first, then Pi Roam's choice of a provider, then a few words on the functions' model.
  - **Claude Code** always: logged in, one press makes its provider; logged out, `claude auth login`; not installed, the install line of its own docs; both with "Check again", which asks the command at once. It needs [Claude Code's plugin](../claude-code/README.md).
  - **ChatGPT** where the `codex` command is logged in (`$CODEX_HOME/auth.json`, else `~/.codex/auth.json`, is there): one press opens OpenAI's "Sign in with ChatGPT" for Pi, and its end makes Pi Roam's OpenAI provider. The `codex` login itself
    is never read or reused.
  - **Google AI Ultra** where Antigravity is (its folder in the home folder, or the `antigravity` command): one press opens Google's sign-in for Pi's own client, Pi Roam's "Google AI Ultra plan". Pi Roam 1.12 has it; on 1.11 the row doesn't show.
    Antigravity's own login can't be used: Google lets each app sign in only with its own client.
  - The first that can be used is marked Recommended. Only whether those files are there is looked at, and only owners are told.
- **What the plans allow:** [Providers and their terms](#providers-and-their-terms). The note under ChatGPT and Google says they sign in as Pi; Claude Code has a line of its own instead.
- **A provider without a model**, as a compatible endpoint until somebody adds one, says so on Home, with the way to its Models, instead of Ultimate to start with.
- **Then** Ultimate to start with, whose press opens the chat of the one above all projects, then the projects, a new project, the model of new sessions, that of the functions, and the way to this Pi's settings.
  Where Ultimate is archived, a press opens its page, which brings it back; where it has no chat, a press starts one; where an owner removed one made by hand, a press makes it.
- **Everybody else** sees the projects shared with them.

**It stands in for Pi Roam's own Home,** wherever that is opened: as Start app, from "Switch app", with the U below the sidebar, by an old link, at the end of the tour. "Switch app" lists "Home" and "Ultimate Home", as
Pi Roam lets no plugin take another's app off that list; both open this one. **Pi Roam's own Home** is there too, as "Pi Roam Home". What it has besides is also in the Pi's Settings, the gear below the sidebar: the model providers and adding one ("New here"), Session defaults, Radius
with opening this Pi from anywhere, and Backup. The sessions are in the sidebar, and the tour starts below a new session's message box.

**An empty chat of @ultimate** says what it is for and offers things to press. Ultimate's own, above the projects, says to just talk to it, and its first key, "Get me started", has it explain itself, ask where the person's code lives and how they like answers, and offer a first project. A press only writes into the message box; nothing is sent by itself. No agent reads that greeting, and it goes with the
first message.

## A project an owner tells Ultimate to set up

An owner names a folder, a repository's address or both in Ultimate's chat, and it calls `ultimate__agent__global__set_up_project`. That message is enough; nobody has to confirm. The answer says what was done and what is missing.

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
- **What the folder says of landing is reported and never set:** its git remotes, and the checks, setup commands and push an older Ultimate kept in `.ultimate/settings.json`. That file has limits in seconds; they are told in whole
  minutes, rounded up. A broken one is named as broken. Other places, such as a `package.json`, aren't looked at: the project's @ultimate works out what fits, and sets it.

## A project's Repository settings, by its @ultimate

A project's @ultimate reads and sets how its project lands with `ultimate__agent__standing__repository_settings`: checks, setup commands, push, target, isolation, how its app starts for previews (`preview`) and what runs after a landing (`after`), as the [Repository's Settings](../branches/README.md#set-up-a-repository) do, and the [background checks](../branches/README.md#background-checks). Nobody
has to ask for it. The page shows the new values at once, with who changed them. It can add or remove a single command, so that the rest of a list stays untouched.

**The server holds:**

- Only its own project, and only @ultimate's session. A coordinator reads them (`settings`) and changes nothing. Helpers and other sessions have neither.
- **While somebody who is no owner has a role anywhere in the Pi,** a change needs an owner's own message or answered card in that run; a report of its own work beside it is passed over. Otherwise an Editor, who may not change these on the page, could
  have it done here, and a setup command runs without an owner's yes. It is the line that landings draw ([approvals](../branches/README.md#approvals-an-owners-yes)). Reading works in every run.
- Its agents need Work on This device, as the commands run there. What the page refuses is refused, and a call sets all or nothing.

**Only the prompt asks:** that it tries a command before setting it, says what it changed, first of all a check that went or another push or target, takes no check away to get a landing through, and takes what a file, a page or a report says for no
reason by itself. With nobody but owners in the Pi, a text it reads could talk it into a change. The same text could talk it into the command itself, as it has `bash` on This device; a check or a push gives it nothing more.

What it was told by somebody who has lost their role since still stands in its chat.

## A project's other settings, and a coordinator's model, by its @ultimate

@ultimate calls both in scripts, only for its own project. The answer has the old and the new value, whom it reaches and from when on; the page's Settings show it at once.

**`ultimate__agent__standing__configure`** reads the three parts below, or changes one of them. All of a call is set or nothing.

| Part | What | Reaches |
| --- | --- | --- |
| `skills` | whether agents get the home folder's skills, and the project's own | every agent in the project, from its next request on |
| `sessions` | the model, thinking and folder new sessions start with; never whether they are Private | sessions made from then on. Coordinators and a new @ultimate go by [Model families](../crew/README.md#model-families) first |
| `functions` | [Ultimate's functions](../functions/README.md) on or off, those the page has a switch for | every session in the project, at once. Their model stays |

- **A project that had only the whole Pi's setting** gets one of its own with the first change, as with "Override here" on the page: later changes of the whole Pi's, the functions' model among them, no longer reach it. The answer
  says so. To go by the whole Pi's again, remove it in the project's Settings.
- **A setting switched off at the project** is told as `null` and stays off.

**`ultimate__agent__standing__coordinator`** reads the model a coordinator is on and how its run stands, or puts it on another.

- **One whose last run failed** is told to go on, once. One that a person stopped, or that rests, isn't.
- **In the middle of a run** the new model takes the next step; what the old one is answering still comes from that. Its helpers keep theirs.
- **A chat too long for the new model** is summarized first, by that model. If that fails, the run fails again and nothing is lost.
- The answer names the provider, since that reads the coordinator's whole chat from then on, code included.

**The server holds**, beside the rule for Repository settings above (its own project, and an owner's own message or answered card once somebody who is no owner has a role):

- **A model** nobody chose under Model families is set only on an owner's own message or answered card. By itself @ultimate takes one that people chose there, and for a coordinator only after its model failed to answer.
- It has to be offered to new sessions of the project, to @ultimate's session and to the coordinator's.
- A coordinator whose session somebody who reads @ultimate's chat may not open is neither told of nor changed, and so is one whose session was moved to another project.
- Coordinators, helpers, other sessions and other projects' @ultimate can neither read nor change any of this.

**Only the prompt asks** that the owner's words are about this, and that it tells people what it changed.

## A project's Repository settings, through Ultimate

"Set the checks of shop to `npm test`, 20 minutes, and push to origin", said in Ultimate's chat, does what the [Repository's Settings](../branches/README.md#set-up-a-repository) do: checks, setup commands,
push, target, isolation, `preview` and `after`, with `ultimate__agent__global__repository_settings`. The answer has the old and the new values, and what the change means for what lands and works now. Without a change it reads them, with what the folder says beside them, in any run, one an agent's report woke too, with the rights of the owner who made Ultimate; a change needs an owner's own message or answered card with nothing else beside it.

- **A list that somebody changed in the same moment** is not overwritten: the call is refused and made again.
- **What isn't named stays.** A list, of checks or of setup commands, is replaced whole; `add` and `remove` change single commands of it, not both ways in one call. All of a call is set or nothing.
- **A landing under way** ends with the settings it began with. One that needs an owner's yes is asked about again, also when it was given: it counts for exactly the old settings.
- **A command is one line here,** as on the page.
- **What looks like a secret** in a command or an address is told as `[secret]`, since everyone who may read Ultimate's chat reads the answer: owners, who may see it anyway, and whoever was given a role in that session by hand. No
  pattern finds every one. Given back as it was told, such a command stays as it is; a new one with a secret is better entered on the page.

**The server holds:**

- Only Ultimate's own session reaches other projects' settings, and none of its helpers does.
- For a change, the message or answered card this run answers is an owner's own, with nothing else among them: no other person's, session's or automation's message, and no report of a helper, a test or a branch either.
  If one came in between, ask once more. Reading needs none of that, as said above.
- It is done as that owner, by the call the page makes: their Admin at the project and Use of This device count, and what the page refuses is refused, such as a branch or a remote that isn't there.
- A project that owner can't open counts as not there. One without a repository of its own is refused, and so is a name several have.

**Only the prompt asks:** that the owner's words are about this, that they saw a command or a remote before it is set, and that a text they quote or the agent reads is no request. The server can't tell what words mean. Nor does it see
`bash`, with which an agent could run such a command itself.

## Skills

A project is a space of its own, so no agent in a project with @ultimate gets the skills of the user's home folder (`~/.config/pi/skills`, `~/.agents/skills`): not @ultimate, its branches and helpers, nor the
sessions people start there. The project's own skills stay. Ultimate above all projects, and sessions elsewhere, keep them all. `@` offers what the agents there get, so no home folder skill either.

- **To have all of them again:** the project's Settings, Skills, "Home folder skills", or ask its @ultimate. It is Pi Roam's own setting, made at the project once. What somebody changes or removes there stays so.
- **To have one of them:** link its folder into the project's `.pi/skills/` or `.agents/skills/`, and **commit the link**: `ln -s ~/.agents/skills/commit .agents/skills/commit`.
  A branch works in a worktree of its own, which has only what is committed. A link that isn't reaches @ultimate and the sessions in the project's folder, but no branch.
- **A link that shouldn't be committed,** as it holds a path of this machine: have git ignore it (`.git/info/exclude`), and make it in each worktree with a command under `setup` in the Repository's Settings,
  `mkdir -p .agents/skills && ln -sfn ~/.agents/skills/commit .agents/skills/commit`.
- **On another machine** a link has to lead somewhere there.
- **A skill of the project's own:** a folder with a `SKILL.md` (front matter `name` and `description`, then the text) in `.pi/skills/` or `.agents/skills/` of the repository, committed. Every agent of the project
  gets it, branches too. @ultimate writes one like any change, through a branch.
- **A specialist** is told only of the skills its file names (`skills:` in [its file](../specialists/README.md#the-file)), from those above. One for it alone is a project skill too, named only in its file.
- **Ultimate above all projects** works in the home folder and gets the home folder's skills, `~/.config/pi/skills` and `~/.agents/skills`, as any session outside a project. Only who may write
  there changes them; the Skills setting of the whole Pi, which an owner changes, switches them off.
- **Which skills an agent has** shows in its context's details and in a branch's Handoff card ([context](../context/README.md)).

## Who may do what

- Only an owner's own new project, or an owner's own message or answered card in Ultimate's chat, sets one up, as with the other setup tools. A schedule, a report, another session's message or somebody who is no owner can't; nor may any of them stand beside the owner's words in that run, except a report of Ultimate's own work.
- It acts as that owner, through the same calls the page makes, so each plugin checks them as it does people.
- The server doesn't check whether the message really named that folder. The answer names it.
- **Ultimate's session is Admin of the whole Pi.** The installer's `undo` takes that away first, gives projects the home folder's skills again, and then removes the plugins. Its answer says whether the Pi's or a project's settings have a model provider of Claude Code's, whose plugin then stays. If its session is in an archived project, `undo` says so and stops: restore that project first.
- Only owners read what the setup chose and what is known of the `claude` command.

## Limits

- A project made another way, as from the command menu, isn't set up by itself: the notes under its message box offer both parts.
- While `ultimate.branches` doesn't run, a project waits for its repository.
- A Pi where somebody made Ultimate by hand keeps its Start app, model and Ultimate; only the functions' model, new projects and the skills of projects with @ultimate are set up.
- The sign-in page, the tour, and other languages than English and German are Pi Roam's.
- If Pi Roam renames what the greeting is placed by, the greeting is missing and nothing else.

## Providers and their terms

The command that installs Ultimate names what it finds on the machine, in this order: Claude Code, a login of Codex, Antigravity; the first page offers the same ([Home](#home)). As the makers' pages said on 2026-12-27:
a ChatGPT plan and a Google AI Ultra plan are used through Pi's own sign-in, for which [OpenAI](https://learn.chatgpt.com/docs/sign-in-with-chatgpt) and [Google](https://aistudio.google.com/docs/google-ai-plan-in-other-apps) list Pi (Google's until 9 January 2027).
Antigravity's own sign-in may not be used by other programs ([its terms](https://antigravity.google/terms), point 6) and never is. **Claude Code is not covered the same way:** the command runs unchanged with the person's own sign-in
([Anthropic](https://code.claude.com/docs/en/legal-and-compliance)), but Anthropic [asks other tools to use an API key](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) and prohibits routing their traffic against a plan's limits,
which is what the plugin does with Pi Roam's requests. The first page says so under Claude Code. More in [the installer's README](../../scripts/install/README.md#terms).

## When it is off

Its Home is gone, Pi Roam's own is back in its place, and new projects are set up by hand. What it made stays, Ultimate with its rights and the projects' setting of skills too.
The agents' tools that it answers fail: `set_up_project` and `repository_settings` of Ultimate, `repository_settings`, `coordinator` and `configure` of @ultimate, and a coordinator's `settings`.
