# Status bar

A line along the bottom of every page: agents at work, tokens per second, and what the project has used and cost.

## For people

- **`3 agents`, a small curve, `42 tok/s`:** conversations at work, subagents and threads included, the last 30 seconds, and what they write, on average over the last 10.
- **`↑262k ↓4.2k ≈$0.55`:** tokens sent and written, and the cost at list prices. A press opens it by provider. "(sub)" marks one that runs on a subscription.
  No amount is a bill.
- **`Week 34%`,** on the right: how much of a Claude subscription's weekly limit is used, and beside it another limit that is nearer its end. Amber from 80%, red from 95%, dimmed when the
  reading is older than 6 hours. A press shows every limit with its reset. It needs the Claude Code plugin, and shows nothing before that has a first reading.
- **Which project:** the one the page is in. Outside any project it counts everything.
- **On a phone** agents and tokens per second stay, with the project's name; the rest is behind ⋯, which shows the costs and limits in full at once. The bar goes while the keyboard is up.

## Who sees what

| | Their totals have |
| --- | --- |
| An owner | everything: Private, archived and deleted sessions too |
| Everybody else | the sessions they may open now, archived ones too |

So two people can see different totals; the details say how many sessions are in them. The Claude limits show only to whoever may open that provider in Pi Roam. Agents get no totals.

## How it works

Each session tells the server its own sum, read from the record Pi Roam keeps of a conversation. The server keeps one row per session. For sessions that sleep or were archived it reads
that record from the session's file on disk, read-only. An error in the counting never stops a chat.

## Limits

- What a session wrote in the last second before its process was killed is missing until it runs again.
- The files on disk are in Pi Roam's own format. If a release changes that, sleeping sessions are missing until they run again.
- Limits are shown for Claude Code only. A provider with a key in one session and a subscription in another isn't marked.
- Pi Roam's notices at the bottom of the window cover the bar.

## For other plugins

```ts
import { BarItems } from "ultimate-roam-plugins/bar/contract.web";
self.contribute(BarItems, [{ id: "weather", side: "right", order: 20, phone: true, component: Weather }]);
```

On the left, what doesn't fit goes behind ⋯, the highest `order` first. The right always stays, so keep it short. A component that throws disappears alone.

## When it is off

There is no bar. It counts nothing meanwhile, and reads what it missed from the sessions' files once it is on again.
