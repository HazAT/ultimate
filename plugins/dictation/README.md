# Dictation

A microphone in the message box: tap, speak, tap. The words stand at the cursor, unsent.

## For people

- **While you speak,** the button counts the time and stops the recording; × throws it away. It ends by itself after five minutes and is written down.
- **Where your voice goes** is said before the first recording on a device, and asked again whenever it would go somewhere else. No microphone opens before you agree.
- **When it fails,** the button says why. A recording OpenAI didn't take is kept until you try again, throw it away or leave.
- **Leaving the session** ends the recording. The words wait in this browser until you are back in that session; if writing them down fails meanwhile, they are gone. **Closing or reloading the tab** throws it away.

## Who turns speech into text

| Way | When | Cost | Where the audio goes |
| --- | --- | --- | --- |
| OpenAI, `gpt-transcribe` | the session's agents may use an OpenAI provider signed in with an **API key** | OpenAI's price per minute, on that key | from this Pi to `api.openai.com` |
| The browser's own | otherwise | none on this Pi | to a speech service on the internet or nowhere, as the browser decides |

**To use OpenAI,** an owner adds a model provider "OpenAI" with an API key in the Pi's settings. This plugin has no setting of its own. A ChatGPT sign-in doesn't count, as it can't
transcribe, nor does an OpenAI provider with another address or headers, whose key may not be OpenAI's.

What OpenAI keeps and uses is in [its data controls](https://developers.openai.com/api/docs/guides/your-data). About browsers, MDN says that
[some send speech to a server](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). Chromium has no recognition of its own.

## Who may do what

**Everyone who may write in a session whose agents may use the key, or start one, can spend it,** a guest of that session too. The page says so. A Viewer has no button. The server bounds it:

- A recording is at most **960 KB**, which is about five and a half minutes as the page records. Somebody who bypasses the page can pack more minutes into it.
- **One recording at a time** per person, over all sessions.
- There is no limit per day. Set a budget at OpenAI for that.

The server stores neither audio nor words. Of a failure at OpenAI only the status is told, since its text may quote the key.

## Limits

The browser gives a microphone only to a page over HTTPS or on localhost. OpenAI's real service, a browser's real recognition and a real microphone haven't been tried yet, only stand-ins for them.

## When it is off

The microphone is gone from the message box. Typing is unaffected.
