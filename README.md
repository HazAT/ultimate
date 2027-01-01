# Ultimate

**The next generation of agentic developer experience: plugins on top of [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam).**
Each of your projects gets one lasting conversation, **@ultimate**. You say what you want; it plans, hands the work to agents in their own copies of
the repository, checks what comes back, lands it once your checks pass, and remembers what you decided. On your machine, with the model you choose.

**[ultimate.engineer](https://ultimate.engineer/)** shows how it works.

## Install

On a Mac or Linux machine with git and curl:

```sh
npx ultimate
```

No Node on the machine? This does the same:

```sh
curl -fsSL https://raw.githubusercontent.com/HazAT/ultimate/roam-release/ultimate | sh
```

It says what it installs where before it changes anything. You get Pi Roam, if it isn't there yet, with Ultimate's plugins on it, and a link that
signs you in; there you choose a model, such as the Claude, ChatGPT or Google AI Ultra plan you already have. `ultimate undo` takes Ultimate off again, `ultimate undo --all` Pi Roam too where it installed it.

Agents run commands on your machine as you, without a sandbox: read [Before you install](#before-you-install) first.

![A project's conversation, dark: three parts were started, one has landed, one agent is at work and one has a question. The sidebar shows the same.](pictures/chat.png)

> The Ultimate app that came before, a coding agent with a web page of its own, lives on the branch [`main`](https://github.com/HazAT/ultimate/tree/main)
> and installs with `npx ultimate@1`. Installing this changes nothing in it.

## How it works

Each piece of work is done by an agent of its own, in its own copy of the repository. When it is finished, it *lands*: the change is merged, your project's own checks
run on the result, and only if they pass does your branch move forward. A sidebar shows who works, who is stuck and who waits for you.

[Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam) is a server you run on your own machine. It runs the agents, connects them to a model such as
Claude or GPT, and gives you the page in your browser. Ultimate adds the lasting conversation, the landing and the overview. You can invite others to a project and give them a role.

An agent asks when a decision is yours, and says what it would pick:

![A question card, light: "Land it?" under a picture of the agent's result, the agent's own pick already chosen, a field for a note, and the buttons Dismiss and Send.](pictures/question.png)

The pictures show a made-up project with scripted answers, on a Pi Roam as the installer leaves it; the model they name, Scripted, is a stand-in too.

**This is early.** Everything is version 0.x and changes often. Its maker works with it on Linux. The installer was tried there, and in fresh Debian containers on Linux:
the curl line from zero, as an update over an older release and taken off again with `undo --all`, and `npx ultimate` from zero. Nobody has tried it on a Mac, on an ARM machine or on a
rented server yet. If something breaks, [CONTRIBUTING.md](CONTRIBUTING.md#pull-requests-and-ideas) says where to tell. This branch changes many times a day; the install brings the last release, not the newest commit here.

## Before you install

**What it needs:** a Mac or a Linux machine with git 2.36 or newer and curl, and access to a model (a login of the `claude` command, or an account or key with
another provider). `npx ultimate` needs Node 20 or newer (tried with 20 and 22); the curl line needs no Node. Both give the same result, as the command itself runs on the Node that comes with
Pi Roam. Pi Roam 1.11 or a later 1.x, from its own installer or from npm, is used where it is there; else it is installed with [pi.dev's own installer](https://pi.dev/roam).

**Know what you allow.** Agents run commands on your machine as you, without a sandbox: they can reach what you can. Ultimate's code gets full access to your Pi Roam. Besides
the @ultimate of each project there is one agent above all projects, called just **Ultimate**, which helps you run Pi Roam and may change all its settings. If that is too much for your
machine, use another one or a virtual machine.

## What the install does

Run it on the machine Pi Roam is to run on. It installs Pi Roam where it is missing, then Ultimate's plugins, and ends with how both stand and a link that signs you in.
More on all of this, and on updates, is in [scripts/install/README.md](scripts/install/README.md).

- **It asks two things first,** from your terminal: your name and email for git, if git doesn't know them yet (agents can't commit their work without), and whether Pi Roam is to start
  with this computer (yes by default: a user service of systemd on Linux, of launchd on a Mac). Put `-s -- --yes` after `sh` to take the defaults; without a terminal it does that by itself and says how to set git's name.
- **It puts the command `ultimate`** in `~/.local/bin`, beside `pi-roam`, and says which model providers it found on the machine: the `claude` command, a login of `codex`, Antigravity.
- **Its last lines** say how to get a new link (`pi-roam login --link`), how to open Ultimate on your phone (`pi-roam login --radius`, with a Radius account) and what to do after a restart.
- **It has Pi Roam run from a changed copy.** A few things Ultimate does need [patches to Pi Roam](upstream/README.md). If yours came from pi.dev, the command makes a copy of it (about 300 MB),
  puts our finished files in, checks that the copy starts, and only then restarts Pi Roam from it. Your own Pi Roam stays beside it as it was. **The copy is used by every Pi you start with `pi-roam`,**
  from its next restart on, not only by the one you put Ultimate on. To leave the patches out, put `-s -- --without-patches` after `sh`.
- **If Ultimate above all projects lost its Admin role** (on the Share page of the whole Pi), the setup gives it back by itself; `ultimate repair` does it now and says what it found.
- **To go back:** `ultimate undo` takes off Ultimate, the patches and the service that starts Pi Roam; `undo --patches` only the patches; `undo --all` Pi Roam too, where the command installed it.
  Your chats stay, and so does the Claude Code plugin if chats use its models; the command says how to remove it.

### Only some of the plugins

Some plugins need nothing else of Ultimate: ask, automations, threads, context, sounds, time and device, read aloud, screen recordings, Claude Code, reader mode and video ([the list](#independent-plugins)). To add only them to a Pi Roam, run this on its machine:

```sh
pi-roam plugin install git:github.com/HazAT/ultimate@roam
```

It brings all of them; switch off what you don't want on Pi Roam's Plugins page. If you want the whole of Ultimate later, run the install above: it takes this address off by itself, and settings and data stay.

- **This way needs `npm`** in the `PATH` Pi Roam was started with: pi.dev's installer doesn't bring it. Without it the command stops with "installing its dependencies failed", and Pi Roam's log says
  "spawn npm ENOENT". The whole install needs no `npm`.
- Screen recordings show no card this way ([why](plugins/recordings/README.md#limits)).
- **A Pi Roam from npm** can also take all of Ultimate from npm's package: `pi-roam plugin install npm:ultimate`. Its Plugins page updates it then. That way gets no patches and no `ultimate update`,
  and taking it off there leaves Ultimate's Admin rights in place; the install above is the way we try end to end.

## First steps

1. **Open the link and choose how Ultimate thinks.** What the machine has comes first: Claude Code, a ChatGPT plan where the `codex` command is logged in, a Google AI Ultra plan where Antigravity is. One press sets it up, with
   the model Ultimate and its agents start on. With Claude Code the agents' requests go through the `claude` command's login; Anthropic meant its plans for its own apps and prefers an API key for other tools ([Terms](scripts/install/README.md#terms)). You pay
   the provider for what the agents use, and several at once use more. Ultimate shows the cost at list prices but sets no limit.
2. **Talk to Ultimate.** Open it on Home, where it says "Start here", and press "Get me started" or just write. Give it a folder or a GitHub address and it sets that up as a project with its own @ultimate, cloning the address where
   needed. It asks where your code lives and how you like answers, and remembers both. "New project" on Home does the same from a folder you pick.
3. **Add your checks,** the commands that must pass, such as your tests. Until there are some, changes land untested. Press "Add checks" in the project's empty chat, or ask its @ultimate which commands fit. You enter them
   in the project's Settings, under Repository.
4. **Tell @ultimate what you want done.** Agents appear in the sidebar as it starts them. You can open each one, read along and write to it.

Changes land on the branch that was checked out when you made the project, in your own folder too. If a file you changed there is in the way, the landing is refused and your file stays as it is. If a check
fails or a merge conflicts, the agent gets the reason and tries again. Nothing is pushed unless you name a remote in the same Settings. Each landing is one merge commit, so `git revert -m 1 <commit>` takes it back.

## What goes to a small model

**From the start, a second, small model reads along.** It gets each longer command or script an agent runs, without its output, and the first message of a session you start, if it is longer than 36 characters. It writes a plain line for the
command and a short name for the session. Passwords, keys and text inside commands are cut out as far as they can be told, which is never certain.

- **Where it goes:** through Radius if you connected it, else through OpenAI Codex if you connected that, **even if your chats run elsewhere**, as with Claude Code. With neither, it is a small model of the provider and
  company that new sessions start with, and where none fits, nothing is sent. Setup chooses it once, for the whole Pi: a chat you move to another provider still sends there.
- **A Private session** sends only to the provider its own chat runs on.
- **To turn it off:** Pi Roam's Settings, Functions, "No model". A project that has settings of its own for this needs the same there. You can also choose another model, or switch off only one of the two. [What exactly is sent](plugins/functions/README.md#what-is-sent-and-to-whom).

## What agents look up on the web

**Agents look up what is current without asking you:** before they adopt a library or name a version, for example. They use the web search your Pi Roam has, such as Radius's once you chose one there, and without one they read public pages with `curl` or `gh`.

- **Cost and data:** a search may cost, through Radius up to $0.005 per search or page read (looked up in December 2026). What the agent searches for goes to that service. Agents are told to put nothing private into it, but nothing enforces that.
- **To stop Radius's search:** set web search to "Off" for your organization at Radius, or switch off "Add Radius tools to Pi" in Pi Roam's Settings, Radius, which takes Radius's other tools away too. Another search stops when you remove its MCP server.
- **Pages read with `curl`** no switch stops: agents have a shell. Write "Don't look anything up on the web" into the project's `AGENTS.md`; that is asked of them, not enforced.

## The plugins

Each one can be switched off on Pi Roam's Plugins page. Chats and the other plugins keep working.

### Ultimate's core and what needs it

Together these make Ultimate. On the Plugins page they carry its U. Switch the core off, and Pi Roam offers to switch the thirteen others off with it.

| Plugin | What it does | Without it |
| --- | --- | --- |
| [agent](plugins/agent/README.md) | **Ultimate core:** @ultimate, its memory, and Ultimate above all projects | @ultimate is an ordinary chat without a memory |
| [branches](plugins/branches/README.md) | Gives each piece of work its own agent and copy of the repository; merges, checks and lands it | No work can be started or landed this way; what exists stays |
| [crew](plugins/crew/README.md) | Helpers such as a reviewer or a tester, long tests in the background, rules on what agents may reach | These are gone, **and with them the rules that keep @ultimate from editing files and Ultimate from acting without an owner** |
| [functions](plugins/functions/README.md) | Small prompts for a cheap model: a plain line for a command, a short name for a session, and your project's own. On from the start, with a small model through Radius or OpenAI Codex where connected, else of your chats' provider and company | Commands stand there as they are written, and a session is called by its first message |
| [goals](plugins/goals/README.md) | One goal per project with criteria and a report, also while you are away | No goals |
| [specialists](plugins/specialists/README.md) | Agents that use what was built in a project, each for one kind of work, with its own skills, tools and memory | No rows for them; their chats are ordinary sessions |
| [setup](plugins/setup/README.md) | The first page, and @ultimate for each new project | New projects are set up by hand, and agents can neither read nor change a project's settings or a coordinator's model |
| [move](plugins/move/README.md) | Moves a project to another Pi: one file with its settings, memory, a handoff and every chat, kept there as read-only, searchable Old conversations | No moves; a moved project's old chats can't be read |
| [loader](plugins/loader/README.md) | Only for those who work on Ultimate with Ultimate: loads a change once it landed | You load it yourself, on the Plugins page |
| [shell](plugins/shell/README.md) | The sidebar, the tabs, colours and type | Pi Roam's own look |
| [transcript](plugins/transcript/README.md) | How a chat looks: runs, tool calls, messages between agents | Pi Roam's own look |
| [subagents](plugins/subagents/README.md) | How helpers look: a line above the message box, a list, and who they are on top of their tab | Pi Roam's own look |
| [unread](plugins/unread/README.md) | Marks answers that are meant for you, and shows where new ones begin | Only questions are counted |
| [bar](plugins/bar/README.md) | A line at the bottom: agents at work, tokens, cost | No line |

### Independent plugins

They work on any Pi Roam, also with the core switched off.

| Plugin | What it does | Without it |
| --- | --- | --- |
| [ask](plugins/ask/README.md) | Question cards with several questions, the agent's pick, pictures and undo | Pi Roam's own question |
| [automations](plugins/automations/README.md) | Wakes an agent later: on a schedule, once another one answered, or when a script found news | Nothing is sent, and goals get no reminder |
| [threads](plugins/threads/README.md) | Takes one answer further in a side conversation | No side conversations |
| [context](plugins/context/README.md) | How full a chat's context is and what it cost | Pi Roam's own figures |
| [sounds](plugins/sounds/README.md) | Soft tones for questions, answers and landings; off until you switch them on | Silence |
| [stamp](plugins/stamp/README.md) | Agents learn when you write and from which kind of device, after an hour of quiet, on a new day and when you change device; each person can turn it off. Needs the patch input-asides | Agents don't know the time, nor phone from computer |
| [aloud](plugins/aloud/README.md) | A key under an answer that reads it aloud again in your voice of voice mode ([badlogic.voice](https://github.com/badlogic/pi-roam-voice)), where that is installed | No key |
| [recordings](plugins/recordings/README.md) | A screen recording from Hex, pasted as one file, is a card with its pictures and words | It is attached as any other file |
| [claude-code](plugins/claude-code/README.md) | Claude's models through the `claude` command on your machine, with that command's own login | No Claude Code to choose; sessions that use it need another model |
| [reader](plugins/reader/README.md) | On a phone, a button that hides everything but the conversation | No button |
| [video](plugins/video/README.md) | Agents watch video files: frames with their seconds, and what is said, written down on this machine | Agents can't see a clip |

## Limits

- **An update of Pi Roam takes the patches away without a word.** Run Ultimate's command again: it brings them back, or says that there are none for the new version yet. We make them for each
  build of pi.dev's Pi Roam once it is out, so that can take some days.
- **A Pi Roam from npm gets no patches yet,** and the Mac app always starts its own Pi Roam without them. Ultimate runs there all the same, but without the patches:
  - What an agent did for an answer opens in a pane at the side, as in Pi Roam, instead of unfolding in the chat.
  - Your own messages don't say how full the context was, and nothing above an answer says which agent is speaking.
  - The instructions an agent works by are sent, unshown, to the browser of everyone who may read its chat. They include one line for each thing @ultimate remembered.
  - Loading plugins while agents work can end a run.
  - Agents don't learn when you write, nor from which kind of device.
  - Text you typed can be lost in a few cases, such as sending without a connection.
  - GPT-6 Astra, 6.2 Astra and 6.3 Astra under a ChatGPT login have 272,000 tokens of context, not 872,000.
  - The message box takes files of up to 25 MB, and an upload is cut off after 5 minutes.
- **Landing is an agreement, not a wall.** An agent that runs commands on your machine could write to your branch directly, past the checks.
- **A command that uses too much memory is ended, not the whole Pi, but only on Linux with systemd.** The commands of one session together may use 40 % of the machine's memory, at least 4 GB; so may each
  check, setup command and background test. Several at that size at once can still fill the machine. On a Mac there is no limit, nor for a Pi Roam started over SSH or in a container
  ([details](plugins/crew/README.md#memory)).
- **While you work alone, changes land without asking you.** Once somebody who is no owner has a role, each new one waits for the yes of an owner. You are the owner of the Pi Roam you installed.
- Pi Roam's page opens only on the machine it runs on, until you set up its remote access for your phone or other computers.
- The page is in English and German. Agents get their instructions in English.
- **No voice input yet.** Ultimate's own dictation is gone, and reading an answer aloud again needs voice mode too; their place goes to voice mode ([badlogic.voice](https://github.com/badlogic/pi-roam-voice)), which isn't in Ultimate's install yet: it comes with a later release, once it is tried on pi.dev's Pi Roam 1.12. Ultimate already draws it in its own look where it is installed.
- An update of Pi Roam can break parts of the look. You then mostly see Pi Roam's own.

## Your own plugins

To change how Ultimate works or looks, write a plugin of your own rather than editing ours: an installed Ultimate refuses to update over changes in its
folder. Ask Ultimate: it offers a setting first, then a plugin that adds to or overrides ours, and builds that as a project of its own. What holds
across our releases, and what may change, is in [plugins/agent/docs/own-plugins.md](plugins/agent/docs/own-plugins.md). To share one, give its
repository the GitHub topic `ultimate-plugin` (on npm the keyword): Ultimate looks there before it writes one, and says that nobody reviewed it.

## Contributing

This is my daily driver, shared as my way of working with agents: take from it what works for you. Pull requests with fixes are welcome, and a bug without
a fix goes to Discussions, as issues are off; feature pull requests get a label and are rarely merged. Fork it, add what you need, and cherry-pick or pull in from mine. Ideas and votes go to
[Discussions → Ideas](https://github.com/HazAT/ultimate/discussions/categories/ideas), with no promise that I answer; to reach me, write to me on X
([CONTRIBUTING.md](CONTRIBUTING.md#pull-requests-and-ideas) has the handle). Releases come irregularly,
whenever there is something worth sharing, so their numbers are CalVer. I keep it up to date for as long as I use it every day.

[CONTRIBUTING.md](CONTRIBUTING.md) says more, and how to check a change and try it on a throwaway Pi Roam; [scripts/README.md](scripts/README.md) explains
the tools for that. [AGENTS.md](AGENTS.md) has the rules agents work by here.

## Licence

[MIT](LICENSE). What the plugins contain of others is in [plugins/NOTICES.md](plugins/NOTICES.md).
