# Questions

An agent asks people with an answer card: several questions at once, the agent's own pick, pictures, a note, and a moment to undo. Everyone who may read the
chat sees the question, the answer and who gave it.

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

## How it works

The question is a request of Pi Roam's, so the Inbox, whom it reaches and "the first answer counts" are Pi Roam's. The card reads this plugin's own table. The 3 seconds run on the
server, not in the page. Pictures aren't copied: the card shows them from where `read` put them in the conversation.

## Limits

- A question ends after 90 days, the longest Pi Roam allows.
- The card's fields take no attachments and no dictation.
- Every card has at least one question.

## When it is off

Agents ask with Pi Roam's own question. Cards already in a chat are gone from it.
