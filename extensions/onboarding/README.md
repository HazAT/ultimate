The first run: **Get ready**, a dialog that connects a model provider and chooses a model.

## Get ready

Connect a provider and choose an available model. The model row recommends a 1M+ context window for @ultimate, and
names the chosen model's window when it is smaller. While no default model is configured it pre-selects the first of
`RECOMMENDED_MODELS` (`lib/families.shared.ts`: Opus 5.5 through Claude Code, then `openai-codex/gpt-6-astra`) with a
login, else the first model with one, and links to Claude Code's setup while that is logged out. When the Claude Code CLI is already logged in on the
machine, the provider row says so and names its plan: that login is used, with nothing to set up. Continue saves the
pre-selection, or a model picked in the dialog, as the default family's model with thinking high (the models
extension's `setDefault`), so @ultimate, new conversations and branches start on it; a configured default is only
replaced by a pick made in the dialog. Continue then records `firstRunDone` and opens @ultimate's conversation, which
starts empty: on the user's first input there, @ultimate reads the project (its `agents/ultimate.md` says how). Escape
or the close button records completion without changing settings. Closing returns focus to the composer. ⌘K
**Get ready…** opens it again whatever the recorded state, e.g. on a preview (which has its own copy of
`onboarding.json`). An automated browser (`navigator.webdriver`) does not get the dialog on its own.

## Turning it off

The extension is core tier, so `extensions.disable` ignores it. A machine whose user knows Ultimate sets
`"onboarding": false` in `~/.ultimate/settings.json` (user settings only); ⌘K Get ready… still works.

## Actions

- `status`: `{ firstRun }`, true until Get ready was finished or skipped, false while onboarding is off.
- `firstRunDone`: records completion in the user home's `.ultimate/onboarding.json`.
