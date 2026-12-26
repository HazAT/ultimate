# Subagents

How a session's helpers (subagents) look: a line above the message box, their list, and a head in each one's tab. What they do is Pi Roam's. And a card of what else a chat waits for.

## For people

- **The line** names the helper at work, its role, how it stands and for how long ("review-unread Reviewer Working 2m 3s"). With several it counts them ("3 working · 1 failed · 8 done"). A press opens the
  list, Escape closes it. Where it is short, as on a phone, it leaves out how many are done, how many failed, the role and the word "Working", in this order, before it
  cuts the name.
- **The list** has them by failed, working and done, each with what it does now, why it failed, or how its report begins. A press opens its tab. You can archive them, one or all that are done, and restore them, and filter from
  nine on.
- **The head of a tab** says who it is, how it stands, who started it, when, and on which model. Its task and its report open in place; the message that brought the task isn't shown a second time below. Findings a reviewer reports as data are written
  out there.

- **The card right above the message box** has a row for each test the session runs in the background (`ultimate.crew`), and one for the branch its own branch waits for (`ultimate.branches`), with the way there.
  Without any there is no card.

Everyone who may read the session sees this; archiving takes the right Pi Roam asks for.

## How it works

It replaces Pi Roam's `SubagentsBar`, which every reader's chat has, also without a message box; so the card hangs on it, in an element of its own below that line. It also wraps its `Transcript` where that stands in a helper's tab. Role, task and report are read from the helper's first message and its last answer, with the reader's own right.

## Limits

- How long a finished run took isn't shown: Pi Roam doesn't keep it.
- A Pi Roam update can break two places. Without the marker `revealPlacement` the head goes, without `data-subagents-bar` the line, without `data-main-foot` the card; the chat stays.

## When it is off

Pi Roam's own chip, list and plain tab are back.
