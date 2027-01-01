# Status bar

A line along the bottom of every page: agents at work, tokens per second, what the project has used and cost, and which code this Pi runs.

## For people

- **`3 agents`, a small curve, `42 tok/s`:** conversations at work, subagents and threads included, the last 30 seconds, and what they write, on average over the last 10.
- **`↑262k ↓4.2k ≈$0.55`:** tokens sent and written, and the cost at list prices. A press opens it by provider. "(sub)" marks one that runs on a subscription.
  No amount is a bill.
- **A sign and `34%`,** on the right: how much is used of each subscription this Pi can ask about, Claude, ChatGPT (Codex) and Google AI Ultra. With several, each has its sign and the limit that is
  nearest its end. One alone also says which limit that is, with the week's always beside it. Amber from 80%, red from 95%, dimmed when the reading is older than 6 hours. A press shows every limit
  of every plan with its reset, in your time zone, and whether at the pace of its window so far it lasts until then or when it runs out: the share used against the share of
  the window gone at the reading. Nothing is said while too little of the window has gone (5%), of a reading older than 6 hours, or of a limit whose window has no known length. A provider without a first reading isn't there; one whose limits can't be read says "limits unknown".
- **π `9980760`, U `2026.12.3`,** on the right, for owners: Pi Roam's sign with its commit, and Ultimate's with its own. It is the code that runs, not what lies in the folders by now. A release shows its number (Pi Roam `1.12.0`, Ultimate `2026.12.3`; Ultimate's first releases had none and show the commit they were made of), `→` says that
  something newer waits to be loaded, and `?` that nobody knows. All of it is grey. **Something newer offered:** that sign in its own colours, the version and `↑` in the text's full colour. A build of pi.dev's for which no release of Ultimate has patches yet stays grey, and only the details say so.
  **While `ultimate update` runs:** a small square in the colour of work, both signs and "updating".
- **A refresh sign,** at the right end, after the limits, for owners, where the loader loads what lands (`plugins/loader/README.md`): grey as the bar, in the colour of work while something landed and is about to load, turning while it loads (still where motion is reduced) with the step beside it, in the text's full colour
  for 5 minutes after it loaded well, in the failure colour once it failed, until what fails runs again. Five minutes, so that whoever looked away for a moment still sees that it just happened, while landings, which come several in an hour,
  don't keep it bright for good. Hovered it says when the last load was and how it went; a press shows what it waits for, the commits it brings with the plugins they change, and what fails and why.
  **The steps** are the loader's own and Pi Roam's: installing npm packages where the lock file asks for others, copying the stored data (how much is done, by the stores' sizes: most of a load's time on a Pi with long chats), then applying.
  Pi Roam tells plugins nothing of an apply's own steps (building, the server, the sessions, the pages), so that is one step, without a share.
  Failed covers a store or another part of a plugin that loaded and then fails to start, too, also one found long after its load. It isn't there until something was loaded since the server started, or something of ours fails since then. The page reads it from the server each time, so a page whose own code was just loaded anew shows it too.
- **A press** shows for Pi Roam and Ultimate what runs, the newest and up to 3 titles of what came since, then every other source of plugins, what isn't loaded or committed yet, and plugins that fail. Below: when it was checked last and whether that worked, **Check now**, and, where
  something newer is offered, a tick for each and **Update with Ultimate…**: it opens the chat of Ultimate above all projects with the request in the box ("Update Pi Roam to build 202612301200 and Ultimate to 2026.12.4."), and you send it.
  A checkout of Pi Roam is offered its `main` ("Update Pi Roam on this Pi to main 8af3093."); a checkout of Ultimate is updated where it is made, so nothing is offered for it. An update that runs, or ended in the last day, stands above: since when, what it said, `ultimate back`, and its chat.
  **Copy details** copies all of it for a bug report. That text has folders and titles of commits in it, so read it before you post it.
- **Which project:** the one the page is in. Outside any project it counts everything.
- **On a phone** the refresh sign stands in the bar, after ⋯, only while a load is coming, under way or failed; else it is behind ⋯. Of the step only the copy's share stands beside it.
- **On a phone** agents and tokens per second stay, with the project's sign and name, and the signs of what is newer with `↑`; the rest is behind ⋯, which shows the costs, limits and versions in full at once. The bar goes while the keyboard is up.

## Who sees what

| | Their totals have |
| --- | --- |
| An owner | everything: Private, archived and deleted sessions too |
| Everybody else | the sessions they may open now, archived ones too |

So two people can see different totals; the details say how many sessions are in them. Limits show only to whoever may open that provider in Pi Roam. What this Pi runs, and a reload, are for owners alone, as
folders, titles of commits and names of plugins can be private; the server refuses it to everybody else. Agents get none of these.

## Where the limits come from

| | Who is asked | When |
| --- | --- | --- |
| Claude | nobody: each answer of Claude Code carries them, and its plugin keeps them | with every answer |
| ChatGPT | `chatgpt.com/backend-api/wham/usage`, as the Codex command does for its `/status` | after an answer |
| Google AI Ultra | `generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota`, as other coding agents do | after an answer |
| ChatGPT through OpenAI | nobody: OpenAI tells no app how much of the plan is used. Its sign says "limits unknown", and a press links ChatGPT's usage page | |

- **With whose sign-in:** the model provider's own, which Pi Roam hands out for one request. It stays in the server's process and goes to that provider's address above, nowhere else. Kept are the
  figures, the plan's name and the times.
- **How often:** at most every 5 minutes for a provider, whatever number of sessions use it, and once when a page first shows a provider that was never asked. While nobody uses it, nobody is asked.
- **Neither address is a documented one.** If it changes or refuses, the last figures stay with their age and the line "The last check didn't work"; the server's log says why. Answers don't wait
  for it.
- **A provider with a configuration of its own in Pi Roam** (an address, a header, a changed model) can't be asked: Pi Roam then keeps its sign-in to itself. Beside another provider of the same service
  that can be asked it isn't shown, and after its answers that one is asked, as both most likely run on one plan. Alone it says that its limits can't be read. An API key has no plan and no limits.
- **Two providers on one ChatGPT account** show its plan once.
- **Google AI Ultra** can be signed in to from Pi Roam 1.12 on.
- **"Sign in with ChatGPT" on the OpenAI provider** sends its token to OpenAI's public API alone, which names no such address; OpenAI asks apps to point to ChatGPT's settings instead. The OpenAI Codex provider's
  sign-in is the one whose limits can be read.
- **One more service** is an entry in `sources.ts` and a name in `limits.tsx`; one that tells nobody, a type in `UNTOLD` there.

## Where the versions come from

- **Pi Roam:** its commit when the server started, by git's own record of where the folder was; its code changes only with a restart. In a checkout everything above its `main` counts as patches. pi.dev's build says its number, and whether it
  is the copy with Ultimate's patches. If the folder moved since the start and git kept no record, the commit is "unknown".
- **Plugins:** a source's commit is noted at each load, once Pi Roam says that all of its files run. As long as one waits or fails to load, the one before stays. Where there is no git, the version stands.
- **When it looks:** at a start, after a load, when plugins begin or stop to differ from their files, and when an owner opens the details. Never on a timer, and it asks nothing of the network.
  Pi Roam's folder moving on shows at the next of these.

## What is newer

What was released since, the server keeps for owners alone (`versions.ts`).

- **Pi Roam, a checkout:** the commits of its `main` since the one it stands on. **A build of pi.dev's:** the newest build of its stable channel (`dl.earendil.com/pi-roam/stable/manifest.json`), and the
  commits since the running build's: a build's number is its commit's minute in UTC. **From npm:** nothing.
- **Ultimate, a release:** the branch its folder was fetched from, as `git config` there names it, and the releases its `release.json` lists since the one that runs, with the builds of pi.dev's its patches fit.
  **A checkout** is updated where it is made: nothing.
- **How:** commits come into a cache of its own, `ultimate-bar/versions.git` in the Pi's state folder, without their files: Pi Roam's last 300, about 350 kB and under a second each time, and of each
  release its folders and `release.json` alone, about 130 kB. Nobody's checkout is touched, and nothing about this Pi is sent.
- **When:** as an owner's page holds it and the last check is 6 hours ago or an update ended since, every 6 hours while one does, and when one asks. When that was survives a restart. Offline, what was known stays
  with its age, and "could not be asked" says which; the server's log says why.
- **An update under way:** what `ultimate update` writes in `ultimate-update/journal.json` of the state folder is read every 30 seconds while an owner holds it, and every 5 while it runs. One whose process ended without an outcome shows as cut off at its step.

## How it works

Each session tells the server its own sum, read from the record Pi Roam keeps of a conversation. The server keeps one row per session. For sessions that sleep or were archived it reads
that record from the session's file on disk, read-only. An error in the counting never stops a chat.

## Limits

- What a session wrote in the last second before its process was killed is missing until it runs again.
- The files on disk are in Pi Roam's own format. If a release changes that, sleeping sessions are missing until they run again.
- A provider with a key in one session and a subscription in another isn't marked.
- Pi Roam's notices at the bottom of the window cover the bar.

## For other plugins

```ts
import { BarItems } from "ultimate-roam-plugins/bar/contract.web";
self.contribute(BarItems, [{ id: "weather", side: "right", order: 20, phone: true, component: Weather }]);
```

On the left, what doesn't fit goes behind ⋯, the highest `order` first. The right always stays, so keep it short. A component that throws disappears alone.

## When it is off

There is no bar. It counts nothing meanwhile, and reads what it missed from the sessions' files once it is on again.
