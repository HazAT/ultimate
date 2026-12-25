# Read aloud

A button under an answer that reads it with a voice of your device. Press it again to stop.

- One answer at a time: another one takes over. Leaving the session stops it.
- Code blocks, addresses and Markdown's signs are left out.
- **Only voices on this device.** Chrome also lists voices that Google's servers speak. They would get the answer's text, so they aren't used.
- A device without a voice says so. On Linux, browsers get theirs from `speech-dispatcher`.
- It was tried with a stand-in for the browser's voice, not yet by ear.
- Everyone who can read an answer has the button. Nothing leaves the page.

The button shares the row under an answer with `ultimate.threads` and `ultimate.context` (`../shared/answer-foot.tsx`) and works without them.

**When it is off,** the button is gone.
