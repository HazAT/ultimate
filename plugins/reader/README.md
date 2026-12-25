# Reader mode

On a phone, a button that hides everything but the conversation, and one that brings it back.

It works on Pi Roam as it is, and with Ultimate's look on. `ultimate.` in the plugin's name (`ultimate.reader`) only says who
publishes it.

## For people

- **The book button** stands in the message box of a conversation, a helper's too; above it without `ultimate.transcript`, and where you may only read. It hides the title bar, the tabs, the message
  box and whatever else stands around the conversation.
- **× at the bottom right** brings all of it back. So does the phone's Back, and so does loading the page again.
- **Nothing is lost:** an unsent message, the open tab and your place in the text stay. If you were at the end, new text stays in view.
- **Hide steps** also hides the lines for what the agent did between its texts, once it is done with them. This device remembers it.
- **What needs you still shows,** at the bottom left: "Question for you" and "Run failed", which take you there, and "Offline". The
  message box comes back by itself when it has a warning or an error.

It is your view on this device. Nobody else and no agent notices it. On a desktop there is no button.

## How it works

Nothing is taken off the page: CSS hides what stands beside the way down to the conversation, whichever plugin drew it. Reader mode
is a sheet to Pi Roam's history, which is why Back leaves it.

## Limits

- Pi Roam has no extension point for this, so it goes by attributes of Pi Roam's page: `data-transcript`,
  `data-transcript-scroller`, `data-transcript-to-end`, `data-transcript-working`, `data-row-key`, `data-scroll-anchor`,
  `data-restoring`, `data-reversed`, `data-frame`, `data-main-foot`, `data-coding-here`, `data-coding-strip-body`,
  `data-subagents-bar` and `data-notice`. It also knows `data-ultimate-run`. If an update renames `data-transcript`, there is no
  button and nothing hides. With another one renamed, a place, a button's position or "Hide steps" can be off.
- "Hide steps" follows Pi Roam's default level of detail. With more detail chosen in your preferences, some steps stay.
- Tried in Chromium at the size of a phone, not yet in Safari.

## When it is off

The page is Pi Roam's own again.
