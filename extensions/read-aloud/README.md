Read aloud: the page's one speech player, and a speaker on each agent message's action row that plays the whole answer,
lightly rewritten for listening.

## How it works

- **The player** (`speech.web.ts`, `voice.solid.tsx`) is one per page and keyed by source: `load(key, …)` stops whatever
  plays (loading the same key again only replaces its queue, so a seek keeps its `idle()` waiters), and sentences pushed for another key are ignored. It plays sentence by sentence, also while a reply still
  streams, keeps a word clock, learns how fast each speed really speaks, waits until idle, steps by sentence or
  paragraph. A source can pass a `hold` function: while it returns true, the next sentence waits for that source to
  resume playback. ShowMe uses the same player through `ui.solid.tsx`.
- **The voices:** the browser's `speechSynthesis`; OpenAI's Realtime `gpt-realtime-2.1-mini` (`openai-voice.ts`), with
  the `OPENAI_API_KEY` secret or an API key Pi's `openai` provider holds; or Gemini's `gemini-3.8-flash-tts`
  (`gemini-voice.ts`), one request per clause with the `GEMINI_API_KEY` secret. Both server voices go through the
  `speak` action, which picks the provider by voice name (OpenAI's are lowercase, Gemini's capitalised). They fetch
  each sentence clause by clause and the next sentence while one plays; Gemini makes audio at about real-time speed,
  so it keeps up to three clause requests in flight across the sentence playing and the next one, with a deadline
  that grows with the clause (OpenAI fetches one after another within 20 s). Stopping aborts every request in flight.
  Other extensions can `want(ReadAloudApi)` (`api.ts`) and call `speak(text, voice, signal)` with either provider's
  voice for 24 kHz mono PCM16 (`undefined` without that provider's key). The action wraps the PCM in WAV for the
  player. For browser speech, `speakSystem(text)` (`ui.solid.tsx`) queues the default system voice without cancelling
  speech already playing, and resolves on end or error. The narrator uses both contracts.
- **Speech settings** apply to the page's player: voice (System, OpenAI or Gemini; OpenAI by default
  when a key is set, else the system voice), the OpenAI voice (cedar by default), the Gemini voice (Charon by default)
  and the speed (1.1× by default), in UI state `ext.read-aloud.voice`, `ext.read-aloud.openai-voice`,
  `ext.read-aloud.gemini-voice` and `ext.read-aloud.rate`. Click the playback speed to open the controls
  (`SpeechOptions`, `options.solid.tsx`).
- **The button** sits in the hover action row of agent answers and message cards (`messageActions`), between Go back
  and Copy reference; user messages get none. While its message plays it turns into pause.
- **The rewrite** keeps the full text: every sentence and point, in order. The summary model (`summaryModel`, see
  `docs/settings.md`) only drops what does not work heard (code blocks, paths, URLs, shas, `#123` ids, Markdown and
  table marks) and turns list bullets into sentences. Without a summary model, or when its answer is cut off, empty or
  far shorter than the text, `plainSpeech` in `text.shared.ts` strips the text instead. The `prepare` action
  (`{ text, section }`) splits the message into sections, a short first one so audio starts quickly, and returns one
  rewritten section; the speaker streams each section's sentences into the player as it arrives. The last 200
  sections are cached in memory, so a replay is quick; a restart clears it.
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
