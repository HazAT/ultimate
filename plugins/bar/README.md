# Status bar

A line along the bottom of every page: agents at work, tokens per second, and what the project has used and cost.

## For people

- **`3 agents`, a small curve, `42 tok/s`:** conversations at work, subagents and threads included, the last 30 seconds, and what they write, on average over the last 10.
- **`↑262k ↓4.2k ≈$0.55`:** tokens sent and written, and the cost at list prices. A press opens it by provider. "(sub)" marks one that runs on a subscription.
  No amount is a bill.
- **A sign and `34%`,** on the right: how much is used of each subscription this Pi can ask about, Claude, ChatGPT (Codex) and Google AI Ultra. With several, each has its sign and the limit that is
  nearest its end. One alone also says which limit that is, with the week's always beside it. Amber from 80%, red from 95%, dimmed when the reading is older than 6 hours. A press shows every limit
  of every plan with its reset, in your time zone. A provider without a first reading isn't there.
- **Which project:** the one the page is in. Outside any project it counts everything.
- **On a phone** agents and tokens per second stay, with the project's sign and name; the rest is behind ⋯, which shows the costs and limits in full at once. The bar goes while the keyboard is up.

## Who sees what

| | Their totals have |
| --- | --- |
| An owner | everything: Private, archived and deleted sessions too |
| Everybody else | the sessions they may open now, archived ones too |

So two people can see different totals; the details say how many sessions are in them. Limits show only to whoever may open that provider in Pi Roam. Agents get neither.

## Where the limits come from

| | Who is asked | When |
| --- | --- | --- |
| Claude | nobody: each answer of Claude Code carries them, and its plugin keeps them | with every answer |
| ChatGPT | `chatgpt.com/backend-api/wham/usage`, as the Codex command does for its `/status` | after an answer |
| Google AI Ultra | `generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota`, as other coding agents do | after an answer |

- **With whose sign-in:** the model provider's own, which Pi Roam hands out for one request. It stays in the server's process and goes to that provider's address above, nowhere else. Kept are the
  figures, the plan's name and the times.
- **How often:** at most every 5 minutes for a provider, whatever number of sessions use it, and once when a page first shows a provider that was never asked. While nobody uses it, nobody is asked.
- **Neither address is a documented one.** If it changes or refuses, the last figures stay with their age and the line "The last check didn't work"; the server's log says why. Answers don't wait
  for it.
- **A provider with a configuration of its own in Pi Roam** (an address, a header, a changed model) can't be asked: Pi Roam then keeps its sign-in to itself. Beside another provider of the same service
  that can be asked it isn't shown, and after its answers that one is asked, as both most likely run on one plan. Alone it says that its limits can't be read. An API key has no plan and no limits.
- **Two providers on one ChatGPT account** show its plan once.
- **Google AI Ultra** can be signed in to from Pi Roam 1.12 on.
- **One more service** is an entry in `sources.ts` and a name in `limits.tsx`.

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
