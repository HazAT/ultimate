Durable messages between conversations, standing agents and the user. Built in and on by default.

## The model

Ultimate's agents talk in five ways. Only two have a path back, a child's report and the user's answer, so no answer
reaches anyone twice.

1. **The one report.** A subagent or a branch is an async call. Its final answer is its one report to whoever
   started it: delivered once, durably, with the guarantees of a tool result. Every run reports exactly once,
   including a run that failed, one a person stopped and one that ended without text. The caller's own `subagent stop`
   is the one exception: its tool result is the answer.
2. **Messages between agents only steer or queue.** `message` to another agent changes what it is doing (steer) or
   what it does next (queue), in every direction: down to a child, up to a parent or starter, and between peers. It
   opens no reply path: a child's answer comes back as its report, anyone else's as a message of its own, or not at
   all. A child that needs a decision puts the question in its final answer.
3. **`ask` is the one way to reach the user.** An agent asks the user a decision with an answer card in its own
   conversation. A run's final answer goes to the user who typed, and up to the starter as the child's report.
4. **Automations are a run that writes a script.** A watcher writes a script that watches something; each `FIRE` is an
   input to the automation's subscribers, and nothing else. What a subscriber does with it is its own run.
5. **Other projects.** One project's @ultimate reaches another's with `tell`, and only @ultimate crosses. A `tell` is
   one-way: an answer comes back as the other side's own one-way `tell`. Guarantees hold inside one Ultimate; across
   machines they are left out to keep it simple.

### Observed live

Beyond the tests, these paths were seen working in real use:

- **Conclusion wake:** a branch concluded by the user woke its starter once, naming who concluded it (#1230068,
  entries 1311550–1311553).
- **One-way tells between projects:** another project's agent fact-checked with a one-way tell and got its answer back
  as the other side's own tell.
- **Report dedupe:** a report submitted a second time under its `subagent-answer:<answer>` request id leaves one
  `subagents.report` in the caller (a throwaway test on `subagents.test.ts`'s `gatedFixture`, 2026-12-01).
- **Old→new tell refusal:** a `remote` action with `reply: true`, as an Ultimate from before one-way tells sends it,
  posted to a running instance fails with HTTP 500 and `… takes only one-way tells: update Ultimate on <machine>, or
  tell with reply: false.`, which the sender's `postAction` turns into a failed tell (2026-12-01).

## Messaging

`message { to, text, steer?, images? }` returns the message id at once. Address a conversation as
`#123` or `123`, or a standing agent as `@name`.

- **Who may message whom.** Agents reach the user only through their own conversation (the final answer, and `ask`),
  so `to: 'user'` is refused. A subagent may message only its parent. Self-messages, unknown conversations, tallies
  (use `note`) and the lander are refused; an unknown standing name lists the valid ones, and an id from a closed
  chapter names that chapter and the `subagents` `continue` action that reaches it.
- **Delivery.** An idle recipient wakes. A busy one gets a follow-up after its current run, or steering with
  `steer: true` (the default for @ultimate's messages and a parent's to its own subagent, as with `subagent message`). A message to a concluded conversation resumes it.
- **Answers.** A message between agents is one-way: no answer comes back from it. `reply: false` is accepted and
  changes nothing; `reply: true` is refused with an error that names the one-way way (send, end the turn, and the
  answer arrives as a message from the recipient, or as its report when the sender started it). A parent's message to its
  own subagent, or a starter's to its branch (the branch's first message included), is answered by the child's next
  final answer as its report (`subagents.report`, or the branch's report below). Messages to and from the user (`ask`,
  answer cards) still carry replies; a `tell` to another project is one-way too.
- **Images.** `images` forwards images from the sender's conversation: `'latest'` takes the newest entry with images in
  the current turn and fails when there is none; an entry id names an older one. At most `maxImages`, each at most
  `maxImageBytes` (`shared/protocol.ts`). `branch` takes `images` for its first message too, and the `subagent` tool
  uses the same resolution (`lib/images.ts`).

### Notes, reports and routing

- **Notes.** A one-way message from a subagent to its parent, or from a branch to its starter (`board.started`), is a
  note (`delivery: 'note'`): it starts no run, and the recipient reads it with its next request.
- **Reports.** After each run of a branch, its final answer goes to its starter. When nothing of the branch is under
  way (run, queued input, busy subagent, pending submission, open question to the user) it wakes
  the starter as a report; otherwise it goes as a note, since the branch will run again. A branch that was concluded
  and that the user reopened by talking to it (typing, a diff review, a card answer) answers them as notes, so the
  starter doesn't wake to conclude it again; an input from anyone else reports as before. A branch that the user or
  another agent concludes (not its starter, not the lander) reports once that it was concluded and by whom, naming
  `ultimate.entries(id)`, unless its starter is concluded too.
- **Nothing goes back down.** The primary agent's final answer reaches no branch: it weighs in on a branch with
  `message`, which wakes or steers it.
- **Everything else wakes:** messages from anyone who is not the recipient's child or branch.

Routing cannot loop: answers go only up, to the starter.

### Waits

A conversation's wait is derived from existing records, in order: work, an open user question, a subscribed timer (the
`WaitTimers` point, which automations provides). Rows name it (`waits on <timer> · <time>`). A branch that only
reported, or @ultimate after a tell, waits on nothing.

## Asking the user

`ask { text, questions, decision?, images? }` asks the user with an answer card in the caller's own conversation and is
the run's final answer; any conversation except a subagent may call it. It stores a reply-expected message to `user` and
ends the run after its tool round, even beside other calls (an `afterTools` hook returns `{ terminate: true }`). Routing
reads the ask's `text` as the run's answer (`answer.ts`), so it goes where the run's final answer goes. A codemode
script cannot call it, since a script cannot end the run. While a user message it has read is open, @ultimate's ask
answers it and stays open, so it can ask one card after another.

The message stays open until the user answers it: the answer card, or a typed Reply, whose input reads
`Answer to message N:` so the asker never guesses which card it answers. Dismissing it sends the sender a one-way
note.

**One open card per asker.** A conversation that is not a standing agent has at most one open question: its next `ask`
closes the open one in the same commit (`state: 'dismissed'`, `closed: { replacedBy }`), and the ask's result names it.
The replaced card leaves the Inbox and every count but stays answerable, so an answer the user was sending still
arrives, read as `Answer to message N, which your message M replaced:`. Standing agents keep several, since
@ultimate's cards cover different branches. When conversations are concluded, the `Concluded` reactor closes their open
and replaced questions (`closed: { concluded: true }`) without a note, so nothing of theirs waits in the Inbox. A branch's question also puts an attention pointer (`board.asked`) in the conversation of the standing agent that
started it (@ultimate when a coordinator or side chat started it), and the answer a `board.answered` note there;
neither starts a run. While a sender has questions open, its next input is preceded by a `board.open` line listing
them. `questions` render as the [questions](../questions/README.md) extension's answer card.

**What a card decides.** `decision { ask, evidence, reach?, undo?, question?, pick? }` states it in one shape, so cards
read and compare the same way: the decision in one sentence, how well the asker's pick is proven (`evidence`: high when
a recorded run proves it, med for tests or reads only, low for judgement), and, when the asker knows them, who it
touches (`reach`) and how hard it is to take back (`undo`). Each stake is `{ level: 'low' | 'med' | 'high', reason }`,
the reason at most 100 characters. The pick is the decided question's one `recommended` option, or `pick` for a yes/no
question; `question` names the decided question by its number on the card, else it is the first choice or yes/no one.
The schema holds the levels, and `checkDecision` (`questions.ts`) refuses the rest with the fix: no ask, an empty or
long reason, a missing or second pick, a question it can't decide. It is stored on the message as `decision`, and the
answer card shows it above the questions.

`/?conversation=<c>&message=<m>` (a notification's link) opens at that question while it is open, as
`messages:open {conversation, message}` does.

## Branches

`branch { prompt, title?, root?, family?, isolated?, images? }` (deferred; offered to definitions that name it) starts
a lineage branch from the explicit root, else the caller's tree root, else the only root, isolated unless
`isolated: false`, and sends the prompt as its first message (one-way; the branch answers with its report); it returns the branch and message ids. The
branch runs the `coordinator` definition on the root's agent and the host defaults (or `family`'s model), and its
starter is recorded in `board.started`. Model-facing text names standing senders `#12 (@ultimate)` and user replies `user`.

## Other projects' Ultimates

One @ultimate can message another project's @ultimate, on this machine or over the tailnet; nothing else crosses, and
the message is never the user's.

- **Sender:** codemode `tools.tell({ project, text, machine? })` (@ultimate only) returns `{ message, delivered }`,
  this log's id and the target's. It logs the message and creates the `messages.tell` task in one commit; the task
  posts the target's `messages.remote` action, located as codemode's `{ project }` reads are (`lib/remote.ts`), and
  settles the message `delivered` or `failed`. A crash before it settles posts again with the same key. `reply: true`
  is refused: a tell is one-way.
- **Target:** `remote { key, text, reply: false, from }` delivers to its own primary agent only, as `Message from
  @ultimate@<project> on <machine> (another project's Ultimate, not the user)`, naming the `tools.tell` call that
  answers it; a repeated key delivers once. `reply: true`, sent by an Ultimate from before tells were one-way, is
  refused with an error asking to update it, so its `tell` fails at once instead of waiting.
- **Back:** nothing goes back by itself. The other side answers, if it does, with a `tell` of its own, so two
  Ultimates never loop.

`remote` is a user-only action, reached only by another instance's HTTP call. A remote sender shows as
`@ultimate@<project> on <machine>` with a globe mark.

## Document, entries and events

`Messages` (kind `board`) on the root: `{ messages: Message[]; next: number }`, the newest 300 (transcripts keep
delivered inputs). `Message` is in `api.ts`: `from` and `to` are a conversation id, `'user'` or `'remote'`; `state` is
`sent`, `delivered`, `answered`, `dismissed`, `failed` or `stopped`; `closed` says why a question closed without the user.

- `board.message`: `{ id, from, text, reply, delivery: 'steer' | 'followUp' | 'note', images?, remote? }`.
- `board.reply`: `{ id, re, from, text, failed, stopped?, images?, remote? }`, a reply in older histories; nothing
  writes it now, and transcripts still render it.
- Each post emits `board.sent` `{ message, from, to, reply, steer }` (`MessageSent`), never the text.

## Actions and service

- `addresses` → `{ agents, conversations }`: residents with an id once created, and up to 50 recent top-level
  conversations.
- `settle { messageId, text, dismiss? }`: from @ultimate's conversation, answers the user's open question for them from
  what they said there (the card reads "@ultimate answered for you"), or with `dismiss` closes it, with `text` as the
  reason.
- `caller { conversation, call }` → `{ entry? }`: the entry of a nested call's codemode script.

Browser points (`points.web.ts`): `messages.answers` and `messages.extras` (additions under a message card),
`messages.external-speaker` (names the speaker of an entry from an external harness) and `messages.wait-timers`.

There is no user posting action: users type in a conversation or answer a card. `MessagesApi` (`api.ts`) exposes
`send`, `answer`, `tell` and the rest other extensions use; this extension provides the `workspaces.branches` point.

## Files

Server side, imported one way (`log`, `images`, `addresses`, `questions` → `delivery` → `send` → `route` → `branch`;
`remote` → `delivery`): `send.ts` (validation and questions to the user), `delivery.ts` (the `board.delivery` task), `route.ts`
(notes and reports), `remote.ts`,
`branch.ts`, `answer.ts`. `api.ts` and `refs.ts` are the contract; `.solid.tsx` files are the UI.

## UI

Everything renders in transcripts; every sender has a stable accent (`accent.web.ts`). Messages and replies are compact
cards with Source / Return navigation; a `message` or `ask` call is an outgoing card with its live state, a `branch`
call a branch-start card, and final answers name where they went. In @ultimate's conversation tool calls and thinking
fold into "worked · N steps" rows while messages, outcomes and answers stay; its messages to you are bubbles with the
answer card beneath.
