# Questions

An agent asks people with an answer card: several questions at once, the agent's own pick, pictures, a note, and a moment to undo. Everyone who may read the
chat sees the question, the answer and who gave it. What only a person can do, as typing a password, waits in their Inbox too: ["What people do themselves"](#what-people-do-themselves).

## For people

- **The card** stands in the chat and in the Inbox. "my pick" is what the agent suggests, and starts chosen. "Something else…" takes your own words. A
  note goes along with all of it. An answered card folds to a line.
- **Send** becomes **Undo** for 3 seconds. Hold it for a second to send at once. Closing the page changes nothing: the answer goes once the time is over.
- **Dismiss** closes it without an answer. The agent reads that with its next message. You can open the card again and still answer.
- **Several people asked:** the first answer closes it for all. Whoever wasn't asked sees who is.
- **Written in the chat instead:** a message to the agent from somebody who was asked closes the card, whatever it says. The agent is told to take it as the
  answer or to ask anew. In @ultimate's chat, where several questions may be open, it is only reminded of them. A message sent just before the card
  appeared closes it too.
- **Your draft** is yours alone, and is there on your other devices too. If the card closes while you type, your words stay below it to copy.
- **Keys:** 1–9 or an option's letter chooses, ↑ and ↓ move, Enter goes on or sends, Shift+Enter sends at once, `/` goes to the note, Esc clears an answer. While Undo
  fills, Esc or `u` takes the answer back. The newest open card takes them, while no field has the focus. In the note, Enter breaks a line and Ctrl or ⌘ with Enter sends.

## For agents

The tool `ask`, called directly: `ask({ text, questions, images?, to? })`. It ends the run. The answer is the next message, in the name of whoever gave it.

- **Kinds:** `choice`, `multi`, `confirm`, `text`, `scale`. An option takes `detail`, `recommended` and a `preview`.
- **Markdown** shows in the card's text, a question, a detail and a preview. A label, a closed question's line and the title in the Inbox, its first sentence, are plain words.
- **`images`** are paths as given to `read` in the same conversation.
- **`to`** are people's ids. Left out, Pi Roam chooses: those with a role of their own at the place, owners only where there are none.
- **One open question per conversation:** the next takes its place, and an answer to the old one still arrives, marked as such. @ultimate keeps several.
- **To take one back:** `tools.pi__things__workspace__withdraw({ request })`.
- **Main conversations only.** A subagent puts its question into its report.
- **Pi Roam's own `ask`** is refused where this one is given. The switch "Questions" under Agent tools turns this one off for a place, and Pi Roam's works again there.

## Who may do what

| | Sees question, answer and name | Answers, dismisses, has a draft |
| --- | --- | --- |
| Asked, and may write in the session | yes | yes |
| May read the session, an owner too | yes | no |
| Anybody else, other sessions' agents | no | no |

The server decides, by the rights at that moment; a right lost within the 3 seconds means no answer. One exception is Pi Roam's own: whoever was asked keeps the request in their
Inbox's History, also once their role is gone.

## What people do themselves

The tool `ask_to_do({ title, why, command?, sees?, folder?, machine?, to? })`, called directly. It doesn't end the run, several stand side by side, and a message in the chat closes none.

- **The card**, in the chat and in the Inbox, has in one frame what to do and why, the whole command, the machine and the folder, and what the agent will get. In the chat it folds to a line once nobody has to do it any more. **Run** opens a terminal over the page and runs the command in it. **Already done** and **Dismiss** close it. Without a command there is **Done**.
- **Nothing runs before somebody presses Run**, and it runs once: who presses first has it, everybody else sees who that is. If the machine's name or the folder is another one by then, nothing runs and the card shows the new one.
  If the server is cut off in the moment it starts, it never starts a second time by itself: where its terminal is gone, the card and the agent say that nobody knows how it ended.
- **The terminal** is a program of its own on that machine. Hidden, reloaded, or with the server restarted, it goes on, and "Show terminal" in the card brings it back. It can be looked at for 10 minutes after its end.
  On a phone a line to type in stands below it, hidden as a password field until its eye is pressed, with the keys a phone lacks. The last web address it shows is a link.
- **The agent hears how it ended** in a message that wakes it, once: the exit code and how long it took, ended halfway, done, dismissed, nobody in 90 days. Taken back with `withdraw`, it hears nothing; a command somebody runs already goes on. Archiving the session ends it.
- **The agent can look** with `look_at_to_do({ request })`: whether it waits, runs or how it ended; of a running command since when, for how long it showed nothing new, and what its terminal shows, a full-screen program's screen too (the last 8,000 characters).
  Whether a program waits for input nobody can say for sure: the agent sees its last line and how long it is quiet. What it asked for and hasn't ended is named to it again with each message somebody writes.
- **`sees`** says what the agent gets of a command. `output`, when left out: all that the terminal shows, while it runs and the end of it with the ending; what the agent reads stands in the chat for all its readers. `ending`: how it ended alone, for a command that shows a secret itself, as a
  token or a sign-in code. Keys go to nobody but the program: what somebody types is seen only where the program shows it, so a password at a hidden prompt isn't.
- **A terminal an agent opened itself** with Pi Roam's `pi__terminals__tools__open` is another thing: its end wakes nobody, and as its command is typed into a shell that stays, Pi Roam knows no exit code of it.
- **Characters that don't show** are refused in a command, a folder and a machine's name: what people read is what runs.
- **Another machine** has to be one of the session's. One that isn't is reached with an `ssh -t` command. Not on Windows, nor where a machine keeps no terminals (Pi Roam's daemon does that).

| | Sees the card and how it ended | Done, Dismiss | Run | Reads and types in the terminal |
| --- | --- | --- | --- | --- |
| Asked, may write in the session, and may use that machine | yes | yes | yes | who pressed Run |
| Asked, may write in the session | yes | yes | no | no |
| May read the session, an owner too | yes | no | no | no |
| Anybody else, other sessions' agents | no | no | no | no |

A command is asked of Editors and up, anything else of Participants and up. The right to the machine is asked for at every read and every key.

**What `ending` promises, and what it doesn't.** The server gives the agent no way to that terminal, its tools for terminals don't know it, and we store nothing it shows: that is in the server's memory and with the program that keeps it, until 10 minutes after
the end. That keeps secrets out of chats and models. It is no wall: an agent with a shell on that machine runs as the same user there, and what the command itself writes into a file, the agent can read.

## How it works

The question is a request of Pi Roam's, so the Inbox, whom it reaches and "the first answer counts" are Pi Roam's. The card reads this plugin's own table. The 3 seconds run on the
server, not in the page. A command is Pi Roam's request too, but who was first is this plugin's table (`todo-store.ts`). Pictures aren't copied: the card shows them from where `read` put them in the conversation.

## Limits

- A question ends after 90 days, the longest Pi Roam allows.
- The card's fields take no attachments and no dictation.
- Every card has at least one question.

## When it is off

Agents ask with Pi Roam's own question, and have no way to ask for something to be done. Cards already in a chat are gone from it. A command that runs goes on, and is followed again once the plugin is back.
