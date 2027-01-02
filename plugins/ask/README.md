# Questions

An agent asks people with an answer card: several questions at once, the agent's own pick, pictures, a note, and a moment to undo. Everyone who may read the
chat sees the question, the answer and who gave it. What only a person can do, as typing a password, waits in their Inbox too: ["What people do themselves"](#what-people-do-themselves).

## For people

- **The card** stands in the chat and in the Inbox. "my pick" is what the agent suggests, and starts chosen. "Something else…" takes your own words. A
  note goes along with all of it. An answered card stays open with its answers; one dismissed, taken back or closed otherwise folds to a line.
- **Files and mentions:** the note, and every other field for your own words, takes what the chat's message box takes: a file pasted, dropped or picked with the paper clip, up to 500 MB, and an `@` for a person, a thing
  or a file. Without the patch large-attachments (`upstream/README.md`) the message box takes 25 MB, a card still 500 MB, but Pi Roam cuts an upload off after 5 minutes. The agent gets it as from a message, pictures shown to it.
- **Send** becomes **Undo** for 3 seconds. Hold it for a second to send at once. Closing the page changes nothing: the answer goes once the time is over.
- **Dismiss** closes it without an answer. The agent reads that with its next message. You can open the card again and still answer.
- **Several people asked:** the first answer closes it for all. Whoever wasn't asked sees who is.
- **Asked while you are hands-off:** a card for you, alone or beside others, from a chat of a project whose goal is hands-off for you, still comes to you, and that project's @ultimate is told of it. Its answer
  in your place closes it for everybody it asks, says so on the card, and comes to the agent from Questions, not in your name ([Goals](../goals/README.md)). That @ultimate itself can't ask you meanwhile: it decides.
- **Written in the chat instead:** a message to the agent from somebody who was asked closes the card, whatever it says. The agent is told to take it as the
  answer or to ask anew. In @ultimate's chat and in that of Ultimate above all projects, where several questions may be open, it is only reminded of them. A message sent just before the card
  appeared closes it too.
- **A file still on its way:** Send waits for it, also when you go elsewhere on the page, and can be taken back meanwhile. One that fails holds the answer until you try again or take it out. Loading the page anew ends an upload; what
  you typed and the files that had arrived stay.
- **Your draft** is yours alone, and is there on your other devices too. If the card closes while you type, your words stay below it to copy.
- **Keys:** 1–9 or an option's letter chooses, ↑ and ↓ move, Enter goes on or sends, Shift+Enter sends at once, `/` goes to the note, Esc clears an answer. While Undo
  fills, Esc or `u` takes the answer back. The newest open card takes them, while no field has the focus. In each field, the note too, Enter goes on or sends and Shift+Enter breaks a line, on a phone's keyboard too.
  A card whose open question wants words takes the focus as it comes, unless somebody types elsewhere or it is a phone: words typed or dictated next, and the Enter after them, answer it.

## For agents

The tool `ask`, called directly: `ask({ text, questions, images?, to? })`. It ends the run. The answer is the next message, in the name of whoever gave it.

- **Kinds:** `choice`, `multi`, `confirm`, `text`, `scale`. An option takes `detail`, `recommended` and a `preview`.
- **Markdown** shows in the card's text, a question, a detail and a preview. A label, a closed question's line and the title in the Inbox, its first sentence, are plain words.
- **`images`** are paths as given to `read` in the same conversation.
- **`to`** are people's ids. Left out, Pi Roam chooses: those with a role of their own at the place, owners only where there are none.
- **One open question per conversation:** the next takes its place, and an answer to the old one still arrives, marked as such. @ultimate and Ultimate above all projects keep several.
- **To take one back:** `tools.pi__things__workspace__withdraw({ request })`.
- **Asked twice:** where something already waits for the people a new card or to-do is for, the classifier of [the functions](../functions/README.md) is asked whether it is the same matter (`repeats`). If so, the call is refused once with what waits: the agent's own questions with their request to take back, the others with their chat's name. The same call again goes. What waits counts from the agent's own chat, but its own question where the new one replaces it, and from every chat that is no Private one and that everybody who reads the agent's chat may read: the Inbox of each person in `to`, or where it is left out, of everybody who may write in the chat. A note waits for nobody. Without a classifier model nothing is refused.
- **Main conversations only.** A subagent puts its question into its report.
- **Pi Roam's own `ask`** is refused where this one is given. The switch "Questions" under Agent tools turns this one off for a place, and Pi Roam's works again there.

## Who may do what

| | Sees question, answer and name | Answers, dismisses, has a draft |
| --- | --- | --- |
| Asked, and may write in the session | yes | yes, with files if they may upload in its chat |
| May read the session, an owner too | yes | no |
| Anybody else, other sessions' agents | no | no |

The server decides, by the rights at that moment; a right lost within the 3 seconds means no answer. One exception is Pi Roam's own: whoever was asked keeps the request in their
Inbox's History, also once their role is gone.

## What people do themselves

The tool `ask_to_do({ title, why, command?, sees?, folder?, machine?, message?, chat?, note?, to? })`, called directly. It doesn't end the run, several stand side by side, and a message in the chat closes none.

- **The card**, in the chat and in the Inbox, has in one frame what to do and why, the whole command, the machine and the folder, and what the agent will get. In the chat it folds to a line once nobody has to do it any more. **Run** opens a terminal in a tab beside the chat and runs the command in it. **Already done** and **Dismiss** close it. Without a command there is **Done**. **Done quietly** closes any of them as done without waking the agent; a small line below the keys says so. Above the keys a field takes words for the agent: they go with Dismiss or Done (Enter in the field is Done, or Already done; Shift+Enter breaks a line) (with Done quietly too, read only when the agent looks), stand in the closed card for its readers, and wait on that device, across a reload, until they are sent.
- **Nothing runs before somebody presses Run**, and it runs once: who presses first has it, everybody else sees who that is. If the machine's name or the folder is another one by then, nothing runs and the card shows the new one.
  If the server is cut off in the moment it starts, it never starts a second time by itself: where its terminal is gone, the card and the agent say that nobody knows how it ended.
- **The terminal** is a program of its own on that machine. Its tab stands below the chat, where Pi Roam's Terminals open, and is moved, resized and closed as theirs; on a phone it is a tab like theirs too. From the Inbox, Run goes to the chat.
  With the tab closed, the page reloaded or the server restarted, it goes on, and "Show terminal" in the card brings it back. Only **End it** at its foot, pressed twice, ends it. It can be looked at for 10 minutes after its end.
  Several stand in the one tab, each by its name at the top, as far as they were opened on that device.
  On a phone a line to type in stands below it, hidden as a password field until its eye is pressed, with the keys a phone lacks. The last web address it shows is a link.
- **A command written into `why` instead of `command`** gets its Run key all the same (`todo-command.ts`): a single block of a shell is taken as it stands. Where the words may ask for a command in another way, code in a line or "run" among them, [the function `command`](../functions/README.md) picks it out,
  where a model is chosen, after a classifier said it is for a terminal, where there is one; what it answers counts only where each line stands in the words as written, so it invents nothing. The agent hears which command the card runs, and where. It gets `sees: ending` where the command looks like a sign-in or a key, else `output`. Not for a note or a message for another chat.
  It runs where the agent works, also where the words name another computer: the card says where, and whoever reads it may dismiss it.
- **A message for another chat** (`message`, `chat`) shows whole in the card, with that chat's name. **Put in chat** opens the chat with the text in its message box, below what somebody had typed there; pressed again it adds no second copy.
  Nothing is sent by that press: whoever sends it there, as it is or changed, says it in their own name, so it counts as their words, also where an owner's own message is asked for.
  `chat` is `@ultimate` (the project's), `global` (the one above all projects) or a session's id. A to-do has a command or a message, not both: each is done with a press of its own.
- **It ends by itself once the message arrived:** that chat's agent took up a message of somebody who was asked, with the whole text in it, or changed with two thirds of the words the same. The agent hears that it was sent and whether it was changed, not how.
  Changed more than that, or said to the people there and not to the agent, it stays open until **Done**.
- **Who may write in both chats** is asked, nobody else; `to` with somebody who may not is refused, in the same words whether that chat is closed to them, archived or not there. Where they lose that right later, the card says so and names no chat. Those who only read the card
  aren't told the chat's name; a session's id that the agent gave stands in its call, as with every tool.
- **A note** (`note: true`) is only for people to read or do in their own time, as news or a result to look at: nothing waits for it. Its head says "A note for you" in the blue of something to read, and its one key, **Noted**, closes it without waking the agent. It counts as something to read, a blue dot, not as something that waits for you, and it makes no sound. The agent can still look how it stands; it is no more named to it with each message. A note has no command and no message for another chat.
- **The agent hears how it ended** in a message that wakes it, once, but for a note or Done quietly, which it only sees when it looks: the exit code and how long it took, ended halfway, done, sent, dismissed, nobody in 90 days. Taken back with `withdraw`, it hears nothing; a command somebody runs already goes on. Archiving the session ends it.
- **The agent can look** with `look_at_to_do({ request })`: whether it waits, runs or how it ended; of a running command since when, for how long it showed nothing new, and what its terminal shows, a full-screen program's screen too (the last 8,000 characters).
  Whether a program waits for input nobody can say for sure: the agent sees its last line and how long it is quiet. What it asked for and hasn't ended is named to it again with each message somebody writes.
- **`sees`** says what the agent gets of a command. `output`, when left out: all that the terminal shows, while it runs and the end of it with the ending; what the agent reads stands in the chat for all its readers. `ending`: how it ended alone, for a command that shows a secret itself, as a
  token or a sign-in code. Keys go to nobody but the program: what somebody types is seen only where the program shows it, so a password at a hidden prompt isn't.
- **A terminal an agent opened itself** with Pi Roam's `pi__terminals__tools__open` is another thing: its end wakes nobody, and as its command is typed into a shell that stays, Pi Roam knows no exit code of it.
- **Characters that don't show** are refused in a command, a folder, a machine's name and a message: what people read is what runs, or is sent.
- **Another machine** has to be one of the session's. One that isn't is reached with an `ssh -t` command. Not on Windows, nor where a machine keeps no terminals (Pi Roam's daemon does that).

| | Sees the card and how it ended | Done, Dismiss | Run | Reads and types in the terminal |
| --- | --- | --- | --- | --- |
| Asked, may write in the session, and may use that machine | yes | yes | yes | who pressed Run |
| Asked, may write in the session | yes | yes | no | no |
| May read the session, an owner too | yes | no | no | no |
| Anybody else, other sessions' agents | no | no | no | no |

A command is asked of Editors and up, anything else of Participants and up. The right to the machine is asked for at every read and every key.

**A plugin's server code** asks for a command too (`ToDos` in `contract.server.ts`), as [an automation](../automations/README.md) does whose sign-in is gone, or leaves a note, as [the watchdog](../crew/README.md#the-watchdog) does. Its card stands in the Inbox alone, no agent gets anything of it, and the card says so.

**A plugin's page** puts words into a chat's box as **Put in chat** does, with `useHandOver` from `contract.web.ts`: the status bar's **Update with Ultimate…** does.

**What `ending` promises, and what it doesn't.** The server gives the agent no way to that terminal, its tools for terminals don't know it, and we store nothing it shows: that is in the server's memory and with the program that keeps it, until 10 minutes after
the end. That keeps secrets out of chats and models. It is no wall: an agent with a shell on that machine runs as the same user there, and what the command itself writes into a file, the agent can read.

## How it works

The question is a request of Pi Roam's, so the Inbox, whom it reaches and "the first answer counts" are Pi Roam's. The card reads this plugin's own table. The 3 seconds run on the
server, not in the page. A command is Pi Roam's request too, but who was first is this plugin's table (`todo-store.ts`). Pictures aren't copied: the card shows them from where `read` put them in the conversation.

The terminals' tab (`todo-shown.tsx`) is a side part of our own, not an entry in Pi Roam's Terminals: those belong to the session, so all its readers and its agents' tools look into them, a command there is typed into a shell that stays, and no plugin can add one.
Pi Roam gives a side part that opens below the chat a place of its own each time: with its Terminals open too, the two stand one above the other until somebody drags one tab to the other.

A file goes up through Pi Roam's own upload parts (`uploads.tsx`), so by the rights and into the folder of the asking session's message box, from the Inbox too; whoever can't upload there has no paper clip. In the draft and the answer it is a mention:
`@name` in the words, and beside them what it names (`said.ts`). Pi Roam's `Composer` isn't used: it hands its text to nobody before it is sent. The fields stand on Elanor's, which that one is made of (`field.tsx`, `mention-list.tsx`).
An answer that mentions something goes to the agent as a message of whoever answered (`answer.ts`), so it stands in the chat as one, not as the quiet line other answers leave: only there Pi Roam reads mentions for the agent, and keeps what it
read from the chat's other readers. As with any message, a Stop before a busy agent has taken it gives its words back to their writer's message box.

## Limits

- A question ends after 90 days, the longest Pi Roam allows.
- The card's fields take no dictation, no prompt templates, and don't mark a mention the agent may not read: the agent says so.
- Taking a file out, dismissing the card or somebody else's answer deletes nothing: a file that had arrived stays in the session's uploads folder, as with a message never sent.
- Every card has at least one question.
- A message for another chat is noticed only where Questions are on in that chat; else **Done** ends it. It waits in the message box of the device it was put in on.

## When it is off

Agents ask with Pi Roam's own question, and have no way to ask for something to be done. Cards already in a chat are gone from it. A command that runs goes on, and is followed again once the plugin is back.
