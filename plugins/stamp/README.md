# Time and device

Agents learn when a person writes and from which device. A short line beside the person's message, which the model reads; its facts show as a small tag under the message while the mouse is on it:

```
<sent at="Fri 1 Jan 2027 09:12 CET" idle="11 h" device="computer" host="Anna's MacBook Air" browser="Chrome on Mac"/>
```

- **When:** the time on the person's first message the model sees, on the first one after a summary or a handoff, after an hour of quiet (since the
  newest input, step or answer in the chat) and on a new day. `idle` only after that hour. The device when any part of it differs from the last one the model was told for that person, and always while another message of theirs waits in the queue (the order the model reads them in isn't known yet). While the lines are on, a message without one came within the hour, on the same day, from the same device; the prompt says so once, and that a person may have turned them off. A card's answer or a widget's send gets no line.
- **For whom:** people's messages alone, in every session: @ultimate, coordinators, specialists, plain chats. Agents, helpers and plugins get none.
- **Time zone:** the one of the machine the Pi runs on, named in the line.
- **Device**, read each time a page connects, from what that connection says; a part nothing tells is left out:
  - `device`, the kind, and `browser`, from the browser's `User-Agent`: Android or iPhone is a phone, iPad a tablet, Mac, Windows, Linux and ChromeOS a computer. An iPad's Safari says Mac, so it reads as a computer;
    a browser names no model ("MacBook Air", "M2"), and a Mac's says Intel on Apple silicon too. A web view that names no browser, as Pi's own app on a Mac, is "web view".
  - `host`, from the address the page connects from: on a tailnet, behind `tailscale serve`, the name Tailscale has for the device (`tailscale whois`: what its owner called it, "Anna's MacBook Air");
    any other address as DNS names it; a page of the Pi's own machine at a loopback address, that machine's name. Behind another proxy on the same machine that sends no `X-Forwarded-For`, none.
  - A page connected before the plugin loaded has the sign-in's label (kind and browser) until it connects again.
- **The tag** under a message shows what its line told beside the time: how long it was quiet, the host name or the kind, and the browser ("after 11 h · Anna's MacBook Air · Chrome on Mac"); a line with the time alone shows none.
  It stands first in the row under the message, before [`ultimate.context`](../context/README.md)'s figures (`MessageTag`), and like them shows while the mouse is on the message, on a touch screen always.
- **Off:** each person in Preferences, Agents, "Tell agents my time and device" (on until they turn it off), or an owner for the whole Pi
  with the plugin's switch on the Plugins page. Everyone who may read a chat sees the tag, host name included, and the agent may repeat it.

## How it works

It needs the patch input-asides ([`upstream/README.md`](../../upstream/README.md)): the harness asks a plugin's aside at each send, with the sign-in it
came from, and places its text after the sender block, out of what people see. Without the patch the plugin loads and does nothing.

- `worker.ts`: the aside, the prompt section, and `Lines`, which reads a stored message's line for its tag. It asks the server whether the person said no and what device the sign-in is, at most 3 s; past that,
  or failed, the harness sends the message without a line.
- `stamp.ts`: the rules, read from the context the model has now: the newest entry's time, the person's last message, the last device it was told.
- `server.ts`: a row for each person who said no (Pi Roam's own preferences only the person reads, and the worker has to know it at their send), and for each sign-in the device its page last connected from
  (Pi Roam's hook on each link, `LinkOpened`, with the sign-in its token verifies as); `device.ts` reads it from the request.
- `web.tsx`, `tag.tsx`: the switch in Preferences, and the tag.

The line is written when the message is sent, and keeps that time while the message waits in the queue. A page opened before the patch came reads the line as part of the message and shows it in the bubble, until it is reloaded.
