# Loader

For a Pi whose plugins run from a repository that one of its own projects works on. What lands there is loaded by itself, after a copy of the stored data where the change may touch it. What then fails is told to that
project's @ultimate. On any other Pi it does nothing.

## What it does

- **Which repository:** the Repository (`ultimate.branches`) of a project right below Pi, if plugins of this Pi run from its folder (or it is one itself, as Pi Roam's scaffold makes it) and its target branch is checked out there.
- **When:** it looks every 2 seconds whether the target moved, whoever moved it: the lander, a commit or a pull. Commits that touch no plugin load nothing.
- **How:** with Pi Roam's own Apply. Agents go on, open pages load the new code. It never restarts the Pi.
- **At once:** it waits for no work under way. A reload leaves a landing's check and an agent's test run running (`lasting` in `shared/command.ts`), and the new code of `ultimate.branches` or `ultimate.crew` takes them over
  in the same server process. A check goes on only while the target stays where it was: what landed on the repository it checks moves that, and its checks begin again on the new target anyway. What else a reload
  cuts off begins again: the setup commands of a branch being started or of the lander's worktree, git's steps. Only a restart of the Pi ends a test run (its agent is told) and begins a check again.
- **Only what is committed:** while the plugins' folder has uncommitted changes, or a plugin elsewhere in this Pi was edited, it waits, and says so after a minute.
- **Packages first:** if the lock file asks for others than are installed, it runs `npm ci --ignore-scripts` in a clone, 5 minutes at most, and swaps the result in. It takes the
  npm that came with the Node this Pi runs on. Where that has none, as with Pi Roam's own installer, it takes the one on the server's `PATH`, else the one on your login shell's, run with the Pi's Node; a version manager's
  shim may choose its own. If that fails, the old packages and the old code
  stay. Pi Roam's label "needs install" then goes only with the patch needs-install (`upstream/README.md`), or in Pi Roam 1.12; else it stays until a restart and means nothing.
- **A copy first:** if code changed that may store data, every store is copied before the load. The last 3 copies are in `ultimate-loader/` in the Pi's state folder
  (`pi-roam paths`); a load that is called off after its copy takes back only that one. **They hold the Pi's sign-ins:** never copy them elsewhere. Without a copy nothing is loaded.
- **Once per commit:** one that fails isn't tried again; the next one is. A copy that failed is tried again every minute, packages with the next commit or start. What still isn't running after 3 minutes,
  as after a load that cut a session off, is applied once more.

## When something fails

@ultimate gets a card with the commit, what failed where and where the copy is, and is asked to have it repaired. It hears once of:

- a plugin that doesn't build or load, on the server, in a session or on an owner's page. Session code that doesn't build is told before any session runs it only from Pi Roam 1.12 on;
- a part of an owner's page that throws while it draws;
- `ultimate.agent` or `ultimate.branches` loaded but silent, as after going back past a change of stored data;
- an object of a plugin of ours that loaded and then fails to start, on the server or in a session: a store whose tables refuse its code, code that throws at its start. Pi Roam lists such a plugin as loaded and
  says so only in the server's log (`activation_failed`, `object_failed`), so the loader reads that log at each look. It counts from the line until a load changes that plugin's `server.ts` or `worker.ts`, or what they
  import, which starts its objects again: if it still fails, the log says so again at once. A load that changed only its page keeps it, a restart forgets it. Lines from before the last such load don't count:
  when that was, git's record of the branch says, so that a loader loaded anew since doesn't take a mended failure for a new one;
- packages that could not be installed, and a load that has to wait or that Pi Roam could not do.

**A session that was only cut off** by a load restarts by itself. If another session took the new code in the same load, the card says that there is nothing to repair; else it counts as a failure, since broken code looks the same. The patch lost-message (`upstream/README.md`), or Pi Roam 1.12, removes one cause of that.
Such a card is news, not work: it is left in @ultimate's chat without waking it, and read with its next message. A coordinator that doesn't go on afterwards is told of by `ultimate.branches`, as any that stops. The card names each session with its project where that is another one.

**Whose load it was:** what Pi Roam records of an apply's sessions and steps names no plugin, so it is told only to the @ultimate of the repository whose load began last, if that was before the apply ended, with the commit loaded then. Other repositories' @ultimates hear nothing of it; a plugin's own failure is still told by the repository it is in.

**What it doesn't see:** code that loads and does the wrong thing, other plugins that load and refuse their data, an object of ours that is only waiting or failing for a while (Chord tries those again by
itself), a failure of ours that mends itself without a load (it is told until the next load of that plugin or a restart), every object failure while the server runs without its log (`pi-roam server` in a terminal) or the log is
written faster than 4 MB between two looks, a request type whose schema changed under the same version (Pi Roam says so only in the server's log), and everything while the server or the sessions' processes don't start. If it is broken itself, it can't say so: its repair is loaded
by itself while its old code still runs, else somebody presses Apply.

## What was broken, and who could repair it

Each was tried once: the break loaded, the server started anew on it, then repaired by @ultimate with `bash` where that still worked.

| Broken | What still ran | Who could repair it |
| --- | --- | --- |
| A type error | all of it, as Pi Roam builds without checking types; the project's checks stop it before a landing | @ultimate |
| A build error in `branches`, `agent` or `shared`, or code that throws at load | the old code until a restart, then none of that plugin | @ultimate |
| `crew`'s session code throws at load | sessions, without its tools, principles and guard | @ultimate |
| **`crew`'s guard throws** | sessions answer, but every tool call is refused | **a person:** turn `ultimate.crew` off on the Plugins page |
| **Session code ends its process** | no session starts | **a person:** `pi-roam plugin off <name>` in a shell, or the Plugins page |
| **Server code ends the server** | nothing | **a person in a shell:** name the plugin in `plugins.off` in the Pi's `pi.json`, then start it |
| `shell` throws | Pi Roam's own page or sidebar | @ultimate |
| `branches` loads but can't land | everything else | @ultimate, with a revert in the checkout |

## What owners see

The status bar (`plugins/bar/README.md`) shows owners the newest load: coming, loading, loaded or failed, with its commits and the plugins they change. It is kept in the server's memory, where the code that a load puts in
place goes on with it, and ends with the next good load; a restart forgets it, but for what fails since the start: that counts as a load. A load ended once Pi Roam records an apply that settled after it began. Failed means that something of the repository's plugins fails since, as
@ultimate's card says, or that Pi Roam couldn't apply it or its packages couldn't be installed. A load that is only repeated after 3 minutes isn't shown anew.

## When it loaded

Each load is told to the project's @ultimate once, naming what it brought by title and commit: the newest five, then how many older ones. Once all of it runs, as when the
`<now>` line below is gone, that is a note it reads with its next message, which wakes nobody: the landed message from `ultimate.branches` woke it already, and a load takes
seconds. What fails instead is the card above, which wakes it, and a load that only cut sessions off is the note for those. What a restart loaded is
told only where it fails.

## What @ultimate knows by itself

The `<now>` before its messages has a line on what landed and doesn't run yet: each commit's title and hash, and what the load waits for or which plugins fail to load or don't answer, and which objects of ours
loaded and fail to start, with why. No line: all of it runs. A commit that
touches no plugin is never in it, and one from a branch that was private when it landed is only counted.

The Ultimate above all projects gets the same lines of every project, each beginning with the project's name.

## Who may do what

It acts for the project; there is nothing to press or to set. Its card names a session only if everybody who may open @ultimate's session may open that one too and it isn't Private.

## Limits

- After a package's version changed, plugins that use it and didn't change themselves run with the older one until they change or the Pi restarts. @ultimate is told which.
- Two repositories with plugins of one Pi are loaded together, once both have their packages.
- A file saved during the load itself may be loaded although it isn't committed; @ultimate is told.
- A commit that lands while the one before is being loaded may run before its own copy is taken.

## When it is off

Somebody presses Apply on the Plugins page after each landing. There is no copy of the data, changed packages aren't installed, and nobody is told of a failed load but by Pi Roam's own notice.
