The Settings page: one full-screen surface where every extension's configuration lives, each in a collapsible section with a one-line summary of its state.

An extension adds a section from its own `web.solid.tsx` with `settingsSection({ id, title, order, summary, body })`
from `ui.solid.tsx` (the `settings.section` web point); Settings imports none of them. `summary` is a small component
shown beside the title, mostly while the section is closed ("3 automations · 1 paused", "2 secrets missing"); `body`
is the section itself. Which sections are open is durable UI state (`ext.settings.open`), so it follows reloads and
every tab.

`openSettings(id?)` shows the page and, with an id, opens that section and scrolls it into view once its opening
animation ends. Configuration commands in ⌘K call it ("Extensions…", "Secrets…", "Automations…"); ⌘K "Open settings"
and the title bar's Settings tab show the page as it was.

Sections today, by order: Models & logins (`models`) and Claude Code (`claude-code`), Agents & model families
(`subagents`), Extensions (`manager`), Secrets (`secrets`), Tailscale (`tailscale`, while it is on), Automations and
Compaction (`automations`).

Core tier: the manager's section, the only way to turn an extension back on, lives here.
