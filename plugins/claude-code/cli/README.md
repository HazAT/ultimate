# Where this code comes from

A copy of `src/` of [earendil-works/pi-claude-code](https://github.com/earendil-works/pi-claude-code) at
`53f46bb5f05ac97c01f077b5bc7b6bb765ce415f`, MIT (`LICENSE`). It can't be a dependency: a plugin's build refuses its
`import.meta` and the second pi-ai it brings. It keeps its own formatting, so that a diff against the original shows our changes
alone; Biome leaves this folder out, TypeScript checks it.

## Changed because it runs in Pi Roam

- pi-ai comes from Pi Roam, and its Anthropic models from whoever loaded them. No `import.meta`, no parameter properties.
- The command runs in the worker's process group, which Pi Roam ends with the worker, and in an empty folder; the folder with
  its input is one of `../folders.ts`.
- A process that is answering when the plugin is reloaded ends after that answer.
- Models carry no prompt cache lifetime, so that Pi Roam doesn't refresh a cache that lasts an hour anyway.
- `provider.ts` and `index.ts` are left out: the plugin has its own.
- Each reading of the plan's limits is handed on as it comes (`onRateLimit`), without `usageScopes`, ids of the account's own
  limits.

## Changed because it failed in use

Each has a test. All are worth sending to the original.

- No error quotes what the command printed, on either output: it can name the account. Only a real `loggedIn` counts as an
  answer.
- A process that ends before it took its input, or before it is waited for, no longer ends the host or hangs.
- Later tools come with their definition at their place in the history, so a changed tool keeps the prompt cache.
- An answer cut off, also by a command that crashed, is worded so that Pi tries again; one the command itself refused says its
  reason; one paid from usage credits is never tried again, whatever else went wrong with it.
- Stop also works while a big message is still being written to the command.
- A connection that breaks before any answer is tried again.
- After an answer without visible text, the next turn starts from Pi's history. An answer of only "(no content)" is left out of
  it, as the command does.
- A tool named without its prefix is replayed under the name it was offered by; its arguments show while they stream in.
- Never more than four cache marks, also inside tool results.
- A model newer than pi-ai's list has its family's limits, prices and abilities; one that pi-ai dropped has not.
