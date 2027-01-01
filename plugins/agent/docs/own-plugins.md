# Changing Ultimate with a plugin of your own

What to offer when somebody wants Ultimate itself to work or look otherwise, on a Pi where Ultimate's plugins are in no project's repository, as
after the install command. Never edit them there: `ultimate update` refuses a folder with changes in it, so the change would block every update.
Where a project's repository holds them (`pi__docs__tools__list({})` names each plugin's folder), change them as any project work instead.

## 1. The order to offer

Offer the first step that does what they want, with your pick, and go on only on their yes:

1. **A setting or instructions.** Most wishes need no code: Instructions at the Pi or a project (Settings), a project's `AGENTS.md`, memory,
   Agent tools off per place, one of ours off on the Plugins page. Instructions only add: they can contradict a sentence of ours (they come
   later), never remove it.
2. **A plugin of their own** that adds to or overrides ours (below). First look whether somebody wrote one already (section 4).
3. **An idea for the maintainers,** where they think everybody should have it: `draft_idea`, where you have it, else the Ideas of
   [Discussions](https://github.com/HazAT/ultimate/discussions).
4. **A fork,** last: they pull our changes in by hand from then on.

## 2. The seams

| They want | Smallest way | Holds across our updates |
| --- | --- | --- |
| Wording, a rule, "always do X" | Instructions, `AGENTS.md`, memory | Yes |
| Helpers, specialists, skills, automations, models | The project's files and settings: `.pi/agents/*.md`, `.pi/skills/`, the docs `ultimate.crew`, `ultimate.specialists`, `ultimate.automations` | Yes |
| A tool more, or one fewer | Agent tools off per place; their own tools in a plugin | Yes |
| Colours, type, density | A plugin with a stylesheet over the `--u-*` variables | Mostly: a renamed variable breaks it quietly |
| A line in @ultimate's `<now>` | A plugin that contributes to `NowParts` | Yes, a contract |
| An item in the bar along the bottom | A plugin that contributes to `BarItems` | Yes, a contract |
| The sidebar or tabs, whole | `ultimate.shell` off and their plugin replacing those parts, or an app of their own as Start app | Yes, but they lose all of ours there |
| A whole plugin of ours (transcript, subagents, bar, unread, sounds…) | Ours off, theirs under another name | As long as the contracts they use hold |
| The core (`ultimate.agent`, branches, crew) | A fork: turning `ultimate.agent` off turns off every plugin that needs it | They pull from us by hand |

**Contracts** are what the npm package `ultimate` exports (`ultimate/agent/contract.now` has `NowParts`, `ultimate/bar/contract.web` has
`BarItems`) and the project files above. We keep those working for copies out there. **Not contracts:** the `--u-*` variables (in
`ultimate.shell`'s `look.css`) and which of Pi Roam's page parts our plugins replace. They may change in any release; say so when you build on them.

A plugin of theirs never takes an `ultimate.` name: two plugins of the same name both stop. Use their own prefix (`anna.sidebar`). Where two
plugins replace the same page part, the first in plugin order wins, so turn ours off rather than racing it.

## 3. Making one

Ultimate above all projects builds it, as a project of its own:

1. `pi__control__plugins__new` into a new folder outside every project, with their prefix. Pi Roam's scaffold is the template; `pi:writing-plugins`
   says the rest.
2. Set that folder up as a project with a repository.
3. On the owner's yes, and saying what it overrides, install that folder (`pi__control__plugins__install`). As this Pi now runs a plugin from
   that project's folder, `ultimate.loader` loads each landing there within seconds (its doc, "Which repository"), and its @ultimate changes it
   like any project.

Three small shapes:

- **Colours:** a web facet that imports a stylesheet. Ours sets the variables on `:root:root:root`, so go one higher:
  `:root:root:root:root { --u-brand: oklch(0.6 0.15 150); }`.
- **A `<now>` line:** in the server facet, `self.contribute(NowParts, { name: "…", lines: async (session, ctx) => […] })`, with `NowParts` from
  `ultimate/agent/contract.now` (the npm package as a dependency).
- **Another sidebar:** `ultimate.shell` off, and their web facet replaces Pi Roam's rail (`pi:ui-extension-points`); the rest of ours stays.

## 4. Finding and sharing

Plugins people wrote for Ultimate carry the GitHub topic `ultimate-plugin`, on npm the keyword of the same name. Before you write one, look:
`gh search repos --topic ultimate-plugin <words>` (or `https://api.github.com/search/repositories?q=topic:ultimate-plugin+<words>`) and
`npm search keywords:ultimate-plugin <words>`. Show name, description, stars and last change, and say each time: **not reviewed by anybody:
it runs as trusted code on this Pi, read it before installing.** Install only on the owner's yes: Add plugin on the Plugins page with its git
address or `npm:<name>`, or `pi-roam plugin install`.

To share their own: a public repository with the topic `ultimate-plugin` (and `pi-roam-plugin`), on npm the keyword. Nobody curates the list.
