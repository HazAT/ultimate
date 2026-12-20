Read aloud: the page's one speech player, and a speaker on each agent message's action row that plays the whole answer,
lightly rewritten for listening.

## How it works

- **The player** (`speech.web.ts`, `voice.solid.tsx`) is one per page and keyed by source: `load(key, …)` stops whatever
  plays (loading the same key again only replaces its queue, so a seek keeps its `idle()` waiters), and sentences pushed for another key are ignored. It plays sentence by sentence, also while a reply still
  streams, keeps a word clock, learns how fast each speed really speaks, waits until idle, steps by sentence or
  paragraph. A source can pass a `hold` function: while it returns true, the next sentence waits for that source to
  resume playback. ShowMe uses the same player through `ui.solid.tsx`.
- **The voices** come from the `speech` extension: the browser's `speechSynthesis` (System) or any registered
  provider (`openai-voice`, `gemini-voice`, or your own; see `extensions/speech/README.md`). The player fetches each
  sentence clause by clause through speech's `speak` action and the next sentence while one plays, up to the
  provider's `slots` at once; stopping aborts every request in flight. A chosen provider that is off, missing or not
  ready plays in the System voice, never another provider. For browser speech, `speakSystem(text)` (`ui.solid.tsx`)
  queues the default system voice without cancelling speech already playing, and resolves on end or error.
- **Speech settings** apply to the page's player: the voice is speech's one chosen voice (System, or a provider and
  its voice), shared with the narrator and server callers, and the speed (1.1× by default) is `ext.read-aloud.rate`.
  Click the playback speed to open the controls (`SpeechOptions`, `options.solid.tsx`).
- **The button** sits in the hover action row of agent answers and message cards (`messageActions`), between Go back
  and Copy reference; user messages get none. While its message plays it turns into pause.
- **The rewrite** keeps the full text: every sentence and point, in order. The summary model (`summaryModel`, see
  `docs/settings.md`) only drops what does not work heard (code blocks, paths, URLs, shas, `#123` ids, Markdown and
  table marks) and turns list bullets into sentences. Without a summary model, or when its answer is cut off, empty or
  far shorter than the text, `plainSpeech` in `text.shared.ts` strips the text instead. The `prepare` action
  (`{ text, section, plain? }`) splits the message into sections, a short first one so audio starts quickly, and returns one
  rewritten section; the speaker streams each section's sentences into the player as it arrives. The last 200
  sections are cached in memory, so a replay is quick; a restart clears it. With a `local` provider's voice, or a
  chosen provider that is off or still loading, the player passes `plain` and the text is only stripped on this machine.
- **The highlight** (`highlight.web.ts`, `useSpokenText` in `ui.solid.tsx`) marks the part being spoken with the
  CSS Custom Highlight API: no wrappers in the message's DOM. The rewrite changes the words, so each spoken sentence
  maps back to the `prepare` section it came from. The highlight finds each section by its letters and digits, ignoring
  Markdown marks, link URLs and list bullets, and finds it again when the DOM changes. Code blocks, tool calls and anything
  `not-prose` are skipped. Clicking a section seeks there only while the player holds that message. The speaker prepares
  from that section if it hasn't been read yet.
- **The playback bar** (`bar.solid.tsx`) above the main composer shows the status, paragraph, sentence, time left
  and speed, with controls to skip by paragraph or sentence, pause and stop. Click the status to open and scroll to
  the message being read. A redirected composer hides the bar. Skips stay off after a failure (Resume retries).
  Playback continues when you switch conversations. On phones the Media Session API gives lock-screen pause and stop.
