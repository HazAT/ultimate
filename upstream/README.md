# What Ultimate needs from Pi Roam

Every plugin loads on an unchanged Pi Roam, 1.10.0 as pi.dev's installer brings it and 1.11.0 from npm. A few things can only be done in Pi Roam itself. The patches here do them, and they are what we would ask
Pi Roam's makers for. Ultimate's installer brings them to a Pi Roam from pi.dev, as finished files in a copy of it (`scripts/install/README.md`). By hand they go into a checkout of Pi Roam's source (below).
Two of them are here a second time for Pi Roam's `main`, with a third that is only there so far ("For Pi Roam's `main`" below).
They quote and change Pi Roam's code, which is MIT, Copyright (c) 2026 Earendil Inc.: [its licence](LICENSE).

## The patches

| Patch | With it | Without it |
| --- | --- | --- |
| [run-line.patch](run-line.patch) | A run in a chat is one line that unfolds in place, with live counts and thoughts (`ultimate.transcript`) | Pi Roam's own line, which opens the steps in a pane at the side |
| [message-foot.patch](message-foot.patch) | Under your own message stands the context it was sent into (`ultimate.context`) | Only answers have figures |
| [turn-head.patch](turn-head.patch), after run-line | Above each turn of an agent stands who is speaking (`ultimate.transcript`) | An agent's answer opens with nothing |
| [prompt-stays.patch](prompt-stays.patch) | A session's system prompt stays on the server | It is sent, unshown, to the browser of everyone who may read the session, the memory's index among it |
| [drafts-stay.patch](drafts-stay.patch) | What you type outlasts other tabs, a send without a connection and an unfinished dictation | It can be lost in these cases |
| [lost-message.patch](lost-message.patch) | A load that brings a new kind of thing reaches the sessions and pages already open | The next change of that kind cuts them off, with a tool call under way |
| [wait-for-model.patch](wait-for-model.patch) | A run waits up to 5 seconds for a model that is gone for a moment, as while plugins reload | The run ends with `no_model` |
| [needs-install.patch](needs-install.patch) | "Needs install" on the Plugins page goes once the packages are there | It stays until a restart, and means nothing |
| [renamed-person.patch](renamed-person.patch) | A renamed person has the new name from the next message on | Agents and people see the old one until that person signs in again |

All of them are loaded on the maintainer's Pi.

## Which version each one fits

Checked on 2026-12-24 against the source of what pi.dev's installer brought that day (build 202612211633, commit `dadd95045c`, which calls itself 1.10.0) and against
the release 1.11.0 (the tag `v1.11.0`). The installer's build moves on: a patch that fits here may no longer fit tomorrow.
**Since 2026-12-25 it brings 1.12.0** (build 202612251826). drafts-stay, needs-install, prompt-stays and wait-for-model no longer fit there, so there is no set for it yet.

| Patch | pi.dev's build 202612211633, and 1.11.0 |
| --- | --- |
| run-line, prompt-stays, lost-message, renamed-person, wait-for-model, drafts-stay, needs-install | fits |
| turn-head, after run-line | its code fits, its changes to the docs want message-foot before it |
| message-foot | its code fits, its changes to the docs don't |

- **All nine fit together** on that build's commit and on 1.11.0, applied in the order of the first table, message-foot and turn-head by their code alone.
- **The tag `v1.10.0`** is an older source than that build, though both call themselves 1.10.0. Pi Roam's folder had another name there, and only `lost-message.patch` fits.

## For Pi Roam's `main`

Seven of the nine are in `main` since 2026-12-25, or not needed there any more: run-line, message-foot, turn-head (as `RunHead`), prompt-stays, renamed-person, lost-message, needs-install. The other two are in [`main/`](main/),
made for `main` with their docs and tests, and one more:

- [1-wait-for-model.patch](main/1-wait-for-model.patch)
- [2-drafts-stay.patch](main/2-drafts-stay.patch)
- [3-astra-window.patch](main/3-astra-window.patch): GPT-6 Astra, 6.2 Astra and 6.3 Astra have 872,000 tokens of context under a ChatGPT login ("OpenAI Codex"), which is what OpenAI allows, instead of Codex's default of 272,000.
  Nothing has to be set. **Chats are summarized much later, and a long one uses up the plan's limits faster.** It changes the list Pi Roam shows, not pi-ai's data file, because pi.dev's published list is laid over that file
  and names 272,000 too; a plugin can't change that list. It fits 1.12.0 as well, and comes into the first table with the next set for pi.dev's build.

They are for a Pi that runs from a checkout of `main`, and only for that: `scripts/patches` and a release don't look into that folder. In such a checkout, installed and built: `git am -3 <this folder>/main/*.patch`,
then a restart. Checked against `746c6e14f4`, `62dbe67f45`, `d6296ed4e3` and `0c50accd93`; `main` moves on every day.

## The sets for pi.dev's builds

`scripts/patches` applies all of them to the source of pi.dev's newest build, in the order of the first table, and keeps the files that come out different: a set, for exactly that build. `scripts/release` hands it out.
A new patch needs its file here and its row in that table, nothing else; the next run takes it in. It stops where a patch doesn't fit, or where its own build without patches isn't what pi.dev ships.

## Applying them by hand

In a checkout of Pi Roam, while no agent works:

```sh
git am <this folder>/run-line.patch      # and the others you want; the exceptions are below
```

- **Then load them:** an owner presses Restart on the Plugins page, or runs `pi-roam restart` in a terminal outside the Pi. `lost-message.patch` and `wait-for-model.patch` need that restart. For the
  others `pi-roam apply` is enough. Nothing has to be built or installed.
- **message-foot, turn-head:** take the code alone: `git apply --exclude='apps/roam/docs/*' <this folder>/message-foot.patch`, then commit it. turn-head doesn't fit without run-line.
- **On `main`** take the three in `main/` instead (above).
- **To go back:** `git revert` the commit, then the same again.
- **A restart** ends commands and background tests under way; the agents are told and go on. An answer being written is begun again.

A plugin that uses a patch has to load without it too. A new patch is one small commit with its file and a row here, and says in its message why no plugin can do it.

## What each one leaves open

wait-for-model and drafts-stay for `main` leave the same open as their older versions.

- **run-line:** a plugin replaces the part `RunLine`. If it fails, Pi Roam's own line shows.
- **turn-head:** a plugin contributes the part `TurnHead`; without one there is no such row. A turn whose beginning isn't loaded yet has none, until the entries above it come.
- **prompt-stays:** still sent are the tools' definitions, the model and the provider's session id. A page keeps what it got before until it is reloaded. Who may configure a session still sees its prompt.
- **drafts-stay:** a message that got no answer comes back into the box, marked "This message may not have been sent"; nothing is sent again by itself. Files still uploading aren't
  covered. Without https, browsers have no locks: tabs share their text, but unanswered messages are lost as before.
- **wait-for-model:** a run can still end with "released" or "offers no model" if the providers plugin reloads just then. So load changes of Pi Roam's own plugins while no agent works.
- **needs-install:** a change of `overrides` alone isn't noticed before npm wrote the lock file anew.
- **astra-window:** OpenAI allows 872,000 for the other models of that login too; they keep what the list names, 272,000 or 500,000. Above 272,000 tokens the cost shown doubles, as in OpenAI's API prices; its page on the plans
  rules such a surcharge out for GPT-6.1 Sol only. The number stands in the patch: if OpenAI lowers it, a chat that is too long is refused once and then summarized.
- **renamed-person:** the person's connections break for about a second after the rename, and a call under way in that moment can fail. What was sent before keeps its name.

## Worked around, and what would remove the workaround

Paths are Pi Roam's (`apps/roam/`, or `packages/chord/` where named).

| What would help | What we do instead | What that costs |
| --- | --- | --- |
| The server learns which person caused a session's run. An agent's call arrives as its session only | `ultimate.branches` asks an owner before a branch lands, once anyone without the owner flag had a role anywhere in the Pi | An owner's own changes wait for a yes too as soon as one viewer is invited |
| A request answered by owners only, and raised by server code with a card in a session (`src/things/request-store.ts`, `raise` and `answeredBy`) | `ultimate.branches` raises one request per owner by name (a landing, a branch that stopped), as the session's worker with an invocation id it makes up, and checks the flag itself | The other owners' requests show as withdrawn; it leans on the shape of Durable's task ids |
| An idempotency key for `makeWorkspace`, as `makeThing` has (`src/things/things-object.ts`) | The intent is stored first; after a crash the session is found again by a one-time name or by its folder | Recovery code in two plugins |
| A plugin repository can be tested where it lies (`packages/chord/src/node/plugins/build.ts`, `#place`) | Tests load a copy with only the packages our plugins need (`plugins/test/repository.ts`) | A copy per test |
| A place for a part in an empty transcript (`plugins/transcript/transcript-view.tsx`) | `ultimate.setup` draws its greeting over the list, found by `data-transcript`, `data-row-key` and `data-transcript-edge` | The greeting goes missing if one of these names changes |
| A token around the page's mark (`PiMark`, `src/api/v1/web/pi-mark.ts`) | `ultimate.shell` matches the picture's own cells with CSS and paints ours over it | Another drawing of theirs shows theirs again, until the rule follows |
| A place for a mark in a row of the Plugins page (`plugins/chrome/plugins-page.tsx`), or the plugin's name on the row: `data-chrome-plugin` holds its folder | `ultimate.shell` finds our rows by their link (`/-/plugin/ultimate.…`) and the title by the end of its class name, and paints a U after it with CSS | The U goes missing if the address or the class name changes; a refused or shadowed plugin of ours has none, as its link holds the folder |
| The page's title and icon as a setting or a contribution (`src/server.ts` `pageHtml`, `src/installable.ts`), the manifest's name and icons too | `ultimate.shell` sets the tab's title and icon link from the page | Pi Roam's show while loading, on the signed-out page, and for the installed app |
| Overriding single messages of a contributed language (`packages/chord/src/surfaces/translations.ts`): an override replaces the whole catalog | `ultimate.transcript` changes English words, and hands out the German catalog again with the message box's words changed | Pi Roam's other German words stay, and other languages do |
| `RailPins`, and Places without its Archive, in the rail's model | `ultimate.shell` reads the context by its name and hides the Archive with CSS | Both can break unseen in an update |
| A tick that says "owner" | The server checks the owner flag when an @ultimate is made | Pi Roam's own page offers Admins a make that is then refused |
| Registering a *top-level* conversation on the session's agent object: `addAgent` with a flag, every tool for it in `allowlistOf` (`plugins/harness/settings.ts`), left out of the subagent lists. About 40 lines, until Pi Roam's own forks  | `ultimate.threads` keeps its own list, working mark and names of forks, and hides the composer's "No model is chosen" with a CSS rule | A thread keeps its model, is not in the session's working mark, unread or search, and loses its model after a restart when the main chat has another |
| A subagent reports to the conversation that started it (`plugins/subagents/tasks.ts`, `sender`) | `ultimate.threads` refuses calls in a thread that don't wait for the answer, messages to other sessions (their reply goes to main, `plugins/agent-to-agent/broker.ts`) and automations | No subagents in the background in a thread |
| `AnswerFoot` gets its session, conversation and entry (`plugins/transcript/rows/answer-row.tsx`), as `MessageFoot` does | `plugins/shared/answer-foot.tsx` reads them from the page's `data-*` attributes and the row's scroll anchor, and `ultimate.threads` the answer's time from its key | Breaks silently if one of these names changes: the figures and the threads' button go, Copy, Quote and reading aloud stay |
| `SenderLine` gets its message's words, or a message between agents has a part of its own (`plugins/transcript/rows/user-row.tsx`) | `plugins/transcript/message-head.tsx` reads the words from the page, right after the line, and hides them with CSS | Messages show whole again if their place changes; a quote in one loses its line breaks |
| A part for the notice of a failed answer or run (`plugins/transcript/rows/live-rows.tsx`, `FailureNotice`), and one notice where a run ends with its last answer's failure | `plugins/transcript/failures.tsx` finds the notices by `data-row-key` and `data-notice`, puts its words in place of their detail and hides those that say the same | If one of these names changes, Pi Roam's own show again: each try and the run, as the provider sent it |
| A place for controls in the row under an answer (`plugins/transcript/rows/answer-foot.tsx`), as the composer has `controls` | One of ours replaces the row for all of ours (`plugins/shared/answer-foot.tsx`) | A third party that replaces the row, and comes first by name, hides all of ours there |
| A session or its plugin names the branch its changes are compared with (`plugins/git/backend.ts`, `baseOf`), and all changes of a stack are read from that base, not from the commit before the oldest one (`endsOf`) | `ultimate.branches` adds a backend for its worktrees that asks Pi Roam's git and changes two of the arguments it runs git with (`target-changes.ts`) | Where those commands change, the pane compares with the default branch again, and the log says so |
| A place for a part on top of the Changes pane, and a way to have it show a file (`plugins/vcs/changes-pane.tsx`) | `ultimate.branches` stands around the pane's `ConversationPicker` and presses the file in the pane's own list, found by `data-vcs-…` | If one of these names changes, the kinds of changes go, or a file's press does nothing |
| The speech icons (`mic`, `volume_up`) in `/v1/web`'s set (`src/api/v1/web.ts`) | `plugins/shared/icons.tsx` draws them | A copy of two paths |
| Prompt sections of the main conversation also go to its forks (`plugins/agent-to-agent/receiver.ts`) | `ultimate.threads` wraps the section `a2a` | Another such section would cost every thread the prompt cache |
| Durable's measure of a context (`estimateContext`) and pi-ai's estimates (`utils/estimate.ts`) handed out in `/v1/worker` | `plugins/shared/context-size.ts` and `plugins/context/prompt.ts` write the few lines anew | They can drift from what Pi Roam's compaction goes by |
| A model provider says whether its login is a subscription: pi-ai's `isSubscription` in `ModelProviderInfo` (`plugins/providers/contract.ts`) | `ultimate.context` lists those providers by type | A new one counts as paid until it is added; Claude Code's API billing counts as a subscription |

## Seen, not explained

When a session moves to an SSH machine, its worker logs once `pi.environments.machine@environments: Error: chord: this context carries no worker host (not a harness context)`. It comes
from the prompt plugin's load of the new folder's `AGENTS.md` (`plugins/prompt/loads.ts`, `#open`). The file reaches the prompt anyway.
