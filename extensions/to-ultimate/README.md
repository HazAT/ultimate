A message that starts with "@ultimate", typed in any conversation but @ultimate's own, goes to @ultimate instead of running there.

People talk to a branch and then remember something for @ultimate: another branch, a new piece of work, a question about the project. Typed in the branch, that work ran in the branch and pulled it off its task. With this extension, starting the message with "@ultimate" sends it where it belongs.

## What the user sees

- **While typing:** once the draft starts with "@ultimate" (first word, any case; "@ultimates" does not count), the prompt box turns dashed brand and the row above it says "↵ sends to @ultimate, not here". Delete the prefix to send it to the conversation as usual. It stays off in @ultimate's conversation and in side chats, and while another extension redirects the composer (side chat mode).
- **On send:** the text and any pasted images go to @ultimate as the user's own input, steering it when it is busy, as typing in its own box does. The draft clears.
- **In @ultimate's conversation:** the user's bubble with "typed in <conversation>" above it, which opens that conversation. In compact mode it stays in the thread.
- **Where it was typed:** one line, "↗ Sent to @ultimate: <first line> · open". It is display-only: that conversation's agent never reads it, so the branch stays on its task. @ultimate can pass something on with `note` or `message` when it matters.

## Action and entries

`send { key, text, images? }` (user-only, `refs.ts`), called from the conversation the user typed in, places a `to-ultimate.input` input in @ultimate's conversation with `{ from, text }` and the model text `The user typed this in #<from> and sent it to you, not to that conversation:` before the user's words, then a `to-ultimate.sent` write `{ to, text, images? }` (no model content) in the source. `key` makes a repeated call send once. It is refused from @ultimate's own conversation. Images follow the core's limits (`shared/protocol.ts`).

## Files

`server.ts` (the action), `web.solid.tsx` (composer redirect, hint, both renderers, compact thread), `entries.shared.ts` (entry tokens and the prefix test), `refs.ts` (contract), `api.ts` (wants side-chat), `test/` (the server path).
