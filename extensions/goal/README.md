Goals: one ledger per conversation of what done means, the work toward it and the decisions taken on the way. A coordinator keeps its feature as its goal; @ultimate's goal with `handsOff` is hands-off mode, where it decides in the user's place while they are away and leaves a report.

## The goal

The `goal` document (`refs.ts`) lives on each conversation: `{ next, goals }`, oldest first, at most one open. It is `fork: 'initial'`, so a branch starts without its parent's goal. A goal holds:

- `text`: what to reach, in the words of whoever started it;
- `criteria`: binary criteria of done, each `open`, `met` or `blocked` after 3 failed tries;
- `tasks`: units of work, each `todo`, `in_progress`, `done`, `blocked` or `canceled`, with an optional description, verdict and `child`, the conversation working on it (a child linked by a second task moves to it);
- `decisions`: what would have been asked, what was picked and why, with the conversation it was for and screenshots it judged;
- `handsOff`, and while it is on, `reminder` and `waiting`.

Any agent keeps its own goal with the `goal` tool: `start {text, criteria?}`, `criteria`, `task`, `decide`, `met`, `failed`, `finish`. `show {conversation?}` reads a conversation's open goal, from a child the nearest owner's, so workers read their coordinator's goal without editing it. The tool returns the goal as an object, so a script reads and extends it.

While a goal is open, the input that starts a run carries a hidden `goal.note` (the goal, its criteria and tasks, and what to do with them) when it would read differently from the last one or the context restarted since (a compaction or reset, also one queued to land with the input; `goal.noted` keeps the last note's text and context head). The note is never a system-prompt section, so the prompt cache holds.

## Hands-off

1. The user opens ⌘K **Go hands-off…** and writes the goal in their own words, or presses **Start this goal** on a goal @ultimate proposed with `goal {action: 'propose', text}`, after editing it if they like; @ultimate can also start one itself with the `start` action. `start` opens a goal with `handsOff` on @ultimate's conversation and submits a `goal.started` input to it (request id `goal.started:N`, a follow-up when busy).
2. Its note tells @ultimate to decide what it would ask the user, record each decision with `decide`, and keep going; force pushes stay the user's.
3. **Goal reminder.** A built-in "Goal reminder · goal N" automation (key `goal-reminder-N`) wakes @ultimate `every 30m`, kept in line in the same commit as every change through `AutomationsApi.ensure`: on while the goal runs, paused while `pause {reason}` waits on the user (until `resume`), removed once it ends. On a fire the note adds what to check: the goal's branches, the lander queue, reactor lag and watchdog cards.
4. The goal ends when @ultimate finishes it or the user presses **End hands-off** (`end`, which @ultimate can call too). Either way a `goal.report` card is written into @ultimate's conversation (`goal.report:N`), and from then on it asks the user as usual.

## UI

- One pill leads the `composer.top` row while the shown conversation has an open goal: `Goal N · met/total · text`, or `Hands-off` for a hands-off goal. It opens a popover with the goal, its criteria, its tasks (each linking its conversation), the latest decisions and, when hands-off, links to @ultimate and End hands-off.
- `goal.started`: the goal in the user's words, its criteria, the latest three decisions, the reminder's state and **End hands-off**; once ended, it points to the report.
- `goal.report`: the outcome, the summary, the criteria and every decision with its time, its conversation, what was picked and why, and any screenshots.
- `goal {action: 'propose'}`: the proposed goal in an editable field and **Start this goal**, disabled while @ultimate has a goal open.
- Other `goal` calls render as a compact card naming the action.

## Actions

- `start { text, proposal? }` → @ultimate's new hands-off goal; `proposal` is the id of the proposal's tool call.
- `end` → the ended hands-off goal.
- `images { goal, entry }` → the images of a decision's screenshot entry, on the calling conversation's goal.
