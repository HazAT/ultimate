Answer cards for questions to the user from @ultimate and branches. One thing asks: an agent's `ask`, a reply-expected
message to the user that carries `questions`. Its `ask { text, questions }` declares them; messages validates them at the tool
boundary (`extensions/messages/questions.ts`) and stores them on the message, and the card renders exactly what was
declared. No model reads the text, and nothing is extracted. Plain final answers never ask: the agents' instructions put
every decision in an `ask`.

```ts
type Question = {
  text: string
  kind: 'choice' | 'multi' | 'confirm' | 'text' | 'scale'
  ref?: string // the message's own number, "2"
  options?: {
    label: string
    key?: string
    detail?: string
    recommended?: boolean
    preview?: string
  }[]
  scale?: { min: number; max: number; low?: string; high?: string }
  placeholder?: string
}
```

The tool refuses, naming the question: no questions, a choice or multi with fewer than two options or repeated labels
or keys, an option that is "Something else"/"Other" (the card adds it), a scale without an ascending range of at most
10 steps, and repeated question texts or refs. Fields that do not apply to a kind are dropped, text is trimmed.
`ask` requires `questions`; a message to an agent carries none.

A question stays open until the user answers it (its card, or a Reply to that message) or dismisses it, or @ultimate
settles it for them from what they said in its chat (messages' `settle`; the card then reads "@ultimate answered for
you"). Typed input,
answers to other messages and agent messages leave it open. While it is open, messages starts each of the asker's runs
with a line listing it by its questions (see [Messages](../messages/README.md)). A conversation that is not a standing
agent keeps one open card: its next `ask` replaces the open one, which leaves the Inbox but stays answerable in the
transcript ("replaced by a newer question · you can still answer it", no Dismiss), and concluding the conversation
closes both ("closed when this conversation was concluded").

## Card

Under the outgoing `message` card in the asker's transcript, through messages’ `MessageAnswers` point. One question is
open at a time; the others fold to a line with their answer (`1b drop them`) or “not answered”, and a dot per question
shows progress. Kinds: `choice` (one option), `multi` (any), `confirm` (Yes/No), `scale` (numbered steps with end
labels) and `text` (a field); options offer “Something else…” with an inline field, and an option's Markdown `preview`
shows beside the options for the hovered or chosen one. Recommended options (@ultimate's picks, also on a branch's card) carry a “my pick” chip and
come already chosen: the card opens with them in its draft, on the first question without a pick. Under the questions,
a note field is always there: whatever it holds goes after the answer lines, or on its own (“Send note”), and never
changes a pick. Send sends what is answered (“Send 2 of 5”). Sending locks the card as it is and turns Send into
**Undo**, which fills over a 3 s window before the answer goes out; Undo keeps the picks and the note. Holding Send for
1 s fills it and sends at once, with no window; released earlier it is a plain click. With Reduce Motion the fills
advance in steps. Dismiss closes the message without an answer. Beside it, the `questions.card-actions` point
(`CardActions`) takes another extension's control: side-chat's **Talk it through**. A card in a layer marked
`data-receded` (a transcript behind a side chat's sheet) takes no keys. A message without questions gets a one-line answer
field (sent as a Reply to that message) and Dismiss. On desktop, 1–9 or an option's letter (`y`/`n` for Yes/No, `o`
for Something else) chooses, ↑/↓ moves between questions, Enter goes to the next question while one is unanswered,
and sends from the last one or once all are answered; ⇧Enter sends at once, like a held Send; `/` focuses the note field, where Enter sends and
⇧Enter breaks a line; Esc clears an answer, leaves the note field or, while Undo fills, undoes (so does `u`; Enter sends at once). The undo
window holds Escape (`holdEscape`), so it undoes before Escape can stop a run; the keys register in the page's
shortcut registry. Only the shown conversation's newest open card takes these keys; they leave alone input/textarea editing and keys pressed in another
card, on another control or in the panel, whose cards take no global keys.

What the user picked and typed on a card lives in durable UI state, by message (`ext.questions.cards`), so leaving a
surface for another, a reload or another window or device shows it again where they left it; it goes as soon as the
message settles (answered, dismissed, or settled for them by @ultimate).

## Standalone forms

Other extensions can render `QuestionForm` from `ui.solid.tsx` with their own `questions`, a unique `draftKey`, and
`previewMode` set to `markdown` or `plain`. The form keeps the picks and note in durable UI state under that key.
The accessible `label` defaults to the first question's text. Send and Enter in an answer or note field call
`onSubmit` with answered questions, each with selected labels and any typed answer, plus an optional note.
Shift+Enter inserts a newline. A successful send clears the draft and marks the form sent for that key. Use
`onDismiss` if the extension can close the form without an answer. The caller owns where the submission goes
and when to remove the form.

## Where open questions wait

The Inbox (`extensions/inbox`) lists every message that waits on the user, oldest first, and shows this card under the
selected one, so it is answered or dismissed there; the To-dos tab keeps one `Inbox · N` row that opens it. ⌘K “Show
open questions" opens the To-dos tab; meanwhile @ultimate's mark is amber, and an asking branch's row says `waits on you`.

## Actions

Both are user-only.

- `answer { messageId, answers: [{ question, answer }], note? }`, a multi answer as its list of labels, validates against the message's questions, refusing
  unknown or duplicate answers, and posts a normal user reply to the sender with `re: messageId`, one paragraph per
  answer in the message's own numbering: `1a. Topic: option` for an option, `2a,c. Topic: a, c` for several, `3: text` for typed text or a rating (`Topic: answer` when the message numbered
  nothing), then `Note: …`; with no answers the note alone is the reply. Returns `{ id }`. `answer { messageId, text }`
  posts `text` instead, for a message with or without questions. Messages admission atomically verifies that the
  original remains open, so concurrent answers produce exactly one reply; normal Messages delivery wakes the sender.
- `dismiss { messageId }` marks the message `dismissed` and posts a one-way user note to the sender with `re`, in one
  commit, returning `{ id }`. The note reaches the sender as a note: it reads it with its next input, and no run
  starts. A message that is no longer open is refused.

Messages asked before questions were declared (their cards came from a `questions.board` document, now gone) keep
the plain answer field. Retired transcript question and answer entries are hidden rather than exposing their raw JSON.
