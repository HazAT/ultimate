Speech: one place where voice providers register and every extension speaks through the voice the user chose.

## How it works

- **Providers are extensions.** A provider `need`s `SpeechApi` (`api.ts`) and, in `onOpen`, registers a
  `SpeechProvider` (id, label, voices, `ready`, `synthesize`, optional `warm`, `slots`, `local`) and
  `opened.defer`s the removal. Disabling, reloading or removing the provider drops its voices; registering a taken id
  fails loudly. The registry is a `host.resource`, so a reload of speech itself keeps the registered providers. A
  provider declares `export const requires = ['speech']` in its `api.ts`. Built in: `openai-voice` and `gemini-voice`.
- **One chosen voice**, `{ provider, id }` in durable UI state `ext.speech.voice`. The browser picker (Read aloud's
  speech settings) writes it; the server reads it with `chosen()`, with no page open. Until it is set, Read aloud's old
  `ext.read-aloud.voice` choice applies.
- **Consumers** call `speak(text, voice?)` on the server and get `{ mime, data, voice }`: audio in whatever format the
  provider makes, labelled. The browser calls the `speak` action (`refs.ts`) and plays it in Read aloud's player.
- **System** is the browser's own speech: it plays in a page and makes no audio bytes. On the server, `speak` with
  System, a missing provider, an unknown voice or an unready provider throws with the reason; it never sends the text to
  another provider. In the browser the player falls back to System only when the chosen provider is gone or unready.
- A provider marked `local` keeps text on this machine: Read aloud then strips Markdown locally instead of asking the
  summary model to rewrite it.

A provider in a user extension, here a local speech program that writes WAV to stdout (any command works; the text
is its last argument), and a consumer that speaks with no page open. Both import only `@ultimate/` contracts:

```ts
// ~/.ultimate/extensions/my-voice/api.ts
export const requires = ['speech']

// ~/.ultimate/extensions/my-voice/server.ts
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@ultimate/server/extensions.ts'
import { SpeechApi } from '@ultimate/extensions/speech/api.ts'

const run = promisify(execFile)

export default function myVoice(host: ExtensionHost) {
  const speech = host.need(SpeechApi)
  host.onOpen(async (opened) => {
    opened.defer(
      speech.register({
        id: 'my-voice',
        label: 'My voice',
        local: true,
        voices: [{ id: 'default', label: 'default' }],
        ready: async () => true,
        synthesize: async (text, _voice, signal) => {
          const { stdout } = await run('my-tts', ['--wav', text], { encoding: 'buffer', signal })
          return { mime: 'audio/wav', data: stdout }
        },
      }),
    )
  })
  return defineExtension({ name: 'my-voice' })
}

// ~/.ultimate/extensions/my-speaker/server.ts: speaks when its `say` action runs, with no page open
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@ultimate/server/extensions.ts'
import { SpeechApi } from '@ultimate/extensions/speech/api.ts'

export default function mySpeaker(host: ExtensionHost) {
  host.need(SpeechApi)
  return defineExtension({ name: 'my-speaker' })
}

export const actions = {
  say: async (_args: unknown, { host, signal }: { host: ExtensionHost; signal: AbortSignal }) => {
    const { mime, data, voice } = await host
      .need(SpeechApi)
      .speak('Good morning.', undefined, signal)
    return { voice, mime, bytes: data.length }
  },
}
```
