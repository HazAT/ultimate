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
   conversation. A run's final answer answers whoever woke that run: the user who typed, the starter whose input it
   was.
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
2. **The judge and note promotion.** Today a branch's final answer goes to its starter as a note when the branch still
   has work under way, a Jev classifier (`messages.judge`, `judge.ts`, provided by classify) decides whether it is
   back-and-forth with the user (a note) or a result (a report), and a later report can promote the last note.
   - Removes: the `judge` phase of `board.route` (about 100 of `route.ts`'s 588 lines), `judge.ts`, classify's
     `judge.ts`, the `Judgements` document, the verdict chip (`judged.solid.tsx`) and note promotion. Roughly 300
     lines.
   - Stops working: nothing an agent calls. A branch the user is talking to directly wakes @ultimate after each of
     its runs instead of being held back as a note; @ultimate reads it and ends its turn. That costs a turn per
     exchange, which `ask` keeps rare, since a branch's question to the user is a card, not a final answer.
   - A/B: `recipe-ambiguous` and `recipe-v2`.
3. **Notify as a thin wrapper over the reporter.** Today `notify` is a third channel with its own record of what it
   delivered (`lineage.notified`), checked against replies and reports so an answer is not sent twice.
   - Removes: the `lineage.notified` document and the replied/reported checks in the `lineage.notify` task; notify
     registers the caller as one more recipient of the target's next report. Roughly 100–150 lines in
     `lineage/server.ts`.
   - Stops working: nothing; `notify { id, wake? }` keeps its arguments and `#id finished` text.
   - A/B: `recipe-v2`.
4. **Automations' served-request routing.** Today an automation that @ultimate created while it owed someone an answer
   takes that request over: its fire's result is routed back to the original asker (`board.serving`, `owed`,
   `submitOutput`, `sendResult`, the `automation` owner). Branches that @ultimate hands a request to use the same
   owner machinery, and so does `tell`.
   - Removes: the `automation` owner and `MessagesApi.owed`'s automation argument, and the `branch` owner for requests
     from other agents (step 1 left none); `board.serving` keeps only the handoff of a `tell` to a branch until step 6
     removes it. It does not wait for step 5. Roughly 300–500 lines across `addresses.ts`, `delivery.ts`, `route.ts`
     and `automations/server.ts`.
   - Stops working: a branch or another project that asked @ultimate something no longer receives the automation's
     result automatically. @ultimate subscribes to the fire, and its run answers whoever woke it, or sends the result
     on with `message` or `tell`.
   - A/B: `recipe-reminder` (automations) and `recipe-tell` (cross-project tells).
5. **One call record per subagent and branch.** Approved by the user: each subagent or branch call has one record
   that settles exactly once, with a liveness lease on the existing status poll instead of a timeout. It replaces the
   reported, notified and early-reply bookkeeping and closes the hung-child gap. Subagents and branches only; `tell`
   is out (step 6).
   - A/B: `recipe-v2`.
6. **`tell` is one-way.** Today a `tell` with `reply` (the default) gets the other @ultimate's answer back
   (`remoteReply`), interim notes while a branch there works, the `board.serving` handoff of a tell to a branch, and a
   "waits on <project>" display.
   - Removes: `remote.ts`'s reply path (`remoteReply`, `told`, interims, the no-route-back refusal), the `tell` owner
     in `board.serving` and the remote wait with its progress poll. `tell { project, text, machine? }` refuses
     `reply: true` with an error that names the new way.
   - Stops working: a `tell` that waits for its answer. The other side answers, if it does, with a `tell` of its own.
   - Migrate in the same branch: `ultimate-ab-check` and `cross-project-e2e` (this repository's skills) and
     ultimate-eval's `run-ultimate-ab` change to one-way tells; list every other project's prompts that rely on a
     tell's reply before it lands, as step 1 did.
   - A/B: `recipe-tell`.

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
  answer cards) and to and from another project (`tell`) still carry replies.
- **Images.** `images` forwards images from the sender's conversation: `'latest'` takes the newest entry with images in
  the current turn and fails when there is none; an entry id names an older one. At most `maxImages`, each at most
  `maxImageBytes` (`shared/protocol.ts`). `branch` takes `images` for its first message too, and the `subagent` tool
  uses the same resolution (`lib/images.ts`).

### Notes, reports and routing

- **Notes.** A one-way message from a subagent to its parent, or from a branch to its starter (`board.started`), is a
  note (`delivery: 'note'`): it starts no run, and the recipient reads it with its next request.
- **Reports.** After each run of a branch, its final answer goes to its starter. When nothing of the branch is under
  way (run, queued input, busy subagent, pending submission, open question to the user or another project) it wakes
  the starter as a report; otherwise it goes as a note, since the branch will run again.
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
- **Nothing goes back down.** The primary agent's final answer reaches no branch: it weighs in on a branch with
  `message`, which wakes or steers it.
- **Results to the asker.** A branch, a waking automation or a reply-expected `tell` started by @ultimate can own a
  request; new work takes it over when the run owes it, reads its owner's output or hears from its asker
  (`board.serving`). Only the current owner's result goes back. A local asker gets the owner's result one-way; a branch's result is final once it is concluded. An asker concluded by then gets it as a
  note, so it stays concluded.
- **Everything else wakes:** messages from anyone who is not the recipient's child or branch.

Routing cannot loop: answers go only up, to the starter, and to askers from other projects.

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
`isolated: false`, and sends the prompt as its first message (one-way; the branch answers with its report); it returns the branch and message ids. The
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
`remote` → `delivery`): `send.ts` (validation and questions to the user), `delivery.ts` (the `board.delivery` task), `route.ts`
(notes, reports, answers down), `judge.ts`, `outcomes.ts` (fails requests whose owner stopped), `remote.ts`,
`branch.ts`, `answer.ts`. `api.ts` and `refs.ts` are the contract; `.solid.tsx` files are the UI.

## UI

Everything renders in transcripts; every sender has a stable accent (`accent.web.ts`). Messages and replies are compact
cards with Source / Return navigation; a `message` or `ask` call is an outgoing card with its live state, a `branch`
call a branch-start card, and final answers name where they went. In @ultimate's conversation tool calls and thinking
fold into "worked · N steps" rows while messages, outcomes and answers stay; its messages to you are bubbles with the
answer card beneath.
