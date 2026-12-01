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

### What today's code still does differently

The rules above are the target. The code still carries extra paths; each is removed by its own branch, one at a
time, each proven by an ultimate-eval A/B against its parent before it lands. Until all have landed, nobody adds a new routing exception here: an incident becomes an item on this list, unless something is lost
or delivered twice.

1. **Reply-expected messages between agents. Done** (#1289258: −573 lines of code net, 200 added and 773 removed; tests −790). `message` between agents is one-way in
   every direction: `reply: true` is refused with an error naming the new way, `reply: false` is accepted and changes
   nothing. Gone: the owed-answer path in `send.ts`, `board.reply` between agents, `board.early-replies`, answers
   routed back down to branches (`routed`, `echo`), a message that ends @ultimate's run, `Replies.replied`, the
   `branches` that automations and tells carried for routing down, and the "waits on @ultimate / #N" display. A
   branch's first message is one-way; its answer is its report.
2. **The judge and note promotion. Done** (#1294218: −282 lines of code net, 21 added and 303 removed; tests −168, one added for the new path).
   Gone: the `judge` phase of `board.route`, `messages.judge` with both `judge.ts` files, the `board.judged` document,
   the `judged` field on messages and its verdict chip. Note promotion had already left with step 1. A branch's final
   answer now reports whenever nothing of the branch is under way, also when the user drives the exchange in the
   branch: @ultimate wakes once per such run, which `ask` keeps rare.
3. **Notify as a thin wrapper over the reporter. Done** (#1297462: −18 lines of code net, 61 added and 79 removed,
   against the 100–150 estimated; tests −27 net, 61 added and 88 removed). Gone: the `lineage.notified` document, the
   replied/reported checks against the caller's `Subagents` record, and the legacy task-keyed request ids. Notify on the
   caller's own subagent or branch sets up nothing; that child's reports reach the caller as usual. On any other
   conversation it waits until the target is idle with a final answer written after the call, and delivers the latest
   such answer once, deduplicated by its answer-keyed request id. An answer given before the call is never sent, so re-arming on an idle target waits for
   its next answer.
4. **Automations' served-request routing. Done** (#1301204: −84 lines of code net, 27 added and 111 removed, against
   the 300–500 estimated; tests −369 net, 104 added and 473 removed). Gone: the `automation` owner with
   `MessagesApi.owed`, `submitFire` and `dropped`, so a fire is a plain input to its subscribers; and served requests
   from agents in this Ultimate: `Serves` names only another project's request, so a served result never goes to a
   conversation here. `board.serving` keeps another project's request handed to a branch or a reply-expected `tell`
   until step 6. A branch or another project that asked @ultimate something gets an automation's result only when
   @ultimate's run, woken by the fire, sends it on with `message` or `tell`.
   The A/B found one lost wake older than this step: a branch's report went as a note while it waited on a `notify`
   that never fires (on a concluded branch). A waking notify now keeps a landed branch open but never holds back
   its report.
5. **One call record per subagent and branch. Done** (#1305722: +54 lines of code net, 98 added and 44 removed,
   against the net deletion hoped for, about 25 of them a one-off migration of stored `reported` lists; tests +24 net,
   36 added and 12 removed, one added for the new path). The record is the report's own submission in the caller,
   keyed by what it reports: `subagent-answer:<answer>` for an answer, `subagent-failed:<entry>` for each input of a
   failed or stopped run. Pi admits a request id once, so a second report of the same call is dropped; a failed run
   claims every input's key in one commit, and the parent's `subagent stop`, `wait` and a foreground answer write the
   same receipts. Gone: the `reported` list on the caller's `Subagents` record with `markReported` (stored lists become
   failed-run receipts when Ultimate opens), and `giveUp`, which wrote a `given-up` status nothing read. Liveness: no
   status poll exists for local children (step 6 removed `remoteProgress`), and time is no stand-in for an event, so
   the lease is the `conversations.concluded` event. A subagent concludes only with its owner, and nothing deletes
   conversations, so the one gap was a branch concluded by someone other than its starter or the lander: its starter,
   unless concluded too, now gets one waking report that names who concluded it and `ultimate.entries(id)`, also when
   the branch had reported before (a deliberate extra wake instead of guessing whether it still owed an answer). A
   hung but alive run stays open; the watchdog covers runs that fail.
6. **`tell` is one-way. Done** (#1303301: −1050 lines of code net, 136 added and 1186 removed, against the estimate of
   a large step; tests −570 net, 197 added and 767 removed). `tell { project, text, machine? }` refuses `reply: true`
   with an error that names the new way, and `reply: false` changes nothing; a receiving Ultimate refuses an older
   peer's `reply: true` the same loud way, so neither side waits on an answer that cannot come. Gone: `remoteReply`,
   the `told` receipts, interim notes, the no-route-back refusal, `settle { dismiss }` for a tell, the whole
   `board.serving` handoff (the `serve`, `submitOutput`, `retireOutput`, `sendResult` and `board.settle` machinery,
   `route.ts`'s answer routed down from @ultimate, results of a concluded branch sent to an asker, `outcomes.ts`), the
   lander's landing reservations, and the "waits on <project>" display with its `remoteProgress` poll. A tell's
   answer, if any, is the other side's own tell; the delivered message names the `tools.tell` call that sends it.
   A reply-expected tell from before the change that is still in delivery settles `failed`, and @ultimate gets a
   note naming the `tools.tell` call that sends its answer; old reply-expected remote rows are never open or owed.
   Migrated here: `ultimate-ab-check`, `cross-project-e2e`, `agents/ultimate.md`, README.

The reference below describes the code as it is today.

## Messaging

`message { to, text, steer?, images? }` returns the message id at once. Address a conversation as
`#123` or `123`, or a standing agent as `@name`.

- **Who may message whom.** Agents reach the user only through their own conversation (the final answer, and `ask`),
  so `to: 'user'` is refused. A subagent may message only its parent. Self-messages, unknown conversations, tallies
  (use `note`) and the lander are refused; an unknown standing name lists the valid ones.
- **Delivery.** An idle recipient wakes. A busy one gets a follow-up after its current run, or steering with
  `steer: true` (the default for @ultimate's messages and a parent's to its own subagent, as with `subagent message`). A message to a concluded conversation resumes it.
- **Answers.** A message between agents is one-way: no answer comes back from it. `reply: false` is accepted and
  changes nothing; `reply: true` is refused with an error that names the new way (send, end the turn, and the answer
  arrives as a message from the recipient, or as its report when the sender started it). A parent's message to its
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
  way (run, queued input, busy subagent, pending submission, open question to the user or another project) it wakes
  the starter as a report; otherwise it goes as a note, since the branch will run again. A branch that the user or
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

`ask { text, questions, images? }` asks the user with an answer card in the caller's own conversation and is the
run's final answer; any conversation except a subagent may call it. It stores a reply-expected message to `user` and
ends the run after its tool round, even beside other calls (an `afterTools` hook returns `{ terminate: true }`). Routing
reads the ask's `text` as the run's answer (`answer.ts`), so it goes where the run's final answer goes. A codemode script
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
`sent`, `delivered`, `answered`, `dismissed`, `failed` or `stopped`.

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
