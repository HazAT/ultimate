Lets two people use one Ultimate at once without moving each other's screen: each Tailscale login gets its own navigation, while everything else stays one shared state.

Turn it on with `extensions.enable` (`"viewers"`), next to `tailscale` and a `tailscale.allow` that lists everyone's login.

## What is per person

What a person's view shows, so one person's move never moves another's screen:

- the shell's navigation (`shell.*`: shown conversation and surface, the right panel and its tab and width, the sidebar);
- the side chat's dock (open, its source, floating corner, phone sheet, side mode, a question's parked chat);
- the Inbox's selected row.

Everything else is one state for everyone: conversations, inputs, question cards and their drafts, concluded and seen
marks, review comments. Composer drafts and reading positions were already kept per browser.

## Who is who

The server asks this extension who is behind each page (`host.viewers.identify`, see
[server capabilities](../../docs/extensions/server.md)) when the page connects. A page with no Tailscale login (this
machine's own browser) and a page of the machine owner's login (`owner` in tailscale's status) show the shared view, so
the owner's desktop and phone keep following each other as before. Any other login sees its own copy, stored in the
root's `ultimate.ui` under `viewer:<login>:<key>`. Without this extension, or without `tailscale`, everyone shares one
view as before.

An agent driving the UI with the `ui` tool runs on the page that sent its conversation's latest turn, so it moves that
person's screen only.
