# Time and device

Agents learn when a person writes and from which kind of device. A short line beside the person's message, which only the model reads:

```
<sent at="Fri 1 Jan 2027 09:12 CET" idle="11 h" device="phone"/>
```

- **When:** the time on the person's first message the model sees, on the first one after a summary or a handoff, after an hour of quiet (since the
  newest input, step or answer in the chat) and on a new day. `idle` only after that hour. The device (phone, tablet or computer) when it differs from
  the last one the model was told for that person, and always while another message of theirs waits in the queue (the order the model reads them in isn't known yet). While the lines are on, a message without one came within the hour, on the same day, from the same kind of device; the prompt says so once, and that a person may have turned them off. A card's answer or a widget's send gets no line.
- **For whom:** people's messages alone, in every session: @ultimate, coordinators, specialists, plain chats. Agents, helpers and plugins get none.
- **Time zone:** the one of the machine the Pi runs on, named in the line.
- **Device:** from the sign-in's label, which Pi Roam reads once from the browser: Android or iPhone is a phone, iPad a tablet, Mac, Windows, Linux
  and ChromeOS a computer. An iPad's Safari says Mac, so it reads as a computer. No browser, host name or address goes in.
- **Off:** each person in Preferences, Agents, "Tell agents my time and device" (on until they turn it off), or an owner for the whole Pi
  with the plugin's switch on the Plugins page. Everyone who may read a chat can find the line in its data, and the agent may repeat it.

## How it works

It needs the patch input-asides ([`upstream/README.md`](../../upstream/README.md)): the harness asks a plugin's aside at each send, with the sign-in it
came from, and places its text after the sender block, out of what people see. Without the patch the plugin loads and does nothing.

- `worker.ts`: the aside, and the prompt section. It asks the server whether the person said no and what kind the sign-in is, at most 3 s; past that,
  or failed, the harness sends the message without a line.
- `stamp.ts`: the rules, read from the context the model has now: the newest entry's time, the person's last message, the last `device` it was told.
- `server.ts`: a row for each person who said no (Pi Roam's own preferences only the person reads, and the worker has to know it at their send), and the
  sign-in's kind, for a session's worker alone.
- `web.tsx`: the switch in Preferences.

The line is written when the message is sent, and keeps that time while the message waits in the queue.
