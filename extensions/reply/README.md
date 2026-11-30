Reply: a reply button on each message of the shown conversation quotes it in your next message, messenger style.

## How it works

- **Reply** (the arrow after a message's other actions) opens a pill above the composer: "Replying to <author>" and a
  one-line excerpt. Tapping the pill shows the message; its × cancels the reply and leaves the draft as it is. Escape
  does not cancel it: Escape already stops a running turn while you type.
- **Sending** puts the message's reference (the `MessageReference` text the link button copies, from `codemode`) and a
  blank line before what you typed, through the core's `ComposerPrefix` point, so the agent can read the exact
  message. The pill closes once the send is accepted; a refused send keeps it.
- **In the transcript** a sent message that starts with such a reference shows a compact quote of the original above
  its bubble, and the bubble shows only what you typed. Tapping the quote shows the original, switching conversation
  when it is another one's.
- **State:** the open reply is kept per conversation in durable UI state (`ext.reply.<conversation>`), so it survives
  a reload and follows you to another device, like the draft.
- A side chat's redirected composer neither shows the pill nor sends the reference.
