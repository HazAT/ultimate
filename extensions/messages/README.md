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
   conversation. A run's final answer goes to the user in the conversation, and up to the starter (as a report on
   starter work or open-branch card answers, or as a note on direct user chat).
4. **Automations only wake.** A schedule, event or context condition fires an input to the automation's subscribers,
   and nothing else. What a subscriber does with it is its own run.
5. **Other projects.** One project's @ultimate reaches another's with `message {to: 'project:<name>'}`, and only
   @ultimate crosses. It is one-way: an answer comes back as the other side's own one-way message. Guarantees hold inside one Ultimate; across
   machines they are left out to keep it simple.

### Observed live

Beyond the tests, these paths were seen working in real use:

- **Conclusion wake:** a branch concluded by the user woke its starter once, naming who concluded it (#1230068,
  entries 1311550–1311553).
- **One-way messages between projects:** another project's agent fact-checked with a one-way message and got its
  answer back as the other side's own message.
- **Old→new refusal:** a `remote` action with `reply: true`, as an Ultimate from before one-way messages sends it,
  posted to a running instance fails with HTTP 500 and `… takes only one-way messages: update Ultimate on <machine>,
  or send with reply: false.`, which the sender's `postAction` turns into a failed message (2026-12-01).

## Messaging

`message { to, text, steer?, wake?, images?, machine? }` returns the message id at once. Address a conversation as
`#123` or `123`, a standing agent as `@name`, or another project's @ultimate as `project:<name>` (below).

- **Who may message whom.** Agents reach the user only through their own conversation (the final answer, and `ask`),
  so `to: 'user'` is refused. A subagent may message only its parent. Self-messages, unknown conversations and the lander
  are refused; and an unknown standing name lists the valid ones.
- **Delivery.** An idle recipient wakes. A busy one gets a follow-up after its current run, or steering with
  `steer: true` (the default for @ultimate's messages and a parent's to its own subagent, as with `subagent message`). A message to a concluded conversation resumes it.
  `wake: false` places it as a note instead (below): the recipient reads it with its next input and no run starts.
- **Waiting for a finish.** To hear when another conversation next answers, an agent creates an automation on the
  `conversations.answered` event: `automation create {name, event: {name: 'conversations.answered', where:
  {conversation: 12}, once: true}}`. conversations emits the event once per run that ends with a final answer; the
  automation's cursor starts at creation, so an earlier answer never fires it, and `once` disables it after one wake.
  Its own subagent or branch needs none: their reports wake the caller anyway.
- **Answers.** A message between agents is one-way: no answer comes back from it. `reply: false` is accepted and
  changes nothing; `reply: true` is refused with an error that names the one-way way (send, end the turn, and the
  answer arrives as a message from the recipient, or as its report when the sender started it). A parent's message to its
  own subagent, or a starter's to its branch (the branch's first message included), is answered by the child's next
  final answer as its report (below). Messages to and from the user (`ask`,
  answer cards) still carry replies; a message to another project is one-way too.
- **Images.** `images` forwards images from the sender's conversation: `'latest'` takes the newest entry with images in
  the current turn and fails when there is none; an entry id names an older one. At most `maxImages`, each at most
  `maxImageBytes` (`shared/protocol.ts`). `branch` takes `images` for its first message too, and the `subagent` tool
  uses the same resolution (`lib/images.ts`).

### Notes, reports and routing

- **Notes.** A message sent with `wake: false`, a one-way message from a subagent to its parent, and a message from a
  branch to its starter (`board.started`) unless sent with `wake: true`, is a note (`delivery: 'note'`): it starts no
  run, and the recipient reads it with its next request.
- **Reports.** After each run of a branch, its final answer goes to its starter. When nothing of the branch is under
  way (run, queued input, busy subagent, pending test run, pending submission, open question to the user) it wakes
  the starter as a report; otherwise it goes as a note, since the branch will run again. Replies to direct typed user
  chat in a branch (`pi.user` with a writer `device`, including diff reviews) always go as notes so back-and-forth with
  the user never wakes the starter (the branch can still `message` its starter with `wake: true` when it must act). In
  a branch that was ever concluded (`concludedOnceIn`), card answers from the user stay notes too, so the starter
  doesn't wake to conclude it again; an input from anyone else (starter messages, non-device retries) reports as
  before. A branch that the user or
  another agent concludes (not its starter, not the lander) reports once that it was concluded and by whom, naming
  `ultimate.entries(id)`, unless its starter is concluded too.
- **Subagent reports.** A subagent's every answer goes to its parent the same way, always as a report that steers, with
  `Returned model: …` before its text; an empty or failed turn reports `Failed: …`. Every instruction or message of the
  parent that settles also reports through `subagents.settled` (or the message's own delivery): its answer under the
  route's own request id, so it arrives once either way, or its failure or a person's Stop, once per input. Nothing is reported at or before the parent's `seen` cutoff (subagents README).
- **Nothing goes back down.** The primary agent's final answer reaches no branch: it weighs in on a branch with
  `message`, which wakes or steers it.
- **Everything else wakes:** messages from anyone who is not the recipient's child or branch.

Routing cannot loop: answers go only up, to the starter.

### Waits

A conversation's wait is derived from existing records, in order: work, an open user question, a subscribed one-shot timer (the
`WaitTimers` point, which automations provides). Rows name it (`waits on <timer> · <time>`). A branch that only
reported, or @ultimate after messaging another project, waits on nothing.

## Asking the user

`ask { text, questions, images?, urgent? }` asks the user with an answer card in the caller's own conversation and is the
run's final answer; any conversation except a subagent may call it. It stores a reply-expected message to `user` and
ends the run after its tool round, even beside other calls (an `afterTools` hook returns `{ terminate: true }`). Routing
reads the ask's `text` as the run's answer (`answer.ts`), so it goes where the run's final answer goes. A codemode script
cannot call it, since a script cannot end the run. While a user message it has read is open, @ultimate's ask answers it
and stays open, so it can ask one card after another. Set `urgent: true` only when the question cannot wait (an
incident, an active blocker, or a deadline within hours): it can interrupt the user on their phone if push is enabled.

The message stays open until the user answers it: the answer card, or a typed Reply, whose input reads
`Answer to message N:` so the asker never guesses which card it answers. Dismissing it sends the sender a one-way
note. A dismissed card folds in the transcript. Opening it does not put it back in the Inbox: the user can send a
later answer to the same asker without disturbing a newer question.

**One open card per asker.** A conversation that is not a standing agent has at most one open question: its next `ask`
closes the open one in the same commit (`state: 'dismissed'`, `closed: { replacedBy }`), and the ask's result names it.
The replaced card leaves the Inbox and every count but stays answerable, so an answer the user was sending still
arrives, read as `Answer to message N, which your message M replaced:`. Standing agents keep several, since
@ultimate's cards cover different branches. When conversations are concluded, the `Concluded` reactor closes their open,
replaced and dismissed questions (`closed: { concluded: true }`) without a note, so nothing of theirs waits on the board.
A branch's question also puts an attention pointer (`board.asked`) in the conversation of the standing agent that
started it (@ultimate when a coordinator or one of its threads started it), and the answer a `board.answered` note there;
neither starts a run. While questions to the user are open (@ultimate sees every conversation's, anyone else its own),
an input is preceded by a `board.open` note listing them and pointing to the Inbox when the open set changed since that
conversation's last note, a compaction or reset moved its context head, or 24 hours passed (`board.open-noted`, per
conversation, reset on fork).

`questions` are declared by the `ask` and validated at the tool boundary (`questions.ts`): the tool refuses, naming the
question, no questions, a choice or multi with fewer than two options or repeated labels or keys, an option that is
"Something else"/"Other" (the card adds it), a scale without an ascending range of at most 10 steps, and repeated
question texts or refs. The card renders exactly what was declared; nothing is extracted from text.

### Answer card

Under the outgoing `ask` card in the asker's transcript, and under the selected item in the Inbox. One question is open
at a time; the others fold to a line with their answer (`1b drop them`) when picked. Kinds: `choice`, `multi`,
`confirm` (Yes/No), `scale` and `text`; options offer "Something else…", and an option's Markdown `preview` shows beside
it. Recommended options say "my pick" and start chosen. A note field goes after the answer lines, or alone
("Send note"). Sending locks the card and turns Send into **Undo** for 3 s; holding Send for 1 s sends at once.
Dismiss closes the message without an answer. A message without questions gets a one-line answer field.
On desktop, 1–9 or an option's letter (`y`/`n` for Yes/No, `o` for Something else) chooses, ↑/↓ moves, Enter goes to
the next question or sends, ⇧Enter sends at once, `/` focuses the note (where Enter breaks a line and ⌘Enter or
Ctrl+Enter sends), Esc clears an answer or, while Undo fills, undoes (so does `u`). Only the shown conversation's newest open card takes these keys, never a card in a layer marked
`data-receded`. What the user picked and typed lives in durable UI state by message (`ext.questions.cards`, a name kept from before) until the
card is answered, closed on conclusion or leaves the log.

**From another source.** A card shown outside its own log (the Inbox shows other Ultimate instances' questions) gets
a `MessageSource` context (`ui.solid.tsx`) around `Answers` or `MessageQuestions`: `{ key, answer(reply, keepalive?),
dismiss(), readOnly? }`. The card then sends its answer and its Dismiss through it, never this page's actions, keeps
its draft under `<key>/message:<id>` and drops that draft once the answer or dismissal goes through; the page's draft
sweep judges only its own `message:<id>` keys. With `readOnly` (why, such as `career is offline since 10:32`), Send
and Dismiss are off and the card says why. `Answers` leaves `MessageExtras` out for such a card, since its providers
read this page's data.

The answer stays with the original questions in the transcript. Open a question to inspect its options. The card
shows each sent answer, skipped questions and the note from the structured reply on the message and its delivered
`board.message` entry. With an unstructured reply it shows the text as sent. Once the board trims a card, its
loaded `ask` call and reply remain readable, not editable.

`/?conversation=<c>&message=<m>` (a notification's link) opens at that question while it is open, as
`messages:open {conversation, message}` does.

## Branches

`branch { prompt, title?, family?, isolated?, images? }` (deferred; offered to definitions that name it) forks the
caller's context up to the assistant message that called it (for @ultimate: its latest compaction summary and
everything since), isolated unless `isolated: false`, and sends the prompt as its first message (one-way; the branch
answers with its report); it returns the branch and message ids. The branch runs the `coordinator` definition on the
host agent and defaults (or `family`'s model), and its
starter is recorded in `board.started`. Model-facing text names standing senders `#12 (@ultimate)` and user replies `user`.

## Other projects' Ultimates

One @ultimate can message another project's @ultimate, on this machine or over the tailnet; nothing else crosses, and
the message is never the user's.

- **Sender:** `message {to: 'project:<name>', text, machine?}` (@ultimate only) answers with the target's message id
  once delivered. It logs the message and creates the `messages.tell` task in one commit, with a receipt by tool call,
  so a rerun of the call posts nothing new; the task posts the target's `messages.remote` action, located as codemode's
  `{ project }` reads are (`lib/remote.ts`), and settles the message `delivered` or `failed`. A crash before it settles
  posts again with the same key. `reply: true` is refused: it is one-way.
- **Target:** `remote { key, text, reply: false, from }` delivers to its own primary agent only, as `Message from
  @ultimate@<project> on <machine> (another project's Ultimate, not the user)`, naming the `message` call that
  answers it; a repeated key delivers once. `reply: true`, sent by an Ultimate from before messages were one-way, is
  refused with an error asking to update it, so its send fails at once instead of waiting.
- **Back:** nothing goes back by itself. The other side answers, if it does, with a message of its own, so two
  Ultimates never loop.

`remote` is the action another instance's HTTP call reaches. A remote sender shows as
`@ultimate@<project> on <machine>` with a globe mark.

## Document, entries and events

`Messages` (kind `board`) on the root: `{ messages: Message[]; next: number }`, the newest 300 (transcripts keep
delivered inputs). `Message` is in `api.ts`: `from` and `to` are a conversation id, `'user'` or `'remote'`; `state` is
`sent`, `delivered`, `answered`, `dismissed`, `failed` or `stopped`; `closed` says why a question closed without the user.

- `board.message`: `{ id, from, text, reply, delivery: 'steer' | 'followUp' | 'note', images?, remote? }`.
- Each post emits `board.sent` `{ message, from, to, reply, steer }` (`MessageSent`), never the text.

## Actions and service

- `settle { messageId, text, dismiss? }`: from @ultimate's conversation, answers the user's open question for them from
  what they said there (the card reads "@ultimate answered for you"), or with `dismiss` closes it, with `text` as the
  reason.
- `caller { conversation, call }` → `{ entry? }`: the entry of a nested call's codemode script.
- `answer { messageId, answers: [{ question, answer }], note? }` validates against the message's questions,
  refusing unknown or duplicate answers, and posts the user's reply to the sender in the message's own numbering
  (`1a. Topic: option`, `2a,c. Topic: a, c`, `3: text`, then `Note: …`); `answer { messageId, text }` posts `text`.
  Returns `{ id }`. Superseded cards still take an answer; a manually dismissed card requires `reopen: true`.
  Admission checks the card in the posting transaction, so concurrent answers produce exactly one reply.
- `dismiss { messageId }` marks the message `dismissed` and posts a one-way note to the sender, starting no
  run. A message that is no longer open is refused.

Browser points (`points.web.ts`): `messages.extras` (additions above a question's answer card, ShowMe's row),
`messages.wait-timers` and `messages.handoff-prompt`.

There is no user posting action: users type in a conversation or answer a card. `MessagesApi` (`api.ts`) exposes
`send`, `answer` and the rest other extensions use; this extension provides the `workspaces.branches` point.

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

## Handoff card

A coordinator branch's first input, @ultimate's brief, renders as the Handoff card (`handoff.solid.tsx`): who started it,
when, and that it starts fresh; then what its model saw at its first request: the system prompt with its estimated
tokens (the `messages.handoff-prompt` point, which `context` fills with the sections, skills and tools as of that
entry), the project memory it can read on demand, the brief in full, and the context at start (the first answer's
prompt tokens, an estimate before it).
