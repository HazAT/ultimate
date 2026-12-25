# Unread

What is meant for you stands out, and each chat shows where what is new for you begins.

## For people

- **An amber number** in the sidebar, on a tab, at a folded project and, on a phone, on the button that opens the sidebar. It counts:
  - **Questions** you can answer, until they are answered or dismissed.
  - **Answers an agent marked as meant for you,** until you have seen them. The row says why, in the agent's words.
  - **An open goal** (`ultimate.goals`) that waits for you.
- **Any other new answer** has a small purple dot.
- **The "New" line** stands above the first thing that came after the last answer you had seen. Once you left with everything seen, it is gone.
- **A chat with something marked for you opens at that line,** any other at its end.
- **Seen** is a marked answer once its end was on your screen for a moment, on any device.
- **Mark as read yourself:** the tick beside a reason does it for that chat. **Shift+Esc**, or "Mark everything as read" in the search, does it for everything in every project, after a question you can switch
  off. Questions stay until they are answered or dismissed.

## For agents

The tool `mark_for_people({ reason, to? })`, called directly, for @ultimate, Ultimate above the projects and branches, in their main conversation.

- **It marks the next final answer** and sends nothing itself: call it first, then write the answer.
- **`reason`** has at most 80 characters.
- **`to`** are people's ids. Left out: everybody who may write in the session.
- Another call before that answer replaces the first. If the run ends in a question or is stopped, the mark is dropped; after a failed run it waits for the next answer.
- The switch "Unread" under Agent tools takes the tool away for a place.

## Who may do what

- **A mark is each reader's own.** The server gives a page only those of the person signed in, in chats they may read at that moment. Nobody clears a mark for anybody else.
- For somebody who may not read the chat nothing can be marked: the tool refuses.
- Everybody who may read the chat sees that an answer was marked, why and for whom.
- A mark is kept until seen. One older than 30 days goes when the next one is made.

## How it works

The server waits for the first final answer after the call, also across a restart. Pi Roam's own read mark isn't used for "seen", as it passes over all that stands above the newest answer shown.
[`ultimate.shell`](../shell/README.md) draws the numbers and reasons.

## Limits

The line and the jump to it go by Pi Roam's attributes `data-row-key`, `data-transcript`, `data-transcript-user`, `data-transcript-scroller` and `data-coding-session`. If an update renames them, the line is missing or a chat opens at its end.

## When it is off

Only questions are counted, there is no "New" line, and every chat opens at its end.
