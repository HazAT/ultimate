# The scripts

## lab: a throwaway Pi to try a change on

`scripts/lab` starts a Pi Roam of its own with your worktree's plugins, four signed-in people, a project with a git repository and @ultimate, and a model that follows a script. It
costs nothing, several run side by side, and everything stays on this machine until `lab preview` opens an address. What it needs is in [CONTRIBUTING.md](../CONTRIBUTING.md).

```sh
scripts/lab up                      # about 25 s; prints the places: home (`/`), project, chat, ultimate
scripts/lab look busy               # pictures on desktop and phone, light and dark: read the "sheet" picture
scripts/lab check                   # the main flows as a table, about 5 minutes; exit 1 when one fails
scripts/lab fuzz                    # a random walk through the pages as three people, about 10 minutes ("Fuzz")
scripts/lab apply                   # after an edit in plugins/
scripts/lab down                    # ends it and removes everything
```

- `lab up --fresh` is a Pi as right after the install, before anybody chose a model.
- A lab ends by itself after 2 hours (`up --hours 6` for longer, at most 12; a preview keeps it longer).
- `lab help` lists all commands, `lab help look` the steps, `lab help model` what the model answers to.
- JSON goes to stdout, progress to stderr. Exit code: 0 good, 1 what you tried failed, 2 the command could not run.

### Look

```sh
# One page, sent to once and then looked at in all four variants
scripts/lab look chat --first 'prompt WORK please' --first 'wait Hello undefined'
# Two people on one page: what one does, the other sees without a reload
scripts/lab look new --as Owner,Viewer --size desktop --theme dark --video \
  --step 'Owner: prompt SLOW please' --step 'Viewer: wait Line 1 of' --step 'shot live' --step 'wait Line 12'
# A long chat as in real use, in German, at three widths: fails where something is too wide, and reads a box
scripts/lab look busy --size phone,320x568,desktop --lang de-DE --step fits --step 'measure [data-composer-footer]'
# What a person must not see
scripts/lab look chat --as Viewer --step 'never [data-composer-send]'
# The connection breaks and comes back
scripts/lab look chat --size desktop --step cut --step 'shot offline' --step back --expect ERR_INTERNET_DISCONNECTED
# The server dies and starts again
scripts/lab look chat --size desktop --step 'fault kill-server' --step 'shot offline' --step 'fault start-server' \
  --step 'gone Offline' --expect net::ERR_ --expect 'WebSocket connection'
```

- **Exit code 1** when a step failed, a plugin of ours fails in the Pi, or the console, the network or the Pi's server reported an error you didn't name
  with `--expect '<words of it>'`. All of them are in `errors`.
- **`busy` is the place to show a visible change in:** a long chat with long model names, hundreds of millions of tokens, German prices, long titles, helpers, news, a question and failures, all made up
  (`lab-parts/busy-script.mjs`). Its sidebar has every kind of row: branches that work, test, ask, rest and are stuck, one concluded but kept with its commit, one landing for as long as the lab runs, and two specialists, one at work and one asking.
  `look busy` also counts how many elements one element coming into the chat has the browser style anew, from a trace (`lab-parts/restyle.mjs`), and fails above 400, with the `:has()` rules that do it under "restyle": a page at rest styles under 200, one such rule the whole page, over 2,000.
  Without steps `look busy` also takes a picture of its lander's page (the place `lander`). The first command that names it makes it, in under a minute; it is a project of its own, so the other places stay as they are.
- **`prints` has specialists:** a project of its own with two, their chats, and a tool that one asked @ultimate for, built, landed and told back (`lab-parts/prints-script.mjs`), made in half a minute.
- **`phone` is 360 x 614** at 3 pixels per CSS pixel, what a page gets on a real one between the browser's bars. `--size` also takes any `<width>x<height>`; narrower than 768 it is a phone, with touch.
  `--lang de-DE` is the browser's language, which numbers and prices follow.
- **`measure` and `fits` instead of a script of your own.** `measure <…>` puts an element's box, its text size and what in it is too wide into `measured`. `fits <…>` fails on the last: cut off without "…",
  past the edge of its box or the window, or a word broken in the middle. Code, tables and tabs may scroll sideways. It sees widths only: what overlaps or looks wrong, the pictures show.
- **At most three `look` and `check` run at once** on a machine, across all worktrees; a fourth waits and says so. One that ends or is killed frees its place. Previews never wait.
- **Look at the pictures yourself.** `sheet` shows all variants at once; `pictures` are the single ones in full size. One
  marked "still changing" was taken after 6 s although the page kept moving, as while an answer streams.
- **No sleeps.** `wait` takes what a person sees: a button's name, a label, a text, or a CSS selector. It gives up after 20 s.
- **`never` and `gone` pass for a misspelt name too.** Show once that `wait` with the same words finds it for somebody who
  does see it: `--as Owner --step 'wait [data-composer-send]'`, then `--as Viewer --step 'never [data-composer-send]'`.
- `prompt` writes to the agent, `say` to the people in the session. By hand this matters: whoever opens a session while
  somebody else is in it starts in Pi Roam's chat mode, and the agent doesn't answer.
- People: Owner, Editor, Participant, Viewer. The guests joined the project through Pi Roam's own invite.
- `scripts/lab down` removes the pictures too; `--out <folder>` keeps them.

### Preview: let the owner try it

```sh
scripts/lab preview chat --title 'What changed'   # a link to that place, for 24 hours (--hours, at most 36)
```

**It is the Pi `lab look` takes its pictures of:** the same chats, and the plugins as of the last `lab up` or `lab apply`. So look at the preview's place with `lab look`, in any size and language, before you send the
link and while it is open. What your steps send there, the visitor finds there too. With several labs in one worktree both commands take the newest; `--lab <id>` names another.

This is for a Pi whose machine is in a [Tailscale](https://tailscale.com) network. The `link` leads through the maintainer's Pi and says there when the preview has ended; on any other
machine take `url`, the lab's own address. One button signs the visitor in as the lab's owner. Run again it keeps the address and starts the hours anew. `lab down` ends both.

- **Who gets in:** a device signed in to Tailscale as the owner of this machine, asked for every connection. Everyone else in that network is refused, tagged devices too, and so
  are other users and containers on this machine. It never listens on the internet or the local network.
- **What a visitor can do:** all that your user can on this machine, since a lab's agents have bash and aren't walled off. Tailscale SSH may give the same devices a shell already
  (`SSHPolicy` in `tailscale debug netmap`); if it doesn't in your network, don't use previews.
- **Nothing is left behind:** the lab's own process listens (`lab-parts/gate.mjs`), so no entry outlives it.

### The scripted model

The words in a message choose the answer: `WORK` reads and runs commands, `ASK` asks a question, `QUESTIONS` one of every kind in one card, `SLOW` streams for 10 s, `STEPS 60` thinks and runs a command in turn 60 times, `HELPERS` starts four subagents, `HANG` waits for an answer that never comes,
`FAIL` and `CUT` break, `START ok <title>` has @ultimate start a branch that lands, `START fail <title>` one whose run fails. `SCRIPT <json>` plays your own steps:

```sh
scripts/lab prompt new 'SCRIPT [{"think":"Hm.","calls":[{"name":"bash","args":{"command":"ls"}}]},{"say":"Done."}]'
```

A step's `usage` is what the model reports, as OpenAI's API writes it (`{"prompt_tokens":147000,"completion_tokens":1000,"total_tokens":148000}`): for a nearly full context.

It proves the plugin and the page, never how a real model behaves: for that, a lab can get one real model (below).

### A real model

When a change depends on how a real model or an agent function behaves (a tool's description, a video it watches, a card's live text, thinking shown, what Jev or a summary makes of a text), try it with the real one before you
submit, rather than on the Pi people work on afterwards. The scripted model is for steps without judgement: never let `SCRIPT` stand in for a function's answer. The scripted model stays the default, as `--real` costs the accounts' limits and money.

```sh
scripts/lab up --real                                                          # OpenAI's models through the Codex CLI's sign-in, and Radius's through a key
scripts/lab run roam-e2e --model 'OpenAI Codex/gpt-6.2-sol' --prompt '...'     # the cheap one; the up's "real" names it
scripts/lab run roam-e2e --model 'Radius/claude-haiku-5-5' --thinking off --prompt '...'   # cheaper still
```

- **Functions answer for real,** as on a Pi signed in to Radius: the whole Pi's functions model is Haiku 5.5 through Radius (`explain`, `name`, `judge`), the classifier Jev through Radius, which the setup chooses by itself as on any Pi; `lab up` prints them under `functions`.
  A function that classifies is one of the project's: commit `.pi/functions/<name>.md` in the lab's project (`<folder>/work/greeter`, `folder` from `lab up`; `plugins/functions/README.md` says how one is written); it counts within 10 seconds. Then an agent calls it as everywhere:

  ```sh
  scripts/lab prompt new 'SCRIPT [{"calls":[{"name":"codemode","args":{"code":"return await tools.ultimate__functions__tools__run({ name: \"asks\", input: \"Should I publish tonight?\" })"}}]},{"say":"Done."}]'
  ```

  The scripted agent only makes the call: the answer is Jev's (`{"kind":"classify","answer":{"type":"bool","probability":1}}`). A session on a real model calls them by itself.
- **Summaries:** a compaction's summary is a request of the conversation's model, so a session on `Radius/claude-haiku-5-5` (or OpenAI's) gets a real one; the scripted model's is a fixed text.
- **What goes in:** the Codex CLI's ChatGPT sign-in, which the lab's `openai-codex` provider reads from `~/.codex/auth.json` (`$CODEX_HOME`) by `lab-parts/sign-ins.mjs` for each request, so it lies nowhere in the lab and is never printed.
  It only reads the file and never refreshes: a refresh would use up the Codex CLI's own sign-in. An expired token is refused at `lab up` with its fix; a lab that runs on past it fails its requests.
  And the Radius API key in `~/.config/ultimate-roam/radius-lab-key` (scope `inference`, readable only by its user; `lab up --real` refuses to start without it and says how to make it). `lab up` signs the lab's Pi in with it as an owner does on the page (+ New, Model provider, Radius, API key), so it lies in the lab's Secrets until `lab down` removes the lab.
  A key in the lab's `models.json` would have been a reference only, but functions can't use a provider configured there (`plugins/functions/README.md`, "Limits").
- **Cost:** Haiku 5.5 is $0.10 per million tokens in and $0.50 out, Jev $0.042 in. A function's call is about 250 tokens in and 15 out: a few hundred calls cost under one cent. A turn of a session on Haiku costs about $0.001 at first, less with the cache; a compaction's summary about as much.
- In the page the model is chosen in a session's model picker; @ultimate and the project stay on the scripted one.
- A preview of such a lab lends the visitor these sign-ins too. It gives nothing new: the visitor already has all your user can do, the files included ("Who gets in", above).
- No Claude or Google sign-in in a lab.

**Landing waits for the owner's yes** while somebody who is no owner has a role in the Pi. `lab guests off`
takes the guests' roles away, so that branches started from then on land by themselves; `lab guests on` gives them back.

The `claude` command of a lab is a stand-in too (`plugins/claude-code/test/fake-claude.mjs`): it needs no login and costs nothing.

### Faults and machines

- `lab fault kill-server`, `start-server`, `kill-worker <session>`: a crash (SIGKILL). The server stays down until you
  start it. As a step: `--step 'fault kill-server'`. `cut` and `back` are steps only: they belong to one page.
- `lab wait [session] [--timeout 10m]` is what to wait with instead of `sleep`: it returns once the server answers and its plugins are loaded (as `fault start-server` does), with a session once nothing there has worked for 3 s; over the timeout it fails and names what still works. A fuzz round or anything longer goes through a background test.
- `lab machine` adds an SSH machine to the project: an Alpine container of this lab (its own filesystem). It needs rootless podman; without it the command says so and the flows `machine` and `elsewhere` of `lab check` are skipped.
  `lab machine remote` adds the Debian machine that `~/.config/ultimate-roam/lab-host.json` names, with a folder for this lab
  that `lab down` removes. It has no internet: copy in what a test needs. Only labs may use that account: the last one there
  also removes Pi Roam's daemon, uploads and terminals. A machine out of reach at `lab down` keeps the folder; the next lab
  there removes it after two days. Both print the machine's `name` and `folder`:
  `lab prompt new 'MACHINE Lab container /home/lab uname -a'` lets an agent work there.
- `lab log` is the server's log, `lab log model` what the model was asked. `lab run roam-e2e --model scripted/scripted --prompt hi`
  runs another script of this folder against the lab's Pi.

### Fuzz: pages nobody scripted

```sh
scripts/lab fuzz                                   # Owner, Participant, Viewer: 3 min each on a fresh lab, about 10 min
scripts/lab fuzz --as Viewer --minutes 10 --rounds 2
```

[Bombadil](https://github.com/antithesishq/bombadil) clicks, types, scrolls and goes back at random as one person and holds every page it reaches to the properties
of `lab-parts/fuzz-spec.js`: no raw envelope (`<sent`, `<sender`, …) in a message, the sidebar or the title; no console error, uncaught exception or 5xx; for a guest, nothing only an owner sees,
and the addresses only an owner may open tried straight away; every working mark gone again within three minutes, while the walk itself starts runs of the scripted model (`WORK`, `HELPERS`,
`START ok` …) at most every 90 s. Properties named `walk…` guard the walk: their violation means it signed out or changed the language past the blocklist, which keeps it off
Sign out, Sign-ins, Language and Restart.

- **Each run gets a lab of its own,** brought up and taken down by the command: a walk presses everything it may (it deletes, renames, switches plugins off) and leaves the lab changed for the next.
- **It costs** about 0.5 GB for Bombadil and its Chromium, held under 4 GB, beside the lab's 1.8 GB. Never in `check.sh`, a landing's or the background checks: it takes minutes and finds what no example names.
- **Bombadil** is the pinned release in `fuzz.mjs`, downloaded once into `~/.cache/ultimate-roam/bombadil/` and checked against the release's sha256; nothing of it is committed. It is before 1.0: a
  newer one may break the specification, so raise the version on its own and run the command once.
- **What it found** is in `dist/fuzz/<time>/` (`--out` names another folder): for each run `bombadil.log`, with every action and each violation with the values it read, and `trace.bin`, whose pages
  `bombadil trace --screenshots <folder> trace.bin` writes out. The JSON on stdout counts the violations by property; exit 1 when there are any, or a run broke.
- **Every night** `scripts/nightly-fuzz` runs it twice through on what landed last, for an automation whose script may take only two minutes: `look` (the automation's script, `{ seen }` on stdin) starts it at 3 or
  4 o'clock as a systemd user unit `ultimate-nightly-fuzz` in a checkout of its own under `~/.cache/ultimate-roam/nightly-fuzz/`, and tells of each finished night that found something or broke; `start` starts it now.
  It skips a night while a fuzz, a test run or this repository's `check.sh` runs, or below 7 GB of free memory. Results stay in `~/.cache/ultimate-roam/fuzz-results/<date>/` for 14 days.

### Add your flow to the check

A file in `lab-parts/flows/`, found by its name (`lab check roles` runs one):

```js
export default {
	about: "a Viewer sees the goal the owner set",
	expect: [], // words of errors that belong to the flow
	run: async (t) => {
		// Return words to have the flow skipped, as when a plugin isn't in this checkout.
		const scene = await t.open({ place: "new", people: ["Owner", "Viewer"] }); // also size: "phone", theme: "dark"
		await scene.run("Owner: click New goal"); // the steps of `lab look`
		await scene.run("Viewer: wait Ship it");
	},
};
```

`t.ask(session, text, { by: "Participant" })` sends a prompt, the owner's without `by`, and returns the run, the answer and the tool calls; `t.session()` makes a session.
A lab is checked again and again, so `wait` may find what an earlier run left. Work in a new session (`t.session()`,
`place: "new"`), or put a word of this run (a time stamp) into what you wait for. Words of your own prompt are on the page too.

Break what the flow protects once, and see it go red, before you commit it.

### How it is built

`lab up` starts one systemd user service per lab (`ultimate-lab-<id>`, its folder `/tmp/ultimate-lab-<id>`, whose `home/` is the Pi's
HOME). `lab-parts/keeper.mjs` is its main process: it serves the scripted model, opens the preview's address, ends the lab in time and runs the server from
`ROAM_SOURCE`, else `~/Projects/pi-ultimate` where it exists, else `~/Projects/pi`. A lab only reads that folder: it refuses one without `node_modules` and never installs or builds there,
and it keeps the folder the link pointed to at `lab up`, so a switch to a newer version doesn't move a lab that runs. However the service ends, systemd runs `cleanup.sh`, which removes the container, the
folder on the remote machine and the lab's folder. The container's supervisor and network run in a systemd scope of their own
(`ultimate-lab-<id>-machine-<pid>`), so a restart of the service that ran `lab machine` leaves them alone; the scope ends with the
container. Sign-ins are 0600 files in that folder and are never printed.

## The other scripts

- `check.sh`: which plugin may use which, stored data raised without a way up from an older store (`plugins/versions.mjs`), types and lint of all of `plugins/` (it installs their packages if they are missing or old), then the core tests of the plugins a change touches and of those
  that use them. Coordinators run it before they submit. `core-tests.mjs` picks the tests by what differs from `roam`: none for docs and for plugins without core tests, for a file of `plugins/shared` those of the plugins
  that reach it, all for `package.json`, the tests' own parts or anything it can't work out. A change that picks none is checked in seconds. `check.sh --all` runs all of them.
  `--fast` stops before the core tests, about 5 seconds: what a landing waits for. `--tests` runs only the whole core, about 2 minutes: the background check after landings.
- `run-tests.sh`: runs those tests for `check.sh`, and is what `npm test` in `plugins/` runs too (all of them, or `PLUGINS=<glob of folders>`). Only one test run goes on at a time on a machine, whoever starts it;
  another one waits and says so. With that wait it can take longer than the 10 minutes an agent's command has: agents run both scripts with `test` (`crew_test` for a coordinator), or with a `timeout` of 1800.
  It runs as many test files at once as the memory it may use allows, one per GB less one, and says how many.
  A run that still goes on after 12 minutes (`TEST_MINUTES`; waiting doesn't count) hangs: `time-limit.mjs` ends it with all it started and names the test files that were still running.
- **A single test file** needs no lock. In `plugins/`: `node --import @earendil-works/pi-roam/v1/testing/register --import ./test/facet-cache.ts --test --test-timeout=120000
  crew/test/<file>.test.ts`.

These work with a Pi that runs from a checkout, and take their client from there, so that both are of one version. `scripts/lab run <script> …` takes your lab's. For another one name `ROAM_PI` (its name), `ROAM_ORIGIN` (its address) and `ROAM_SOURCE` (the checkout; without it as for a lab, above). Where no Pi is named they stop and say so:

- `roam-e2e`: sends an agent a prompt and prints what it called and answered (below).
- `ultimate-project --name <name> --folder <repository> [--target main] [--check <command>]… [--minutes 30] [--setup <command>]… [--background <command>]… [--push <remote>] [--model <provider>/<model>]`: makes a project
  with its repository and @ultimate, as the owner; `--background` sets background checks that run after each landing. `--status <project name>` prints its session, memory, branches and queue as JSON.
- `owner.mjs`, `session.mjs`, `project.mjs`, `contracts.mjs`, `named-pi.mjs`, `scratch.mjs`: parts these scripts and the lab share.

## install, release: how people get Ultimate

`install/ultimate` is the one command, `install/ultimate.mjs` what it does once it is on the machine, [install/README.md](install/README.md) how to use it.
`install/patches.mjs` makes the patched copy of Pi Roam and goes back. Their tests, and `update.mjs`'s, run with every `check.sh`.

`patches` makes the set of finished files for the Pi Roam that pi.dev brings today, from the folder of its version in `upstream/`, into `dist/patches/<build>` (about 2 minutes). Run it before a release: `release` takes along the sets there and
those of the release before, as far as they are of the patches a folder in `upstream/` has now, and says if today's Pi Roam has none. So a set for an older version stays in the release as long as that version's folder stays as it is.

`release` makes the commit they come from: the plugins without their tests, with their npm packages beside them, and the licence. It refuses where a name, a home folder or a session's id is left (`traces.sh`). The commit goes on the branch
`roam-release`, which shares nothing with `roam`; only `--push` changes that branch, and a release is the owner's decision. What landed reaches an installed Pi only with the next release and the next run of the command there.
Each release has a number, counted on from the release before, in its title and its `release.json` ([install/README.md](install/README.md)); there are no git tags for it.
`--version YYYY.M.N` names the number instead (`scripts/release --version 2027.1.0`): it has to be higher than the release before's, else nothing is made; `release.json` keeps the true date of the build beside it.

**For your Pi:** `for-your-pi.json` lists what a Pi that updates should consider adopting: a new setting, check, automation or practice. Whoever lands such a change adds its item. After the update, Ultimate above all projects checks each on that Pi and asks its owner about the others in one card (`plugins/setup/README.md`). Each item:

```json
{
	"id": "checks-before-landing",
	"what": "A project's branches land only after its checks pass.",
	"check": "Each project's Repository settings (`repository_settings`) have at least one command under checks.",
	"adopt": "Have that project's @ultimate work out which commands fit and set them."
}
```

`id` stays for good: `release` takes the items no release before offered (`offered` in `release.json`), so one stays in the file harmlessly and is deleted once it is old. `what` is for people: it is the line of the GitHub notes. `check` and `adopt` are for the agent, with the tools it checks and adopts by, and are read on any Pi: no paths or names of one machine.
`release` refuses an item without all four, or an id twice, and writes the section "For your Pi" of the GitHub release's notes to `dist/release-notes.md` (empty where there is no item).

`npm-package <release commit>`, which `release` runs, makes npm's package `ultimate` of the same tree into `dist/npm/ultimate-<version>.tgz` and prints what `npm publish` would send; it never publishes.
The package is the command (`npx ultimate`) and the plugins as a source of Pi Roam from npm (`npm:ultimate`), without the patches and the rest of the command, which it fetches as the curl line does.
Its version is the release's `YYYY.M.N` as `2.YYYYMM.N`: semver's major 2, after the Ultimate app's `ultimate@1`, which stays installable as that. Its README, with the last releases' titles as What's new, is
`npm-package.md`; there is no CHANGELOG.md, as Pi Roam reads one per plugin, by the plugin's own version, which a release doesn't change.

To try them without GitHub and npm: `scripts/release --push file:///tmp/release.git` (a bare repository), then `ULTIMATE_FROM=file:///tmp/release.git scripts/install/ultimate`, or
`npx --package dist/npm/ultimate-<version>.tgz ultimate` with the same `ULTIMATE_FROM`, with a `HOME` of its own. Where Pi Roam is missing there, the command installs it: `PI_INSTALLER_DL_BASE` points pi.dev's installer
at a folder with a copy of its channel (`<base>/pi-roam/stable/manifest.json` and `files/`), `ULTIMATE_PI_INSTALLER` at a copy of the installer.

## roam-e2e

```sh
scripts/lab run roam-e2e --model scripted/scripted --prompt 'WORK please'      # in your lab
export ROAM_PI=<name> ROAM_ORIGIN=http://127.0.0.1:<port>                     # or in another Pi
scripts/roam-e2e --model <provider>/<model> --prompt 'run `echo hi` with bash and tell me the output'
scripts/roam-e2e --session <id> --prompt 'and now?'   # the same session again
```

It prints JSON on stdout: the `session` and its `url`, how the `run` ended, the `answer`, the `toolCalls` with their results, `errors` and the path of a `screenshot`. Exit code: 0 when the run
ended idle, 1 when it failed, stopped or timed out, 2 when the script itself failed. It opens a browser without a window.

| Option | What it does |
| --- | --- |
| `--model`, `--thinking` | the session's model by its provider's name, and its thinking level (`low`). A new session needs one, unless its project names one |
| `--session <id>` | goes on in that session; else a new one is made |
| `--project`, `--folder` | where a new one is made: the project `roam-e2e`, in a scratch folder |
| `--timeout <s>` | how long the whole run may take: 300 |
| `--wake <entry kind>` | also waits until an input of that kind woke the agent and it answered, such as `ultimate.crew.test-result` |
| `--screenshot <png>`, `--record <webm>` | where the picture goes; a recording of the page, which needs Playwright's ffmpeg |
| `--detail 2,3,4` | one picture per level of detail of the transcript; sets the owner's level back afterwards |

The owner's sign-in is cached in a file only you can read and used again while the server takes it. After that the script has `pi-roam` make a fresh owner link, which ends the one before. It is never printed.
