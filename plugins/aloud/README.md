# Read aloud

A key under an answer that reads it aloud again, in your voice of voice mode ([badlogic.voice](https://github.com/badlogic/pi-roam-voice)): the voice, speed and language of Your settings → Voice. Press it again to stop.

- **It shows where voice mode can read:** voice mode is installed, its speech server is ready (set up on this machine, or reached on another one), you may send to the chat's agent, and your voice mode is off in that chat; voice mode reads its answers itself while it is on. Elsewhere there is no key.
- One answer at a time: another one takes over. Leaving the chat stops it. While it reads, the key stays in the row without the mouse on it.
- Code blocks, tables and Markdown's signs are left out, a link is read by its words and a bare address as "a link", as voice mode reads streamed answers.
- What failed stays in the key's label until the next press.

## How it works

The page asks voice mode for the address of your voice room in that chat (`VoiceService.roomUrl`, which voice mode gives only to who may send to the agent), and has the room say the answer piece by piece, in pieces of whole sentences. Voice mode's server passes it on to its speech server; the answer goes nowhere else. The key plays what comes back with the browser's audio.

`voice-mode.ts` is a copy of the parts of voice mode's contract it uses, word for word (MIT, Mario Zechner): its package isn't on npm, and it builds on a newer Pi Roam than ours. When voice mode changes one of them, the copy no longer binds, and the key is gone until it follows.

The key shares the row under an answer with `ultimate.threads` and `ultimate.context` (`../shared/answer-foot.tsx`) and works without them.

**When it is off,** the key is gone.
