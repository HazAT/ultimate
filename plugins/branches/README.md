# Branches

An agent hands a piece of work to a *branch*: a new session with its own git worktree and its own chat. The branch commits and
submits. The *lander* then merges that commit with the target branch, runs the project's checks on the result, and only if they pass moves the
target forward. Whoever started the branch hears what became of it, the worktree is removed, and the session is archived 2 days later.

So several agents can change one repository at the same time, and `main` only ever gets what passed the checks.

## Set up a repository

It needs git 2.36 or newer on the device the Pi runs on ("This device").

A project gets one **Repository**: from the note under its message box, or with **+ New here** in its Settings. A project below another one uses
the outer one's, unless it gets its own. Its settings:

| Setting | What it is | Default |
| --- | --- | --- |
| `folder` | the repository on This device; can't be changed later | |
| `target` | the branch to land on | `main` |
| `checks` | shell commands run in order on the merged result, each with a limit in minutes. Every landing waits for them: under a minute in all is best | none; 30 minutes |
| `background` | checks no landing waits for, and when they run ([Background checks](#background-checks)) | none |
| `setup` | shell commands run in each new worktree, such as installing packages; the lander's own worktree gets them too | none |
| `push` | a remote the target is pushed to after each landing, never by force | none |
| `after` | one command run in `folder` after each landing, once the target moved and was pushed, such as a restart; at most 10 minutes | none |
| `preview` | one command that starts the app in a branch's worktree, listening on `$PORT` ([Previews](#previews)) | none |
| `isolate` | whether each branch gets a worktree of its own | on |
| `worktrees` | where new worktrees go | `~/.local/share/ultimate-branches/<repository>/` |
| `prefix` | what the git branches' names start with | `ultimate/` |
| `files` | files every coordinator has whole in its context, paths relative to its worktree ([Files in the context](#files-in-the-context)) | none |
| `tools` | tools from elsewhere in this Pi that the project's agents get, a group or a single tool a line, by the names agents call them ([crew](../crew/README.md#what-a-projects-agents-get)) | none |

A change of `isolate`, `worktrees` or `prefix` counts for branches started from then on. With **isolation off** a branch works in the repository's own
folder. There is nothing to land then: it ends with a note of what it did.

@ultimate sets them too, but for `folder`, `worktrees` and `prefix` ([setup](../setup/README.md#a-projects-repository-settings-by-its-ultimate)). Below each setting stands who changed it last, and when, from the first change
on. **Save** sends only what was typed, so it takes back nothing that changed meanwhile.

## Starting

People ask an agent, normally @ultimate. The agent has these tools, `ultimate__branches__repository__…` in code mode. A branch's own session calls
`submit`, `conclude`, `tell` and `preview` directly, under short names as Pi Roam's own direct tools have (`branch_submit`, `branch_conclude`,
`branch_tell`, `branch_preview`), which its scripts call too:

| Tool | What it does |
| --- | --- |
| `start { title, topic?, prompt, why, machine?, files? }` | starts a branch. It knows only its `prompt` and its `files`; `why` is for people, on its card |
| `submit { divergence }` | from the branch: hands its commit to the lander, and says how the result differs from the task |
| `conclude { branch?, note }` | ends a branch that won't land. A branch that was only to assess something ends itself so, with its report as the note |
| `wait { branch?, for }` | records that a branch can't go on before another one has landed |
| `tell { text }` | from the branch: leaves its starter a note that wakes nobody |
| `preview {}` | from the branch, where the project sets how its app starts: starts it from the branch's worktree and answers its address |
| `list {}` | the branches, with the reason why one was refused, stopped or waits |
| `settings {}` | for a coordinator: how the project lands, to read alone |
| `chat { branch, after?, project? }` | for @ultimate, and with `project` for Ultimate above all projects: what was said in a finished branch |

- **`topic`** is the label people know a branch by: at most 24 characters, a longer one cut to the whole words that fit, unlike that of every other open branch. One that is taken or left out is
  replaced by the first words of the title, with a number if those are taken too. Each branch also gets one of eight colours.
- **`title`** has at most 36 characters, so that the sidebar shows it whole. Agents are told so; one of more than 40 is cut to its whole words that fit 36, and the tool's answer names the title taken. It stays the branch's: to have another, conclude it and start anew. The detail belongs in the
  `prompt` and in the divergence. Branches from before keep their longer titles. Markdown's signs are taken out: titles show, and are committed, as they are typed.
- **The title and the divergence** become the message of the merge commit, for good and perhaps in public. Agents are told so; nothing checks it.
- **Its model** is the one set for coordinators under "Model families" (`ultimate.crew`). Without one it is that of the session that starts it, or the project's default where that isn't offered.
  While the one set isn't offered, nothing starts.
- **Its card** at the top of its session says who and why. *Who* is what the run that called `start` answered, read by the server from that chat: a person's message or answer
  by their name, their words passed on from another chat, an automation, another session's agent, a branch's news, a report; none: its starter went on by itself. Nothing of it is the agent's word.
  *Why* is the agent's `why`, in its words for people. The landing's card names as "asked by" the people whose own words *who* holds. Branches from before show neither.
- **A call cut off by a restart** may have started its branch all the same: `list` before starting it again.

## Files in the context

An agent gets a file whole in its context, without a call to read it and without deciding to, in two ways:

- **For every coordinator of a project:** the setting `files`. Each is read from the coordinator's own folder before each turn, like `AGENTS.md`: an edit counts from the next turn, and a compaction loses none. A heading names them with their size in tokens; the handoff card's system prompt shows each. A new branch whose worktree lacks one after `setup` doesn't start, and says so; one that goes missing later says so in its place in the context, with what to do.
- **For one handoff:** `start` takes `files`, as crew's `role` does for a helper. They are read in the starter's folder at the call, and follow the brief once, each tagged with its path. A file that can't be read refuses the call; together they may have 200,000 characters. The handoff card shows each beside the brief, folded, with its size.

Paths are relative to the folder they are read in, without `..`; a link inside it is followed. What a file holds stands in that chat: whoever may read the chat reads it, also what git ignores. Every listed file costs its tokens on each turn.

## Landing

One submission at a time per repository:

1. The lander puts its own worktree on the target's tip and merges exactly the commit that was submitted. The setup commands run before that, and only when this worktree is made anew: what a branch adds to the
   project's packages, a check has to install itself.
2. It runs the checks on the result. A check is stopped at its limit or after 5 minutes without output. Each has a memory limit ([crew](../crew/README.md#memory)). One that changes a tracked file fails.
   A command that ends in a pipeline fails too where a part before its last one failed (`npm test | tail`), not where that part was only cut off by a reader that stopped early (`| head`). So do setup, `after`, previews and crew's background tests: they all run through `shared/command.ts`. Until this changed, such a check passed.
3. If the target moved meanwhile, it starts over, ten times at most.
4. It moves the target forward to that merge. Where the target is checked out, git moves the files too, and refuses if a local change or an untracked file is in
   the way.
5. It pushes the target, if a remote is set. A failed push leaves the landing as it is; the next landing pushes both.

**Refused?** The branch gets the reason and the end of the output, fixes the cause, commits and submits again. Its starter isn't woken for that.

**In the history** a landing is one merge commit: its subject is the branch's title, below it the divergence. `git log --first-parent <target>` lists
the landings, `git revert -m 1 <commit>` takes one back whole. For a Private branch, or one that somebody in the project may not open, it says only
"Merge a branch into `<target>`"; its own commits land with their messages as they are.

**The repository's page** shows what lands now, what waits, and the last 200 landings: each step with its time, the end of what the commands
printed, the commits and the changed lines. `ultimate.shell` has a row for it in the sidebar.

Git needs a name and an email in its settings. The repository's git hooks don't run in a landing.

**After a crash or a restart** a start goes on where it was, a landing begins again from what git says, and no message is lost or sent twice. After
five crashes in a row the submission fails. **A reload of this plugin** leaves a check running, and the landing goes on with it while the target stays where it was.

## Background checks

Slow checks, a whole test suite or a live test, belong here: landings stay fast, and the target is still checked as a whole.

- **When:** every so many hours, but only once something landed since the last run; after so many landings (1: after each); and when asked: **Run now** on the lander's page, for who may change the Repository settings, or @ultimate's tool `check-now`, which an automation can have it call. Neither the clock nor landings: only when asked.
- **How:** on the target's newest commit, in a worktree of their own beside the lander's, set up as that one is. Each check runs even where one before it failed, so that one shaky check hides none below it; only a failed setup ends a run early. A run starts only while the lander is idle; a landing that comes meanwhile isn't held up, and gets ten times the processor and disk weight of the run's commands (systemd's `CPUWeight` and `IOWeight`). Each command has its limit in minutes and the memory limit of every check, but no stop for silence: a check silent for longer than `quiet` minutes (5) gives @ultimate a note and goes on. Each command's whole output goes to a log in the plugin's folder for the repository; the last 20 runs keep theirs.
- **Who hears:** the project's @ultimate is woken once they begin to fail, with each check as passed, failed or didn't run, the landings since they last passed (`git log --first-parent`), the end of each failed check's log, about 150 lines in all, and the logs' paths. While they keep failing nobody is told again; once they pass, @ultimate gets a note. A run asked for by hand always ends with word to @ultimate: the same wake when it failed, a note when it passed, each with every check's time and log. Its `<now>` says so too while they fail, and its `list` has the newest run under `background`. Only a project right below the Pi is found: one further down hears nothing.
- **Where people see it:** the lander's page shows the last run with its steps and output, when the next comes and **Run now**; the lander's row in the sidebar says "background failed".
- **Slow landings:** where the median of the last five landings since the landing checks last changed took over a minute, by the lander's log, @ultimate's `<now>` says so, with the slowest checks by their place, and asks it to propose which to move here. Once the landing checks or these were changed while landings were slow, people have decided: it says so again only when the median grows to half again what the first landings after that change took.

A restart or a reload of this plugin begins a run under way anew. The owner's yes to a landing doesn't cover them: they run the commands the owner set on what landed already.

## Approvals: an owner's yes

Pi Roam doesn't say which person caused an agent's run. So a submission lands by itself only if nobody but owners has a role anywhere in the Pi when it is
submitted and when it lands. Otherwise it waits for an owner, before the lander runs a setup command or check for it, as the checks run its code with the
rights of the server's user. This is looked at anew each time: once everyone who isn't an owner is made one or loses their role, the next submission
lands without asking, while a question already open stays until it is answered; somebody who comes later and is no owner is asked about again.
So taking somebody's role away doesn't take back what they did: work they steered in a branch while they had one lands without an owner's yes once
nobody but owners has a role any more. Look over a branch they had a hand in before its next submission.

- Every owner gets the question in their Inbox, with the commit, the changed files, the divergence, the commands that will run and the push. The first
  answer counts. An Admin who is no owner isn't asked, and no agent can answer.
- **A yes given beforehand:** another plugin may say that an owner agreed to a branch's landings in advance (`AdvanceApprovals` in `contract.server.ts`;
  [Goals](../goals/README.md): an owner's hands-off goal, for its branches). It counts as that owner's answer on the card, for that very submission and only
  while they are an owner. It is asked only before any card goes out: once cards are out, they are answered as always, and a new submission asks it again.
- It names those who had a role and were no owners when it was asked. It also names the people whose own words, in the session that started the branch, were in the run that started it: typed, a card they answered, or passed on.
- A yes covers this commit, target, checks, setup, push and `after`. If one of them changes, or the branch submits again, the question is asked anew.
- A no goes back to the branch in the owner's words. No answer within a week counts as a no.
- Other submissions don't wait for it.

## Previews

Where a project sets `preview`, a coordinator calls `preview {}` (directly) for a link to the running change, which it puts on the card that asks a person's yes.

- **It starts the command** in the branch's worktree, with a free port as `$PORT`, and waits up to 60 s for an HTTP answer; one that ends or doesn't answer is refused with the end of what it printed. Called again, as after a new commit, it starts anew on the same port, so the link stays.
- **The link** is a private port forward of This device, opened in the coordinator's name ([Pi Roam's port forwards](https://github.com/earendil-works/pi/blob/main/apps/roam/plugins/ports/README.md)): it opens for the owner whose Radius account the Pi uses, on any of their devices, and for nobody else. Without Radius, or with remote access off, there is none, and `note` says why; `local` works on this machine only. The agents' port forward tools' switches don't govern it.
- **It ends** when the branch lands or is concluded (before its worktree goes), after 24 hours, when its command ends, and at a restart of the Pi. A coordinator that stops leaves it up until one of these; a reload of this plugin leaves it running. A third preview in a repository ends the oldest.
- **Limits:** only for branches on This device in a worktree of their own. It shows the branch, not the branch merged with the latest target. Files git ignores, such as a `.env`, come only through `setup`.

`after` runs as part of the landing, so the next one waits for it. A run after a crash may run it again. Its failure leaves the landing as it is, and is told to whoever started the branch, with the end of its output. An owner's yes covers it as it covers checks.

## Its changes, beside its chat

While a coordinator has changed something, a key stands at the top right of its chat, on a phone above the message box: `+120 −14`, or the number of files where no lines changed, as after a rename. It opens and closes Pi Roam's
Changes pane beside the chat. It isn't there while nothing has changed, in a branch without isolation, once the worktree is gone, or for somebody who may not read it. `ultimate.subagents` draws it, as that one stands around the chat.

- **What they are compared with:** the target branch, from where the branch last had it, with what isn't committed. Pi Roam alone takes the remote's default branch, and counts what others landed once the target is merged in.
- **On top of the pane,** in every session that has it, stands what kind of change it is: Code, Tests, Markdown and Patches, by the files' paths, each with its files and lines. A kind unfolds to its files, by folder; a file's press
  has the pane below show its diff. A new folder of 100 files and more, which Pi Roam lists as one, is counted by itself.
- **Every file in the pane starts folded** to its one line; a press on its chevron or on the line's empty room unfolds it, one on its name opens the file as before. Its diff is read only then. What was unfolded stays so, by its
  path, through refreshes, other scopes and layouts, until the pane is closed. New files come in folded; one picked in a list comes unfolded. The number of a file's comments stands in its line. Without this, as where Pi Roam changes a name
  it goes by (`changes-folded.ts`), files start unfolded. There is no key for all of them at once.
- **Long lines wrap** in both layouts, the numbers and the sign at a line's first row. A key before the layout's turns that off and on again, remembered on that device (`changes-wrap.tsx`). Without
  it, as where Pi Roam changes a name it goes by, its diffs scroll sideways as before.
- **Read** when the chat is opened, when a run ends, and every 30 seconds while the agent works and the page is in sight: some git commands on the branch's machine. The pane below reads at the end of a run or with Refresh.
- **Limits:** the pane opens on what isn't committed, if there is any; Branch in it shows all, and so does a file's press. One commit that merges the target shows all that came with it. After a landing the lander's log has the numbers.

## When a branch stops

A branch has stopped when its session works no more and nothing of it is on the way to the target.

| What happened | Its starter hears | An owner's Inbox |
| --- | --- | --- |
| Its run failed | at once | at once |
| It ended its turn without submitting | after a minute | 10 minutes later, if nobody took care of it |
| The same, after an answer to a person who wrote in its chat | nothing: it waits for that person, and rests in the sidebar | nothing |
| A person stopped it | after a minute | nothing |
| Its landing was refused and it works on that | nothing | nothing |

- **Talking with a person** is no stop: a branch somebody brainstorms with lands nothing yet, and only they can move it. Its last input has to be a person's message, typed in its chat; an agent's, a plugin's, an answer to its question or words passed on from elsewhere don't count. Once its landing was refused, its starter hears as above also when a person wrote last, and no owner is asked.
- **No stop** is waiting for a person's answer, a test run of `ultimate.crew`, a subagent, a branch it started, or another branch it was said to wait for.
- **Before it stops:** a rule of the harness (`rules.ts`, `no-idle-end`) catches most of these first. When a coordinator's final answer would leave it with none of the above and no person spoke to it last, its run goes on once with what to do: submit, conclude, ask, or `wait`. The next answer stands, so a coordinator that knows better ends its turn after one more turn.
- **In the Inbox**, **Try again** tells the branch to go on. **Leave it** changes nothing, and nobody is asked about this stop again.
- **Settling it** is up to whoever started the branch: conclude it, tell its session what to do, or record with `wait` what it waits for. After 10 minutes without that the sidebar calls it stuck.
- Each stop is told once, also after a restart.
- **Its model isn't available:** where a plugin offers another (`Fallbacks`; crew's "Fallback" under Model families), the branch is moved to it and goes on instead, and its starter gets a note. If that one fails too, it stops as above.

**Waiting for another branch.** The branch itself or its starter says so with `wait`. It then doesn't count as stopped, and it is woken once the
other one landed, stopped, was concluded, could not start, or had its session archived or deleted. A refused landing doesn't end the wait, since that branch is trying its repair. Two
that would wait for each other are refused.

**Notes** (`tell`) stand in the starter's chat and start no run: the agent there reads them with the next request. Of a branch started in a thread the main chat gets a note
too: what the branch left, and that it landed, was concluded or could not start. A question left as a note may lie for
long, so what somebody must decide goes as a message.

## Cleanup

Once a branch landed or was concluded and its session is idle, its worktree and git branch are removed. Its session stays for 2 days after that, then it is archived
(once idle), and the page says that it isn't available.

- **For those 2 days** its chat opens from the sidebar's Landed and Concluded rows, the lander's log, Inbox cards and links, for the same readers as before.
  It is read only: where its message box was, in its threads' and subagents' tabs too, a note says until when. Nothing else stops a message to it, from another
  agent say; its agent would answer without a worktree, and `submit` refuses it.
- **A timer in the store** holds the 2 days: a restart or a load of this plugin goes on with it. A session archived by a person meanwhile stays as they left it, also once they restore it.
- Branches finished before this came were archived at once, and stay so.
- **What it left running ends first,** whether its worktree goes or is kept: what its session's commands left behind, found by the session's memory group (`../shared/memory-group.ts`) wherever it went, also detached (`setsid`, `nohup`, `&`), with all it started and its process groups and sessions: SIGTERM, SIGKILL after 5 s. A process is never ended for its working folder alone, nor one on a terminal or what that started: a person's shell in the worktree stays, with its jobs. A branch at work is never touched. Linux with systemd only, and not for a clone on another machine. Elsewhere, as on a Mac, nothing is ended and commands have no memory limit: a coordinator's prompt says so, previews end by themselves, and the rest it ends itself before it submits or concludes.

**It is kept, with the reason, while anything in it isn't on the target:** uncommitted changes, untracked files, commits, or a git repository inside it with
work of its own. Then either its session commits and submits, or an Editor discards exactly what was shown to them.

**Ignored files go with the worktree** (`node_modules`, build output, a `.env`), and so do commits that only git's reflog still knows.

**Scratch files go with it too.** Each worktree on This device has a folder of its own as `TMPDIR` (`~/.cache/ultimate/tmp/<hash of its path>`, `../shared/scratch.ts`): its agents' `bash`, `test`, setup, previews, the lander's checks and the background checks run with it, so what they and npm put there (Node's compile cache among it) stays out of the machine's /tmp, often a small tmpfs every session shares. It is short because a Unix socket's path may be at most 107 characters, and Chromium puts one there. It goes when the worktree is removed; the lander's and the background checks' are emptied at each run, and at each load of this plugin those of worktrees gone by a crash or by hand go. A coordinator's command that writes under a literal `/tmp` is refused once (the rule `scratch-in-tmpdir`); made again, it runs. A clone on another machine keeps that machine's /tmp.

A session restored from the archive has its chat and can answer, but no worktree: more work needs a new branch. Deleting the Repository cleans up its branches by the
same rules.

## A finished branch's chat

`chat` gives @ultimate what people and agents wrote in a landed or concluded branch, with the task, the questions and answers, and the note it
was concluded with. No tool calls, output or pictures, and nothing of its threads and subagents. It comes in parts of about 30,000 characters;
`next` of one is the `after` of the next.

- The session stays archived. The words were copied into this plugin's store right before, and go once the session is deleted.
- Only @ultimate reads it, only in its own project, and only while everybody who reads @ultimate's chat may open that session. Of a Private branch nothing
  is kept. Ultimate above the projects names a `project` and may read what that project's @ultimate could.
- A session that a person archived by hand can't be read, also after it was restored.
- Beside the words its steps are kept too, each tool call with its arguments and result, each cut at 2,000 characters and without what looks like a secret: about 4 KB for each call. Only
  `read_chat` and `search_chats` of `ultimate.crew` read them, for a project's @ultimate and Ultimate, where owners alone read its chat. A chat kept before has none.
- So are the steps of its helpers and threads, those that finished too: `read_chat` names them in `conversations`. A chat kept before has none.

## On another machine

`start` with `machine` has the branch work on another machine of the Pi, such as an SSH host. It needs git and a POSIX shell.

- The server sends a whole clone there as a git bundle and runs the setup commands in it. The clone has no remote and gets no sign-in.
- On `submit` the commits come back as a bundle of 256 MiB at most, and land as any other. **The checks run on This device**: what only the
  other machine can test, the agent tests there before it submits.
- Out of reach: a start is tried for 15 minutes, a submission is refused and can be sent again, a cleanup waits. Nothing else waits for that machine.
- The card of the start and the sidebar ([`ultimate.shell`](../shell/README.md)) name the machine, to those who may see it.
- With isolation off, a branch can't work on another machine.
- Which machines: those the starting session's agents have Work on. To rule one out, hide it at the project or take that right away.
- Bundles are held in memory, so a repository of gigabytes doesn't fit.

## Who may do what

By their role in the project:

| Who | May |
| --- | --- |
| Viewer | see the target, and the branches and landings whose session they may open |
| Editor | also conclude those branches, and discard a kept one's work |
| Admin | also make and configure the repository, and see its folder, worktrees, commands and their output |
| Owner of the Pi | also say yes to a landing |
| Ultimate, above the projects | read these settings, and change them for an owner who asks it to, in that owner's name ([setup](../setup/README.md#a-projects-repository-settings-through-ultimate)) |
| The project's @ultimate | read and change these settings by itself; while somebody who is no owner has a role in the Pi, only for an owner's own words ([setup](../setup/README.md#a-projects-repository-settings-by-its-ultimate)) |
| Coordinators | read these settings |
| The project's agents | start branches; submit, conclude and leave notes from their own; conclude those they started, or have them wait |

Making, configuring and discarding also need the person's Use of This device, since the commands run there as the server's user.

- **The server decides what reaches a reader.** Without Admin rights nobody gets commands, paths or what a command printed. Whoever may not open a branch's session sees
  nothing of it. In a chat whose readers may not all open that session, agents get only its id and state.
- **Two exceptions:** what @ultimate and coordinators read of the settings stands in their chats, for everyone who reads those, without what looks like a secret. And whoever started a branch also reads the last 12 lines of the check that refused it, and so does everyone who reads that chat.
- **The system prompt and the tools** on the card at the top of a branch's chat, their sizes too, are for Editors. The tools an agent calls directly are those it started with. Those
  of its scripts are today's, as nothing keeps which they were at the start; the card says so. A Pi Roam without the patch prompt-stays (`upstream/README.md`) still sends the prompt itself, unshown,
  to the browser of everyone who may read a session.
- **The project's icon:** everyone who sees the project gets the `.pi/icon.svg` that landed ([shell](../shell/README.md)). A page draws it as a shape, so nothing in it runs, and the server passes on plain shapes alone: a small file of references
  or filters would stop the page of everyone who sees the project.
- **The repository on GitHub:** everyone who sees the project gets its `owner/name` and whether it is public, private or internal. That comes from GitHub's command line `gh`; without it
  nothing is claimed.

## What it does not protect

**An agent with bash on This device can write to the repository, `main` included, without the lander.** The lander is the agreed way, not a wall. A yes
protects from what lands through it, not from what an agent, or a Participant who asks one, can do on This device anyway. And the checks run the branch's
code with the server's rights.

## Limits

- The lander, its checks and the push run on This device only.
- A commit whose content reached the target another way (a rebase, a squash) counts as not landed, so its branch is kept.
- A program an agent left running may still write into the worktree in the moment before it is removed. That is lost.
- Changes hidden from git (`git update-index --assume-unchanged`, `--skip-worktree`) aren't seen.
- **Another program that lands on the same repository** has to take the same lock: SQLite's `BEGIN EXCLUSIVE` on `ultimate-landing.lock.db` in the repository's common git
  directory, held while it compares and moves the target. The lander waits two minutes for it, then the landing fails. Plain git commands don't take it; one in that same instant can leave files staged in
  the checkout. Never delete the file.
- If a branch still `starting`, queued or landing should end, `conclude` refuses and says so: since when, on which owner's yes it lands where one was asked, and that a landing is taken back afterwards with a revert in a new branch.

## For other plugins

`contract.ts` has the kind `RepositoryKind` with the live lists of branches, the queue and the log, and no server or React import.
`GET /x/ultimate.branches/preview/<port>/<id>` leads to a preview made with this repository's `scripts/lab preview`, or says that it has ended. It asks only ports 4850 to 4899. Whoever reaches
the Pi may open such a link; the preview itself decides who gets in.

`StartCard` in `contract.web.ts` draws the start of a chat that is no branch's as the handoff card is drawn, from the same places: a head, a few words, then what the agent was given. `ultimate.crew` uses it for side chats and
specialists' chats.

`OwnCommits` in `contract.server.ts` commits single files an agent made, on the target branch in the repository's own folder and past the checks, for a plugin whose landed file gives an agent folders of its own
([specialists](../specialists/README.md#its-files)). It holds the landers' lock while it does, takes nothing that is staged or changed since, and pushes nothing.

## When it is off

No branch can be started, submitted or landed. Worktrees, commits and what was stored stay, and go on once it is on again. In old chats the cards about branches
become plain text, and `ultimate.crew` logs an error.
