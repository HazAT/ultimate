# Unread

What is meant for you stands out, and each chat shows where what is new for you begins.

## For people

- **A blue dot** at the end of a row in the sidebar is an answer you haven't read. If an agent marked it as meant for you, the row also says why, in the agent's words. It asks nothing of you.
- **A number**, in the colour of whoever asks (amber in the Inbox, at a folded group and for a goal), is what waits for your answer or your doing: questions you can answer, until they are answered or dismissed, what an agent asked you to do, and an open goal (`ultimate.goals`) that needs you.
- **Where the rows are out of sight,** at a folded project or group and, on a phone, on the button that opens the sidebar, the dot stands for marked answers alone; on that button the number takes its place. A tab has the number and no dot.
- **The hover text** and a screen reader say which of the two it is, and how many.
- **The "New" line** stands above the first thing that came after the last answer you had seen. Once you left with everything seen, it is gone.
- **A chat with something marked for you opens at that line,** any other at its end.
- **The key to what waits for you** stands at the start of the row above the message box, while that is further up than what you see: "Question" with
  how many wait, in the colour of their number in the sidebar, for a question, a to-do or a landing waiting for your answer; else "Unread" for an answer
  marked for you; else "New" for the "New" line. A press glides there, loading what the chat hasn't yet, and outlines it for a moment. Several waiting, it
  goes to the oldest; once that is answered, to the next. What you reached, by the key or by scrolling it into sight, it doesn't show
  again in that chat on that device: only something that comes later brings it back. A question you haven't answered or dismissed
  brings it back when you open the chat again.
- **Seen** is a marked answer once its end was on your screen for a moment, on any device.
- **Mark as read yourself:** the tick beside a reason does it for that chat. "Mark as read" in a row's ⋯ menu, there while the row has something new for you, does it for that chat and notes its agents' notes in your Inbox. **Shift+Esc**, or "Mark everything as read" in the search, does it for everything in every project, for the news of automations and for agents' notes in your Inbox, after a question you can switch
  off; Enter confirms it. Questions stay until they are answered or dismissed.
- **The Inbox** has news of [automations](../automations/README.md), with a blue dot each, beside what waits for you.

## For agents

The tool `mark_for_people({ reason, to? })`, called directly, for @ultimate, Ultimate above the projects and branches, in their main conversation.

- **It is for what they should read.** What they have to answer is a question (`ask`), what they have to do is `ask_to_do`: both count as waiting for them.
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
[`ultimate.shell`](../shell/README.md) draws the dots, the numbers and the reasons.

## Limits

The line and the jump to it go by Pi Roam's attributes `data-row-key`, `data-transcript`, `data-transcript-user`, `data-transcript-scroller` and `data-coding-session`. If an update renames them, the line is missing or a chat opens at its end.
The key goes by those, `data-scroll-anchor`, Pi Roam's address of an entry (`~c/<conversation>/~entry/<n>`) and the tool results of `ultimate.ask`: if they change, the key stays away or brings you only near the card.

## When it is off

Only questions are counted, and the key above the message box goes only to them. There is no "New" line, and every chat opens at its end.
