Push: Web Push notifications to a phone or desktop browser, useful without opening the app. Off by default; turn it on
with `extensions.enable: ["push"]` in user or project settings.

## What pushes

- **A question waiting on you:** any `ask` to the user, titled by the asking conversation, the
  question as its text. It has an inline **Reply** (Chrome's text action) and, when every question has a recommended
  answer (or is a yes/no confirmation), **Approve**, which sends those answers. Both call `messages/answer` from the
  service worker without opening the app; a failure replaces the notification with the reason. Answering on any card
  closes the notification on open devices. Questions marked `urgent: true` are sent with high Web Push urgency,
  the same as other questions by default.
- **A landing** (`workspaces.landed`).
- **@ultimate's failed run**, read from the conversation overview as the sounds do (`extensions/sounds/cues.web.ts`).

- **Another extension's push**, through `PushApi` (`api.ts`; `host.want` it, push is optional): `notify(push)` sends a
  `Push` (`{ title, body, tag, path, urgency }`, `rules.ts`) the same way; `close(tag)` closes that tag's
  notification on every device with the app open, as an answered question's closes. The closed tags live in the
  root's `push.closed` document (the newest 50), which open pages read; a new `notify` under a closed tag opens it
  again. A `path` of `/?inbox=<key>` opens the Inbox at that item (`extensions/inbox`).

Set `"push": { "only": "urgent" }` in user or project settings to send only urgent questions, not other questions,
landings, or @ultimate's failed runs. Project settings take precedence and changes apply without restarting.
This setting does not filter pushes from other extensions through `PushApi.notify`.

A browser that reported the app on screen in the last 15 s gets nothing. Tapping a notification opens its
conversation, a question's at the question.

## Setup

The status line's **notify** bell turns notifications on for this browser (it asks for permission), sends a test and
says why it cannot. On Android, install the app first (Chrome ⋮ → Install app): only an installed app keeps receiving.
Each origin (host and port) is its own installed app with its own subscription, so a project or preview on another
port is subscribed separately.

The VAPID key is the user-global secret `WEB_PUSH_VAPID_KEY`, made on first use; deleting it in Secrets rotates it,
and every browser must turn notifications on again. Subscriptions (endpoint, keys, origin) live in the private
`push.subscriptions` document on the root, never sent to the page. A push service's 404 or 410 drops the
subscription; other failures become notices. Encryption (RFC 8291) and VAPID signing use `node:crypto`.

## Service worker

`web/public/sw.js`, registered by this extension, shows the pushes and handles the actions. After showing one it posts
`ultimate:shown` to open pages, which close it again if it was answered or closed on its way. It caches nothing and
handles no fetch, so a reload still lands on the newest bundle.

Adapted from mjaverto/ultimate's notifications extension (MIT, https://github.com/mjaverto/ultimate).
