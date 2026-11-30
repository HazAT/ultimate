Durable messages between conversations, standing agents and the user. Built in and on by default.

## Messaging

`message { to, text, reply?: true, steer?, images? }` returns the message id at once. Address a conversation as
`#123` or `123`, or a standing agent as `@name`.

- **Who may message whom.** Agents reach the user only through their own conversation (the final answer, and `ask`),
  so `to: 'user'` is refused. A subagent may message only its parent. Self-messages, unknown conversations, tallies
  (use `note`) and the lander are refused; an unknown standing name lists the valid ones.
- **Delivery.** An idle recipient wakes. A busy one gets a follow-up after its current run, or steering with
  `steer: true` (the default for @ultimate's messages and a parent's to its own subagent, as with `subagent message`). A message to a concluded conversation resumes it.
- **Answers.** With `reply` (the default) the recipient's final answer returns as a `board.reply`, steering the
  sender; one answer to several of the sender's messages closes them all. An unanswered input returns `failed`, or
  `stopped` when a person pressed Stop. A reply-enabled message back to a sender you still owe an answer (its
  reply-expected message is delivered and open) settles it as that answer, from codemode too; with an explicit
  `reply: true` it is also a new reply-expected message, so the recipient's answer comes back. It ends the run only as the sole call of a top-level tool round; for
  @ultimate, only when every input of the run came from that sender. A message still queued is unread and never owed. `reply: false` is one-way.
  A reply tells its recipient that its answer is not sent back, except when the replier is the recipient's starter or
  parent, or a branch @ultimate started replying to @ultimate: those answers are routed to the replier.
  A parent's message to its own subagent is always one-way: the subagent's next final answer reaches the parent as
  its report (`subagents.report`), the one channel back, like a tool result.
- **Images.** `images` forwards images from the sender's conversation: `'latest'` takes the newest entry with images in
  the current turn and fails when there is none; an entry id names an older one. At most `maxImages`, each at most
  `maxImageBytes` (`shared/protocol.ts`). `branch` takes `images` for its first message too, and the `subagent` tool
  uses the same resolution (`lib/images.ts`).

### Notes, reports and routing

- **Notes.** A one-way message from a subagent to its parent, or from a branch to its starter (`board.started`), is a
  note (`delivery: 'note'`): it starts no run, and the recipient reads it with its next request.
- **Reports.** After each run of a branch, its final answer goes to its starter unless it already returned as a reply.
  When nothing of the branch is under way (run, queued input, busy subagent, pending submission, open reply-enabled
  message) it wakes the starter as a report; otherwise it goes as a note, since the branch will run again.
- **The judge.** Before a report goes out, the `messages.judge` point (classify provides it, one Jev `choice`) decides
  whether it is back-and-forth the user drives in the branch, which goes as a note, or a decision, result, blocker or
  request, which reports. It sends TypeSafe excerpts of the branch's previous answer, each input with its source, and
  the final answer. `board.judged` keeps, per answer entry, the probability it reports (below 0.5 it is a note) or
  `{ error }`; the verdict shows as a chip. Without classify, after 10 s or on any error the answer reports: a wrong
  wake costs one turn, a lost answer stalls a flow. The `board.route` task marks the call before asking and memoizes
  the verdict, so a crash never asks twice; a branch's routes run one at a time in answer order, so a newer answer
  never overtakes a late verdict. When it sends, the work checks run again: a branch that got busy or concluded
  meanwhile sends a note instead, which a later report may promote while it is still the latest note. A note the
  judge scored below 0.5 is never promoted.
- **Answers back down.** The primary agent's final answer goes to each branch whose reply, report or one-way note was
  an input of that run (`routed: true`), so a weigh-in reaches the branch; not to a concluded branch or one the run
  already messaged. Its other inputs do not receive it.
- **Results to the asker.** A branch, a waking automation or a reply-expected `tell` started by @ultimate can own a
  request; new work takes it over when the run owes it, reads its owner's output or hears from its asker
  (`board.serving`). Only the current owner's result goes back. A local asker gets a normal early answer and then the
  owner's result one-way; a branch's result is final once it is concluded. An asker concluded by then gets it as a
  note, so it stays concluded.
- **Everything else wakes:** reply-enabled messages and one-way messages from anyone who is not the recipient's child
  or branch.

Routing cannot loop: an answer to a routed answer is an `echo`, placed as a note that routes no further.

### Waits

A conversation's wait is derived from existing records, in order: work, an open user question, an open agent or remote
request, a subscribed timer (the `WaitTimers` point, which automations provides). Rows name it (`waits on @ultimate`,
`waits on #N`, `waits on <project>`, `waits on <timer> · <time>`); a branch waiting on @ultimate also shows @ultimate's
remote wait, one hop only. Remote waits poll the target's Status progress every 15 seconds (` · run 2/4`, or
` · not running`). A branch that only reported waits on nothing.

## Asking the user

`ask { text, questions, images? }` asks the user with an answer card in the caller's own conversation and is the
run's final answer; any conversation except a subagent may call it. It stores a reply-expected message to `user` and
ends the run after its tool round, even beside other calls (an `afterTools` hook returns `{ terminate: true }`). Routing
reads the ask's `text` as the run's answer (`answer.ts`), so whoever woke the run gets the same text. A codemode script
cannot call it, since a script cannot end the run. While a user message it has read is open, @ultimate's ask answers it
and stays open, so it can ask one card after another.

The message stays open until the user answers it: the answer card, or a typed Reply, whose input reads
`Answer to message N:` so an asker with several cards open never guesses. Dismissing it sends the sender a one-way
note. A branch's question also puts an attention pointer (`board.asked`) in the conversation of the standing agent that
started it (@ultimate when a coordinator or side chat started it), and the answer a `board.answered` note there;
neither starts a run. While a sender has questions open, its next input is preceded by a `board.open` line listing
them. `questions` render as the [questions](../questions/README.md) extension's answer card.

`/?conversation=<c>&message=<m>` (a notification's link) opens at that question while it is open, as
`messages:open {conversation, message}` does.

## Branches

`branch { prompt, title?, root?, family?, isolated?, images? }` (deferred; offered to definitions that name it) starts
a lineage branch from the explicit root, else the caller's tree root, else the only root, isolated unless
`isolated: false`, and sends the prompt as its first reply-enabled message; it returns the branch and message ids. The
branch runs the `coordinator` definition on the root's agent and the host defaults (or `family`'s model), and its
starter is recorded in `board.started`. Model-facing text names standing senders `#12 (@ultimate)` and user replies `user`.

## Other projects' Ultimates

One @ultimate can message another project's @ultimate, on this machine or over the tailnet; nothing else crosses, and
the message is never the user's.

- **Sender:** codemode `tools.tell({ project, text, reply?, machine? })` (@ultimate only; `reply` defaults to true)
  returns `{ message, delivered }`, this log's id and the target's. It logs the message and creates
  the `messages.tell` task in one commit; the task posts the target's `messages.remote` action, located as codemode's
  `{ project }` reads are (`lib/remote.ts`), and settles the message `delivered` or `failed`. A crash before it settles
  posts again with the same key. Telling an Ultimate whose question to you is still open is refused: answer it instead.
- **Target:** `remote { key, text, reply, from }` delivers to its own primary agent only, as `Message from
  @ultimate@<project> on <machine> (another project's Ultimate, not the user)`; a repeated key delivers once. A request
  expecting a reply is refused when the target has no route back (its `remotes` or the cloud register), so `tell`
  fails at once instead of waiting for an answer that cannot arrive.
- **Back:** with `reply`, the answer posts to the sender's `remoteReply { key, text, failed, stopped?, interim? }`,
  which expects none, so two Ultimates never loop. An answer that hands the request on arrives as an interim note; the
  current owner's final result wakes the asker. An answer that cannot be posted wakes the answering @ultimate with the
  cause and the text.

`remote` and `remoteReply` are user-only actions, reached only by another instance's HTTP call. A remote sender shows
as `@ultimate@<project> on <machine>` with a globe mark.

## Document, entries and events

`Messages` (kind `board`) on the root: `{ messages: Message[]; next: number }`, the newest 300 (transcripts keep
delivered inputs). `Message` is in `api.ts`: `from` and `to` are a conversation id, `'user'` or `'remote'`; `state` is
`sent`, `delivered`, `answered`, `dismissed`, `failed` or `stopped`.

- `board.message`: `{ id, from, text, reply, delivery: 'steer' | 'followUp' | 'note', images?, remote?, judged? }`.
- `board.reply`: `{ id, re, from, text, failed, stopped?, images?, remote?, interim? }`; an interim reply is a note.
- Each post emits `board.sent` `{ message, from, to, reply, steer }` (`MessageSent`), never the text.

## Actions and service

- `addresses` → `{ agents, conversations }`: residents with an id once created, and up to 50 recent top-level
  conversations.
- `settle { messageId, text, dismiss? }`: from @ultimate's conversation, answers the user's open question for them from
  what they said there (the card reads "@ultimate answered for you"), or with `dismiss` closes it, or @ultimate's own
  open `tell`, with `text` as the reason.
- `remoteProgress { project }` → `{ reachable, progress? }`: polls the project's `status/status`.
- `caller { conversation, call }` → `{ entry? }`: the entry of a nested call's codemode script.

Browser points (`points.web.ts`): `messages.answers` and `messages.extras` (additions under a message card),
`messages.external-speaker` (names the speaker of an entry from an external harness) and `messages.wait-timers`.

There is no user posting action: users type in a conversation or answer a card. `MessagesApi` (`api.ts`) exposes
`send`, `answer`, `tell` and the rest other extensions use; this extension provides the `workspaces.branches` point.

## Files

Server side, imported one way (`log`, `images`, `addresses`, `questions` → `delivery` → `send` → `route` → `branch`;
`remote` → `delivery`): `send.ts` (validation and owed answers), `delivery.ts` (the `board.delivery` task), `route.ts`
(notes, reports, answers down), `judge.ts`, `outcomes.ts` (fails requests whose owner stopped), `remote.ts`,
`branch.ts`, `answer.ts`. `api.ts` and `refs.ts` are the contract; `.solid.tsx` files are the UI.

## UI

Everything renders in transcripts; every sender has a stable accent (`accent.web.ts`). Messages and replies are compact
cards with Source / Return navigation; a `message` or `ask` call is an outgoing card with its live state, a `branch`
call a branch-start card, and final answers name where they went. In @ultimate's conversation tool calls and thinking
fold into "worked · N steps" rows while messages, outcomes and answers stay; its messages to you are bubbles with the
answer card beneath.
