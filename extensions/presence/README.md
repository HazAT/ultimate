Presence: who else has this Ultimate open right now, and where. Each other person shows as a small face (initials on a
colour of their own) in the title bar, whose tooltip names the surface or conversation they are on, and on the sidebar
row of the conversation they are looking at.

It only has people to show once `viewers` gives each Tailscale login its own view: pages of the shared view (this
machine's browser and the owner's own devices) count as one person, named after their login or this machine's user.
You never see your own face, even from another device.

- **Who is here:** every page a person has open announces itself on its event stream (`usePages()`); the list lives in
  the server's memory only and is rebuilt as pages reconnect after a restart. Pages an agent drives never announce
  themselves.
- **Idle:** a person whose every tab is hidden (another tab, a minimised window, a locked phone) shows faded and as
  `idle` in the tooltip; closing the last tab removes them.
- **Where:** read from their own `shell.*` keys in the shared UI document, the same keys their navigation is stored in.

Web only; it adds the title bar's stack (`titlebar.right`) and fills the sidebar's `sidebar.row-end` point.
