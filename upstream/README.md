# What Ultimate needs from Pi Roam

Every plugin loads on an unchanged Pi Roam from 1.11.0 on, as `peerDependencies` says. A few things can only be done in Pi Roam itself. The patches here do them, and they are what we would ask
Pi Roam's makers for. Ultimate's installer brings them to a Pi Roam from pi.dev, as finished files in a copy of it (`scripts/install/README.md`). By hand they go into a checkout of Pi Roam's source (below).
There is a folder for each version they were made for: [`1.10/`](1.10/), [`1.12/`](1.12/), and [`main/`](main/) for what isn't released yet.
They quote and change Pi Roam's code, which is MIT, Copyright (c) 2026 Earendil Inc.: [its licence](LICENSE).

## The patches

| Patch | For 1.10 and 1.11 | For 1.12 | For `main` | With it | Without it |
| --- | --- | --- | --- | --- | --- |
| run-line | [yes](1.10/run-line.patch) | [yes](1.12/1-run-line.patch) | solved there | A run in a chat is one line that unfolds in place, with live counts and thoughts (`ultimate.transcript`) | Pi Roam's own line, which opens the steps in a pane at the side |
| message-foot | [yes](1.10/message-foot.patch) | [yes](1.12/2-message-foot.patch) | solved there | Under your own message stands the context it was sent into (`ultimate.context`) | Only answers have figures |
| turn-head | [yes](1.10/turn-head.patch) | [yes](1.12/3-turn-head.patch) | solved there | Above each turn of an agent stands who is speaking (`ultimate.transcript`) | An agent's answer opens with nothing |
| prompt-stays | [yes](1.10/prompt-stays.patch) | [yes](1.12/4-prompt-stays.patch) | solved there | A session's system prompt stays on the server | It is sent, unshown, to the browser of everyone who may read the session, the memory's index among it |
| renamed-person | [yes](1.10/renamed-person.patch) | [yes](1.12/5-renamed-person.patch) | solved there | A renamed person has the new name from the next message on | Agents and people see the old one until that person signs in again |
| wait-for-model | [yes](1.10/wait-for-model.patch) | [yes](1.12/6-wait-for-model.patch) | [yes](main/1-wait-for-model.patch) | A run waits up to 5 seconds for a model that is gone for a moment, as while plugins reload | The run ends with `no_model` |
| drafts-stay | [yes](1.10/drafts-stay.patch) | [yes](1.12/7-drafts-stay.patch) | [yes](main/2-drafts-stay.patch) | What you type outlasts other tabs, a send without a connection and an unfinished dictation | It can be lost in these cases |
| astra-window | no | [yes](1.12/8-astra-window.patch) | [yes](main/3-astra-window.patch) | GPT-6 Astra, 6.2 Astra and 6.3 Astra have 872,000 tokens of context under a ChatGPT login ("OpenAI Codex"), which is what OpenAI allows. **Chats are summarized much later, and a long one uses up the plan's limits faster** | They have Codex's default, 272,000 |
| large-attachments | no | [yes](1.12/9-large-attachments.patch) | [yes](main/4-large-attachments.patch) | The message box takes files of up to 500 MB, such as a phone's video of some minutes, and an upload may take an hour | It takes 25 MB, and any upload is cut off after 5 minutes |
| failed-line | no | [yes](1.12/10-failed-line.patch) | [yes](main/5-failed-line.patch) | A failed call that stands as a line of its own, as a refused question, says why, and a press shows its step with the whole error | It says only "Failed", and a press shows "This run isn't in this conversation." |
| settings-sections | no | [yes](1.12/11-settings-sections.patch) | [yes](main/6-settings-sections.patch) | A place's settings list Ultimate's own things in sections by task above Things, Models, Memory, Work and Agent tools, each head with Ultimate's mark and a short note (`ultimate.shell`) | They stand among Pi Roam's in Things |
| queued-steers | no | [yes](1.12/12-queued-steers.patch) | [yes](main/7-queued-steers.patch) | Steers a person sends in a row, with nothing queued between them, join into one queued message: one card, one message for the agent. Up in an empty message box takes their newest queued message back into it | Each steer is a card and a message of its own; only Edit takes one back |
| settings-lines | no | [yes](1.12/13-settings-lines.patch) | [yes](main/8-settings-lines.patch) | Each row of a place's settings, Pi Roam's and Ultimate's, has a line under its name saying what it is for, and "Find a setting" under the head keeps the rows whose name or line it matches, a group with none left gone | Rows show their names alone, and there is no search |
| text-keeps-every-value | no | [yes](1.12/14-text-keeps-every-value.patch) | [yes](main/9-text-keeps-every-value.patch) | `text(a, b, …)` in a script keeps every value, joined with spaces into one item as `console.log` joins them | It keeps the first value and drops the rest without a word |
| object-failures | no | [yes](1.12/15-object-failures.patch) | [yes](main/10-object-failures.patch) | A plugin whose object on the server broke after it loaded (a store whose stored data its code can't read, a factory that throws) shows as failed: on the Plugins page with the object and why, in "N plugins failed", `pi-roam plugin list` and the agents' plugin tools, until a retry of it starts or an apply changes the plugin | It shows as loaded, the failure is only a line in the server's log, and each call that reaches the object waits 60 seconds before it fails |
| question-enter | no | [yes](1.12/16-question-enter.patch) | [yes](main/11-question-enter.patch) | Enter in the text field of Pi Roam's own question card answers it, as a chat's message box sends; Shift+Enter breaks the line. It shows where a place's switch "Questions" is off | Enter breaks the line; only Submit answers |
| input-asides | no | [yes](1.12/17-input-asides.patch) | [yes](main/12-input-asides.patch) | Agents learn when a person writes and from which device (its kind, its host name, the browser), in a short line beside the message, whose facts show as a tag under it: after an hour of quiet, on a new day, on the first message and after a summary, and when the device changes (`ultimate.stamp`) | Agents don't know the time, nor from which device a person writes |
| restyle-rules | no | [yes](1.12/18-restyle-rules.patch) | solved there | Words streaming into a chat style only what changes, whatever rule of a plugin checks a `:has()` elsewhere on the page | With such a rule, one of Pi Roam's own (the inbox's, the chat list's) has each word style the whole page anew: thousands of elements |
| quiet-fallbacks | no | [yes](1.12/19-quiet-fallbacks.patch) | [yes](main/14-quiet-fallbacks.patch) | A page in a language a plugin isn't translated into (French, with our plugins in English and German) logs nothing for it; a translation that lacks a key is still reported | Each load logs a `chord page:` error for every key of every such plugin, about seventy |
| mcp-tool-switches | no | no | [yes](main/15-mcp-tool-switches.patch) | Single tools of an MCP server can be switched off at a place: in the server's Settings, or as `<server>:<tool>` entries of the place's "MCP server tools". The agents there don't get the tool, and a call is refused | A place can only hide or disable the whole server |
| fresh-start | no | [yes](1.12/20-fresh-start.patch) | [yes](main/16-fresh-start.patch) | Where @ultimate's context fills in the middle of a run, it starts afresh from a summary of all of it, keeping no message of before (`ultimate.agent`) | The summary keeps the newest messages beside it, with their old tool calls and errors |
| lost-message | [yes](1.10/lost-message.patch) | solved there | solved there | A load that brings a new kind of thing reaches the sessions and pages already open | The next change of that kind cuts them off, with a tool call under way |
| needs-install | [yes](1.10/needs-install.patch) | solved there | solved there | "Needs install" on the Plugins page goes once the packages are there | It stays until a restart, and means nothing |

## Which version each folder fits

- **`1.10/`** fits pi.dev's build 202612211633 (commit `dadd95045c`, which calls itself 1.10.0) and the release 1.11.0, all nine together by their code; the changes to the docs in message-foot and turn-head don't fit there.
  It stays as it is: pi.dev brings a newer Pi Roam, and the finished set for that build goes along with each release. The tag `v1.10.0` is an older source, which only lost-message fits.
- **`1.12/`** fits the release 1.12.0 (the tag `v1.12.0`, commit `145f6b3a1f`), which pi.dev's installer brings since 2026-12-25 as build 202612251826. All twenty fit whole, with docs and tests, in the order of their numbers.
  In 1.12.0 a kind of thing added while a page is open reaches it, and an Apply on the Plugins page takes "Needs install" away once the packages are there. So lost-message and needs-install are not needed.
  What lost-message mends is still in Chord there: its diff throws on a field left `undefined`. Only the list of kinds, where it hurt, holds none any more.
- **`main/`** is for a Pi that runs from a checkout of Pi Roam's `main`, checked against `746c6e14f4`, `62dbe67f45`, `d6296ed4e3`, `0c50accd93`, `0bf1039d21`, `1f7a5ff524` and `fb582c9f46`; it moves on every day. The first five of the table are in it since 2026-12-25,
  turn-head under the name `RunHead`; restyle-rules since `4df9a1d28c`. `scripts/patches` and a release don't look into that folder. Once a version with them is released, its folder starts from this one.

astra-window changes the list Pi Roam shows, not pi-ai's data file, because pi.dev's published list is laid over that file and names 272,000 too; a plugin can't change that list.

## The sets for pi.dev's builds

`scripts/patches` applies the patches of one folder to the source of pi.dev's newest build, in the order of their names, and keeps the files that come out different: a set, for exactly that build. It takes the folder of the build's version,
and while there is none the newest older one. It stops where a patch doesn't fit, or where its own build without patches isn't what pi.dev ships.

`scripts/release` hands the set out, and with it those of the release before whose patches still stand in a folder here unchanged. So a new version gets a folder of its own, and the older one is left alone.
A new patch needs its file in the newest version's folder and in `main/`, and its row in the table above.

## Applying them by hand

In a checkout of Pi Roam's release 1.12.0, installed and built, while no agent works:

```sh
git am <this folder>/1.12/*.patch      # or only those you want; turn-head doesn't fit without run-line and message-foot
```

- **Then load them:** an owner presses Restart on the Plugins page, or runs `pi-roam restart` in a terminal outside the Pi. wait-for-model, astra-window, large-attachments, object-failures, fresh-start, settings-sections, settings-lines, text-keeps-every-value, quiet-fallbacks and lost-message need that restart. For the
  others `pi-roam apply` is enough. Nothing has to be built or installed.
- **On 1.11.0** take those in `1.10/`, message-foot and turn-head by their code alone: `git apply --exclude='apps/roam/docs/*' <this folder>/1.10/message-foot.patch`, then commit it.
- **On `main`** take those in `main/`: `git am -3 <this folder>/main/*.patch`.
- **To go back:** `git revert` the commit, then the same again.
- **A restart** ends commands and background tests under way; the agents are told and go on. An answer being written is begun again.

A plugin that uses a patch has to load without it too. A new patch is one small commit with its file and a row here, and says in its message why no plugin can do it.

## What each one leaves open

- **run-line:** a plugin replaces the part `RunLine`. If it fails, Pi Roam's own line shows.
- **input-asides:** the line is written when the message is sent and stays as it was; a message queued while the agent works carries its send's time. A person's Preferences
  switch and the plugin's own switch on the Plugins page turn it off; nothing else does.
- **turn-head:** a plugin contributes the part `TurnHead`; without one there is no such row. A turn whose beginning isn't loaded yet has none, until the entries above it come.
- **prompt-stays:** still sent are the tools' definitions, the model and the provider's session id. A page keeps what it got before until it is reloaded. Who may configure a session still sees its prompt.
- **drafts-stay:** a message that got no answer comes back into the box, marked "This message may not have been sent"; nothing is sent again by itself. Files still uploading aren't
  covered. Without https, browsers have no locks: tabs share their text, but unanswered messages are lost as before.
- **wait-for-model:** a run can still end with "released" or "offers no model" if the providers plugin reloads just then. So load changes of Pi Roam's own plugins while no agent works.
- **needs-install:** a change of `overrides` alone isn't noticed before npm wrote the lock file anew.
- **astra-window:** OpenAI allows 872,000 for the other models of that login too; they keep what the list names, 272,000 or 500,000. Above 272,000 tokens the cost shown doubles, as in OpenAI's API prices; its page on the plans
  rules such a surcharge out for GPT-6.1 Sol only. The number stands in the patch: if OpenAI lowers it, a chat that is too long is refused once and then summarized.
- **large-attachments:** a file still goes up in one piece. Cut off, as can happen when a phone puts the page to sleep, Retry sends it from the start; a page left or loaded anew drops it without a word and keeps the text.
  Pi Roam never deletes what was attached, and a server that dies meanwhile leaves the unfinished file (`.pi-roam-upload-…`) in the same folder. The fields of a question's card (`ultimate.ask`) take 500 MB without the patch too, but there an upload has only 5 minutes: then the card says "the machine answered 401", and Try again starts it anew.
- **queued-steers:** the queued steer is withdrawn and sent anew, so for a moment it is out of the queue: a step the run reaches just then goes on without it, and it comes with the next. A steer that carries the people's chat (chat mode) is never joined, so the agent still hears that chat. A phone without a keyboard has no Up: Edit under the card does the same.
- **settings-lines:** a kind without a line of its own shows its interface heading's (the tool switches theirs: their note), and one with neither shows none. The search looks only at the things; You, This Pi, Share and Manage stay as they are while it searches.
- **object-failures:** the server's objects only: one in a session's process that breaks is still only a line in the log. `pi-roam apply` says "applied" before the objects it reloaded have started, so a store that breaks then shows a moment later. An object that broke stays failed while nothing holds it, until an apply changes its plugin.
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
| A place for a part on the card of a started subagent (`plugins/subagents/card.tsx`), with its conversation, also while a script waits for it | `plugins/subagents/live-cards.tsx` puts an element into the card, found by `data-subagent-card`, and a card of ours in place of the waiting line, found by `data-transcript-step-row`; the helper is told by its name | If one of these names changes, the plain card and line show again |
| A place for a part on top of the Changes pane, and a way to have it show a file (`plugins/vcs/changes-pane.tsx`) | `ultimate.branches` stands around the pane's `ConversationPicker` and presses the file in the pane's own list, found by `data-vcs-…`. For files that start folded, which the pane has no setting for, it presses their chevrons before they are painted (`changes-folded.ts`) | If one of these names changes, the kinds of changes go, a file's press does nothing, or files start unfolded |
| The icons `volume_up`, `wrap_text` and `mail` in `/v1/web`'s set (`src/api/v1/web.ts`) | `plugins/shared/icons.tsx` draws them | A copy of three paths |
| Prompt sections of the main conversation also go to its forks (`plugins/agent-to-agent/receiver.ts`) | `ultimate.threads` wraps the section `a2a` | Another such section would cost every thread the prompt cache |
| Durable's measure of a context (`estimateContext`) and pi-ai's estimates (`utils/estimate.ts`) handed out in `/v1/worker` | `plugins/shared/context-size.ts` and `plugins/context/prompt.ts` write the few lines anew | They can drift from what Pi Roam's compaction goes by |
| Pi Roam's pane layout moves a pane with `moveBefore` where the browser has it (`plugins/layout/pane-splits.tsx`, `GroupView`), and its transcript list keeps the reader's row when its scroller is moved (`plugins/transcript/list/plain-list.tsx`) | `plugins/transcript/chat-stays.tsx` reads where each transcript stands at each scroll and puts it back when its pane lands in another group | It finds them by `data-coding-session`, `data-transcript-scroller` and `data-pane-element`: if one of these names changes, the chat jumps to its top again. Other panes (a file, a document) still lose their scroll when a split moves them |
| A model provider says whether its login is a subscription: pi-ai's `isSubscription` in `ModelProviderInfo` (`plugins/providers/contract.ts`) | `plugins/shared/subscriptions.ts` lists those providers by type, for `ultimate.context` and `ultimate.bar` | A new one counts as paid until it is added; Claude Code's API billing counts as a subscription |

## Seen, not explained

A session on an SSH machine has its worker log `pi.environments.machine@environments: Error: chord: this context carries no worker host (not a harness context)`, at its move there and again later,
whenever its folder is read anew. The prompt plugin's load of the folder's `AGENTS.md` (`plugins/prompt/loads.ts`, `#open`) and the MCP plugin's file servers (`plugins/mcp/file-servers.ts`, `#reconcile`)
ask the harness for the machine's environment with a context of their own scope, and the ssh plugin's `lookup` (`plugins/ssh/worker.ts`) calls `chord()`, which needs a harness context. No plugin of ours is
in that path. The file reaches the prompt anyway; whether `.mcp.json` servers start on an SSH machine was not tried. `scripts/lab` leaves this line out of every flow's errors (`scene.mjs`, `serverErrors`).
