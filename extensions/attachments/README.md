Attachments: a file attached in the composer that is not an inline image (a PDF, a zip, an iPhone HEIC) is uploaded to the host, and the prompt references its path for the agent to read with its tools.

## How it works

- **Upload.** The composer's paperclip, paste and drop hand such a file to the `upload` action as soon as it is attached,
  in 4 MB pieces sent one after another (`{ name, size, offset, data: base64, id? }` → `{ id, path? }`), so each request
  stays under the 12 MB action limit and a phone holds one piece at a time. Files up to 8 MB attach, videos (`.mp4`,
  `.mov`, `.m4v`, `.webm`) up to 256 MB; both the composer and the action check it. The chip shows `Uploading… N%`. The
  server accepts a piece only at the exact offset written so far, and names the file and returns its `path` only after
  the last one, so the prompt never references a partial file. It works from any device that reaches the UI, a phone
  over the tailnet included.
- **Cancel.** Removing the chip aborts the piece in flight and calls `cancel { id }`, which deletes the unfinished
  upload; a failed piece does the same. Unfinished uploads a restart interrupted are deleted when the harness opens;
  other running uploads are left alone.
- **Storage.** `<home>/attachments/<ms>-<id>/<name>`: the project's home, outside every checkout, so a file never
  blocks a landing. The name keeps only its last segment, without control characters or backticks.
- **Retention.** Each time the harness opens, folders older than 30 days are deleted. A message that referenced one
  keeps its chip, dimmed, noting the file was removed.
- **Reference.** Sending appends one line per file to the prompt text:
  ``Attached file: `report.pdf` (1.2 MB, application/pdf) at `/…/attachments/…/report.pdf` ``. It is plain text, so it
  survives replay, compaction, merged steers and recall; the composer and the sent message show it as a file chip, never
  the raw line.
- **Audio.** OpenAI Codex's GPT-6.3 Astra also receives WAV, MP3, M4A, WebM and Ogg audio natively. The request reads
  the clip from the attachments folder; the saved message still contains only its path, so expired clips stay text.

The extension provides the SDK's `FileUpload` point; without it, only images attach.
