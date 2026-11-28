Dictation: a mic button in every prompt box records speech and puts its transcript into that box at the cursor, unsent.

## How it works

- **Click the mic to start or stop.** On touch or pen, hold the mic or tap to toggle, depending on the Talk mode.
  While recording the button becomes Cancel, an elapsed clock and Stop, and the box's bottom hairline shows the
  live voice level. Stop transcribes and inserts at the cursor with spaces as needed, never sending on its own.
  Escape cancels, ahead of any shortcut (`holdEscape`), and a held Escape cancels nothing more. Recordings stop
  themselves after 5 minutes.
- **Talk shortcut** (Ctrl/⌘+Shift+Space by default) goes to the focused prompt box. With none focused, it talks to
  Side chat if enabled; otherwise it focuses the main composer and dictates there. It registers in the page's shortcut
  registry; hold-to-talk alone also listens for the key's release on `window`. The cog next to any mic changes
  the page-wide shortcut (refusing a chord a command already uses, and naming that command), Hold/Tap mode (Tap by default) and **Sound cues** (on by default): a soft rising
  tone when recording starts and a falling one when it stops. The tones live in `lib/cues.web.ts`; Side chat plays the same
  ones under its own Sound cues switch. It also provides the SDK's `DictationShortcut` point (gesture `tap`, keys
  `Ctrl+Shift+Space`), which the main composer's placeholder names; a phone names only the gesture. The three live in
  the user's settings (`~/.ultimate/settings.json`, `"dictation": { "talk", "shortcut", "cues" }`, besides `command` below), so every project on
  the machine shares them; the `settings` action reads them with the defaults filled in and `setSettings` writes a change.
- **Recording** uses `MediaRecorder`: `audio/webm` (Opus) in Chrome and Firefox, `audio/mp4` in Safari, including the
  installed iOS home-screen app. The page shares one microphone across prompt boxes and Side chat. It releases the
  microphone after each recording unless a side chat is active. The microphone needs a secure page: the tailnet
  URL or localhost.
- **Transcription** is the `transcribe` action (`{ audio: base64, mimeType }` → `{ text }`), which posts the audio to
  OpenAI's documented `https://api.openai.com/v1/audio/transcriptions` with `gpt-4o-mini-transcribe`
  (`openaiTranscribe` in `lib/openai.ts` is the one place that knows the endpoint). Recordings up to 8 MB are accepted.
  `transcribe` in `lib/transcribe.ts` picks the transcriber for both this action and Side chat's voice turns.
- **Local transcriber:** with `"dictation": { "command": "my-transcriber --flag" }` in `~/.ultimate/settings.json`,
  every transcription writes the recording to a temp file and runs `sh -c '<command> "$1"'` with its path as the
  last argument, so the path is quoted and the command can carry flags or quotes of its own. The trimmed stdout is the
  transcript. The file keeps the browser's format (`recording.webm` with Opus, `recording.mp4` from Safari) and is
  never converted: the command reads what it gets. It runs on the machine hosting Ultimate, not the one with the
  microphone, and its temp folder is removed afterwards. A non-zero exit (with its stderr), empty output or 120 s
  without an answer fails the take with that reason; there is no fallback to OpenAI, and no key is needed. The cog's
  hint points the user at @ultimate to set it up. Status and errors say "local" without repeating the command.
- **Stream words (beta):** a switch in the cog, off by default (`"dictation": { "streaming": true }`). While
  recording, an AudioWorklet on the meter's audio graph hands raw samples to a pause detector (`segmenter.web.ts`):
  after `pauseMs` of silence (700 by default, set only in the file) following at least 0.5 s of voice, the samples
  since the last cut become a 16 kHz WAV, sent with the take's id and its index to the `segment` action. The
  `MediaRecorder` keeps recording the whole take as before. The words heard so far show in segment order
  (`stream.web.ts`, a pure reducer, so a slow segment still lands at its spot) as muted text after the draft, with a
  small spinner while a segment or the final pass is out. They are drawn over the box (the Dictation point's
  `preview`) and never enter the draft, so nothing that reads or sends the draft sees them. On stop the whole take is
  transcribed once more and inserted at the cursor exactly as without streaming, and the preview goes. Typing in a
  prompt box's text while it records stops the take as Stop does, with the stop cue. A sink (Side chat) shows the
  preview while recording and clears it at stop, since its turn carries the full transcript; typing there does not stop
  the take, because stopping a Side chat take sends a voice turn. A take belongs to the sink that started it, so a box
  that switches sinks mid-take (Tab between the composer and Side chat) drops its preview and segment work. Each segment is a durable `dictation.segment` effect keyed by take and index in the
  `dictation.segments` document: a repeat (a retry after a dropped connection, a reload or a host restart) returns the
  stored text or waits for the running one. That is one committed result per key, not one transcriber run: an attempt
  cut off by a restart, or one that failed, runs again. Silence answers `''`. Segment audio waits in
  `<home>/dictation/<take>/` only until its segment settles: settling queues a durable removal task, and opening the
  host removes any left behind except inputs of segments still running; the document forgets a take an hour after it
  started once none of its segments runs. It works with a local command or OpenAI (which then bills each segment and the final pass).
- **Key:** the `OPENAI_API_KEY` secret (⌘K → Secrets), else an API key Pi's `openai` provider holds while it points at OpenAI's own endpoint. The key is never
  logged or returned. Without one and without a local command, `status` answers `{ available: false, reason }`, the button is dimmed, and tapping it
  opens the secret's row in the Secrets panel.

The ChatGPT login (`openai-codex`) cannot transcribe from a server: `chatgpt.com/backend-api/transcribe` answers every
non-browser request with a Cloudflare challenge (bb hits the same wall), so voice uses the API key instead.

The button is the provider of the SDK's `Dictation` point, which every `PromptBox` renders: the box hands it its
conversation, an `insert` that writes into that same box, a `level` for its hairline and an optional `sink` to receive
microphone takes instead of transcribing and inserting them.
