Tells the model who wrote each message a person sent: their name and Tailscale login, their device and their local time.

## What the model sees

Before every message a person wrote, one line, for that request only:

    [Sender: Daniel Example <daniel@example.com> · phone chrome on android · Wed 2 Dec 2026 21:53 Europe/Vienna]

A message typed in this machine's own browser (loopback, no Tailscale login) reads
`[Sender: this machine's browser · desktop firefox on linux · …]`.

It goes on every typed or queued prompt, steer and follow-up, every answer or dismissal clicked on a card, every review,
every side-chat turn (typed or spoken) and every side-chat handoff (who spoke last in that side chat). Agent messages,
tells, automation fires and anything an agent or the app writes carry no writer, so they get no line.

The writer is stored with the entry when it is written (`data.device`, `data.zone`, `data.login`; see
[events](../../docs/extensions/events.md)), and the time is the message's own timestamp in the writer's browser time
zone. The line follows from stored data alone, so earlier turns render byte for byte the same on every request and the
prompt cache holds. Nothing is added to the stored message, the transcript or summaries.

## Names

The login is the name until a source knows a better one. Other extensions add sources through `SenderApi.names`
(`api.ts`); the newest source that knows a login wins. Each message's name (or the bare login when no source knows
it) is looked up once, when the model first sees that message, and saved in the conversation's `sender.names`
document, so the line never changes afterwards, across restarts too; a source added later names only new messages.
`tailscale` adds the tailnet's display names from the `tailscale status --json` it reads at start, so with it on the
line reads `Daniel Example <daniel@example.com>`.

## Privacy

The line reaches your model provider with every message: a Tailscale login is an email address, and the device label
and time zone say where you type from. Turn `sender` off in the Extensions tab to stop it. The login is attribution,
what Tailscale Serve vouched for, not proof of who is at the keyboard.
