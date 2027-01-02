# Ultimate for Pi Roam

Ultimate, built as plugins on Pi Roam: a curated way of working on top of it. Each project has one long-lasting
conversation, @ultimate, which keeps the context and does the work through agents the sidebar shows. Use what Pi Roam has
and bend it to how Ultimate works; build only what is missing. The plugins are in `plugins/`. What was only tried (spikes, plans, comparisons, pictures) is not committed: what somebody still
needs of it goes into the plugin's README, in a few words.

**If `MAINTAINER.md` lies beside this file, read it whole before anything else you do here,** unless it is in your context already (a project's Repository setting `files` gives it to coordinators). It belongs to these rules: the Pis that run this
code, what is off limits on that machine, whom to ask for a yes, and how to repair the Pi you run in. Only the maintainer's own checkout has it. If it
isn't there, you need nothing from it, and what this file says of it doesn't concern you.

## Layout

- `plugins/`: one plugin repository holding all our plugins (Pi Roam's layout C): one `package.json`, whose
  `chord.plugins` lists the plugin folders, and one `tsconfig.json` and `biome.json`. `plugins/<name>/` is a plugin
  (`plugin.json`, `plugin.ts`, facets, `test/`, `README.md`). Plugin names start with `ultimate.` (`ultimate.shell`);
  `pi.` and `earendil.` are reserved by Pi Roam. Prefer one-word name parts: a dash reads as `_` in tool names.
  `shell` is the sidebar, the tabs and the page's colours and type, `transcript` how a chat looks, `subagents` their line,
  list and the head of their tab.
- `scripts/lab`: a throwaway Pi of your worktree's plugins to test on, with people and a scripted model. Use it before
  any Pi somebody works on (`scripts/README.md`).
- **`package.json` at the top** names the plugins that need none of the others, so that this repository's address installs those alone. A plugin that
  comes to need another one of ours leaves that list. Its `exports` are the contracts a plugin in another repository can depend on; we roll them forward: a raised version serves only itself, and a plugin there built against an older one meets `contract_mismatch` and updates its copy. The whole of Ultimate is installed from `plugins/`.
- **Code from another project** (`plugins/claude-code/cli`) keeps its licence, its formatting and a README that says where it is from and what was changed.
- `plugins/shared/`: code several plugins import by relative path (each gets its own copy at build): running commands
  and git, their memory limit, telling a session something, who may hold what the server serves about a session (its own agents, its own worker, people with a right there), whose words a run answers and whose rights it borrows (`asked.ts`, read by the server for crew and automations alike), the page's error boundary (every part of ours on a page stands in one), rules the harness holds agents to instead of a prompt (`rule.ts`: a plugin's `rules.ts` lists its own), what puts a part of ours in place of Pi Roam's, its notes and its card of sections. Its style sheets go through `sheet.ts`, which gives them to the page once, not once for each plugin. No
  plugin itself.
- **Packages** come from npm. `package.json` and the lock files name Pi Roam's published release; a Pi may run an older 1.x, so use nothing newer than
  `peerDependencies` says.
- `scripts/patches`: makes the finished files of `upstream/`'s patches for pi.dev's newest Pi Roam, which a release hands out. There is a folder for each version of Pi Roam. A new patch needs its file in the newest one and in `main/`, and its row in the first table of `upstream/README.md`. An older version's folder stays as it is: each change there takes its set out of the next release.
- `scripts/install/`, `scripts/release`, `scripts/npm-package`: the one command that installs Pi Roam where it is missing and turns it into Ultimate, what makes the branch `roam-release` it installs from,
  and npm's package `ultimate` of each release (`scripts/README.md`). `ultimate.setup` does the rest in the Pi. A release, and a publish on npm, are the maintainer's decision.
- `scripts/check.sh`: who uses whom among the plugins (`plugins/boundaries.mjs` holds the order: another plugin only through its
  `contract*.ts`, `shared` knows none), stored data raised above version 1 without a way up from an older store (`plugins/versions.mjs`:
  Chord would refuse that store while the plugin still lists as loaded), prompt words a rule made needless (`plugins/rules.mjs`), types and lint of all of `plugins/`, then the core tests of the plugins a change touches. Run it once before you submit.
  A change that picks no test takes seconds; one that does may wait for another run: give `bash` a `timeout` of 1800. The lander runs only `--fast`, all but the tests (seconds);
  the whole core runs as a background check after landing (`--tests`), and wakes @ultimate if it fails.

## References (read-only, never edit)

- Pi Roam: `apps/roam` in a checkout of [its source](https://github.com/earendil-works/pi) (README, then `docs/pi-roam.md`, `plugins.md`, `writing-plugins.md`,
  `recipes.md`, `harness.md`, `developing.md`). Built-in plugins in `plugins/`, a whole example in `examples/hello`.

## Repairing the Pi from inside

For a Pi whose plugins run from this repository (`plugins/loader/README.md`). What lands is loaded within seconds, also while other branches land or test: a repair runs as soon as it landed. What fails is a card in
@ultimate's session, a line in its `<now>` and in that of the Ultimate above all projects, and "N plugins failed" in the page's title bar.
On the maintainer's Pi go by the steps in `MAINTAINER.md`, under this same heading. On any other:

- **A branch can still land:** repair it as any change, in a branch.
- **None can:** undo the landing that broke it, in the checkout the Pi runs from, with `git revert -m 1 <commit>`; never a reset or a force push. Then fix it in a branch.
- **Every tool call is refused ("Tool call blocked"):** no agent can help, not even read a file. Tell the person here that an owner has to turn
  `ultimate.crew` off on the Plugins page (it holds our guard); then an agent repairs it, and it is turned on again.
- **Stored data moved and the old code refuses it** ("newer than the code's"): repair forward, never back.

## Done means

A plugin is done only when verified end to end in a running Pi: installed, and a Pi Roam agent session calls it and
gets the right result. The commit message records how it was verified (the call, the answer), without ids or names; READMEs don't.
`scripts/lab run roam-e2e --model scripted/scripted --prompt '...'` does that run headless in your lab and prints the session, the
tool calls with their results and the answer as JSON. Where the change depends on how a real model behaves, try it once with one:
`scripts/lab up --real` lends the lab OpenAI's models through the Codex CLI's sign-in and Radius's through a Radius API key, which also answer the agent functions (Haiku) and those that classify (Jev) (`scripts/README.md`, "A real model"). It is off by default; no other sign-in goes into a lab.
Scripted models are for steps that need no judgement. Where a feature depends on how a real model or a real agent function (a summary, a project's own) behaves, it is tried with the real one: a result that only passes against a stand-in isn't done.

A change to the UI, or one that several people see, is shown with `scripts/lab look`: look at its pictures yourself.

### In a Pi Roam session: try it, a picture and a preview, then a person's yes

Only for you if your tools are Pi Roam's (`pi__…`, `ultimate__branches…`); any other agent asks as its own
instructions say. "The owner" below is the person who decides for this repository. A change to anything a person sees on the page is submitted only after a person said yes to it, with pictures and a preview to try it in:

1. Commit it. Run `scripts/lab up`, then `scripts/lab look <place> --theme dark --out dist/look`, with the place and steps that show
   the change (`scripts/lab help look`), on desktop and phone unless only one changes, and with `--theme light` too when it changes colours; on a phone the sidebar opens with
   `--step 'click [data-coding-rail-open]'`. Show visible changes in the place `busy`,
   a long chat as in real use, and show hover, a very long text and the surroundings too. `read` the pictures yourself. Never preview on the Pi you run in: it runs only what landed.
2. Use the change in that lab the way the owner would, not only for pictures: click through it with `scripts/lab look --step …`, send
   messages, reload, try what could go wrong. After a change to the chat also open a run at work (`STEPS` in `scripts/README.md`) and watch it. Fix what you find, commit, `scripts/lab apply`, and take the pictures again.
3. `scripts/lab preview <place> --title '<what changed>'` prints a link for the owner's computer or phone, good for 24 hours. It opens the
   very lab `scripts/lab look` takes its pictures of, so you can look at the preview yourself at any time. The lab must run the commit you would submit, and stays up until the owner has answered.
4. `read` each picture the owner should see, then ask with the tool `ask`, called directly. The card holds all of it, so write no message before it:
   `ask({ text: "<one line on what changed, one or two on what you tried by hand, the preview's link and the time it ends>",
   questions: [{ text: "Land it as in the pictures?", kind: "confirm" }], images: ["dist/look/owner-desktop-dark.png", …], to: ["<the owner's account>"] })`.
   `images` are the paths as you gave them to `read`, the most telling one first. `to` is the owner's account (its id: `MAINTAINER.md`; without one leave `to` out), so the answer is the
   owner's: take it and go on. The question ends your run. Don't submit: the answer wakes you.
5. Yes: `scripts/lab down`, then submit. No or words: change it, `scripts/lab apply`, try it, take new pictures, run `scripts/lab preview` again (same
   link, 24 hours more) and ask again. Dismissed: `scripts/lab down`, don't submit. If the preview ended before the owner answered, start a new one
   and send its link when asked.

Nobody has to run `scripts/lab check` before a submit; it stays as a tool.

**Whoever submits says what the change makes, sets or removes by itself on the Pi that loads it:** in the question to the owner if there is
one anyway, else in a note to @ultimate (`tell`). It is never a question or a wait of its own.

### How it looks: the maintainer's rules

- The same thin border on all sides, no coloured left edge; colour only in the sign and the words.
- Long content starts folded to its head; what failed shows the start of its reason there. Question cards and a landing under way stay open.
- Hover makes an element's own colour a little stronger, edge to edge, never grey over it.
- One measure of 24 px cells, five text sizes, one corner, squares and no circles: `plugins/shell/README.md`, "One look". Take its values, add none.
- What does something is a key that goes down when pressed (`data-ultimate-key`). No glow, no gradient.
- No empty room: a row that shows nothing takes none.
- `:has()` stands on what the rule styles. A rule that goes on past it ends on a class, an attribute or an id (`.row:has(…) .name`), or on a sibling (`+`, `~`); ending on
  `*`, `:first-child`, `:not(…)`, a common tag or `[class*=…]`, it has the whole page styled anew with each word that comes in, and `lab look busy` fails. What lies below takes it as a value:
  `.row:has(…) { --open: 1 }` and `@container style(--open: 1) { .row > * { … } }`, as specific as the rule was.
- The same thing looks the same wherever it stands: find every place that shows it (sidebar, tabs, cards, finished rows, phone), change them all, or name in the question those you left.

### Tests: a small core

Tests stay only for landing (`branches`: landing, its lock, history, the owner's yes, cleanup; `loader`), stored data (each plugin's
`migration`, `adopt`, `request-forms`, loader's `files`), and who can see or do what at its worst (`crew`'s `global` and `strangers`,
`setup`'s `wanted`, `automations`' `answers`). Try everything else by hand; a test you write while building is deleted before you
submit, unless it protects one of these three.
A change to who may see, pass, steer or end what (crew's pass and reach, `shared/asked.ts`, `shared/closed.ts`, the owner's yes,
process cleanup, the prompts' privacy and escalation rules) has a `reviewer` helper check its diff before submit, briefed with every
input it must hold for: a typed message, a card's answer (typed, choice, multi, Pi Roam's question tool), passed-on words, agents'
reports, Private and every reader's chats, mixed origins; for process cleanup also terminals, nested shells, `setsid` and `nohup`.
What it finds is the branch's work.
A flaky test is fixed at its cause or deleted, never skipped or given a longer timeout. A check that fails where your change doesn't
explain it is a fault of the harness: tell @ultimate, and never trim your change to get past it.

## Code

- Code guards only against harm and quiet failure: lost data, security holes, silently wrong results, impossible states. A rare case
  that can only end in a loud error needs no code of its own; every error names its fix.
- No compatibility shims or speculative fallbacks: move forward and change the callers. Code that is there only for something outside
  it (a fault of Pi Roam's, a provider's quirk) says why in its commit message, as does each new dependency.
- No swallowed errors, and no error turned into an empty value that looks like an answer: the rules in `plugins/lint/`. Where it is the
  honest answer, `// biome-ignore lint/plugin/<rule>: <why>`.
- Every lint message says why and what to do instead. A rule leaves once its mistake can no longer happen.

## Rules

- **A change to a plugin leaves `version` in its `plugin.json` alone:** branches side by side would take the same number. Its commit message says
  what changed; `git log --first-parent -- plugins/<name>` is the record. There are no changelogs. A new plugin gets `0.1.0`. Stored data's versions in
  the code go up as before.
- **A raised version of stored data or of a thing's contract says why on its line** (`version: 9, // lines per landing`): two branches that raise the same one then conflict in git.
- No synthetic keyboard or pointer input on anybody's live desktop; headless browsers only.
- Secrets never go into chat or into the repository; a plugin takes them as references (`"$NAME"`, `"!command"`).
