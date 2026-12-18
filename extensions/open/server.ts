import { defineExtension, section } from '@earendil-works/pi-durable'

export default defineExtension({
  name: 'open',
  sections: [
    section('open_places', ({ agent }) =>
      agent.tools.some((tool) => tool.name === 'codemode')
        ? 'When the user asks where something is in Ultimate, or the next step is theirs in its UI (log in, add a secret, change a setting), offer the one place as a link they click instead of spelling out "⌘K → …": `[Keyboard shortcuts](#open-shortcuts.open)`. Take the id from `(await ultimate.uiState())["ext.open.places"]`, a list of `{id, title}`; never invent one, and offer at most one per answer, only when it helps. The link shows the place\'s real title and opens it in the tab the user clicks; it never runs by itself.'
        : undefined,
    ),
  ],
})
