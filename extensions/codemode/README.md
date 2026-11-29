Codemode is Pi Durable's code mode tool (`createCodemodeExtension` from `@earendil-works/pi-durable/codemode`): the model
writes an async JavaScript function body that runs in a QuickJS/WASM sandbox, and only injected functions reach the
host. It pays off for dependent or parallel tool calls, filtering large outputs, many small classifier judgments and
inspecting Ultimate; a single simple operation is an ordinary tool call.

`await tools.<name>(args)` calls the conversation's tools whose `callers` include `tools`, through `api.executeTool()`:
each nested call is its own `pi.tool` task owned by the script's call, runs the `beforeTool`/`afterTool` hooks (a block
rejects the call), streams into `pi.live.nestedTools` and stays out of the transcript. A tool with a
`structuredOutputSchema` resolves to its `structuredOutput`, also on an error result that carries one (`tools.bash`
resolves to `{ output, truncated, exitCode, fullOutputPath? }` and does not reject on a nonzero exit); others resolve
to their text. The `codemode` prompt section declares only the tools a script has that the agent lacks at top level
(the script-only `action` and `tell`) and says in one line that every other top-level tool is `tools.<name>(same args)`,
naming the model-only ones (`callers: ['model']`, such as `restart`, `write` and `edit`) that scripts cannot call.

- **Journaled replay.** The tool is `replay: 'safe'`: Pi journals every nested call's and global's result, and a script
  a restart interrupts reruns from its start, gets the recorded results in order and continues live, so a finished bash
  command or paid classify call never runs twice. A rerun that takes another path fails instead, and so does a nested
  `replay: 'unsafe'` call the restart interrupted, rather than running again.
- **Script-only tools.** `action` and `tell` have `callers: ['tools']` and `replay: 'unsafe'`. `lib/agents.ts`
  `definitionAgent` keeps them in a definition's tools when it has codemode, so subagents get them too.
- **Subagents in scripts.** A nested `subagent` start or message always runs in the background, so its answer arrives
  as a report; a nested `wait` or explicit `background: false` is refused with "wait at top level".
- **Models.** Scripts get Pi's `models.*` (catalog, `classify`, `generateImages`), at most 4 at once. `models.ts` caps
  a script at 1,000 model calls, counted durably so the cap holds across a restart, and appends
  `models: <calls>, <input tokens>, ≈$<cost>` to its result, summed from each call's afterTool record without opening
  nested results. The TypeSafe key and the pinned Jev model live in `extensions/classify`.
- **Timeout.** A script without `timeout_ms` on its `// @options:` line gets 60 seconds: a `beforeTool` hook writes it
  into the line, so the deadline is recorded with the call and a resumed script keeps it.

Final details are Pi's `CodemodeToolDetails`: `{ calls: [{ id, name, args, status, durationMs?, error? }],
fullOutputPath? }`, tool calls in call order (globals are not listed).

## Introspection

Only inside codemode. The signatures and what each returns are in the `codemode` prompt section; the notes here are
what that section leaves out.

- `ultimate.system()`, `projects()`, `uiState()`, `extensions()`, `catalogue()`, `taskGraph()`, `models()` (no
  credentials or provider headers), `agents()`.
- `ultimate.apis()` lists every enabled extension with an `api.ts` or `refs.ts`, summarised by the first sentence of
  its opening doc comment; `ultimate.api(name)` returns both files under `// <name>/<file>: …` headers. List first,
  read the one you need. Services in them are not callable from codemode; act through `tools.action`.
- `ultimate.conversations()`, `entries(id, options)` and `search(text, options)`. Entries are compact (1000 raw entries
  of a busy conversation were 7.5 MB, its text 30 KB): message text whole, long tool results kept at start and end
  (where an exit code is), arguments and non-`pi.*` data cut, no thinking or usage; `full: true` returns stored
  records. `search` returns hits with about 200 characters around the match instead. Limits default to 100 and are
  clamped to 1–1000; page `entries` with the oldest returned id as the exclusive `before`.
- `ultimate.trace(query)` and `traceTree(id)`: recorded service, action, reactor, tool and model calls.
- `ultimate.doc(kind, conversationId?, options?)`: an exported document or `pi.agent`/`pi.inbox`/`pi.live`/`pi.usage`.

### Other chapters

`conversations`, `entries` and `search` take `{ chapter: '<name>' }`: another listed chapter's database is read
read-only, without starting tasks, in the same compact form. Closed conversations carry their stored metadata, not live
activity. Unknown names list the chapters; `chapter` and `project` cannot be combined.

### Other projects

`conversations`, `entries`, `search`, `trace`, `traceTree` and `doc` take `{ project, machine? }` and then read that
project, read-only; `doc` there reads conversation 1 unless one is named. `project` is a name (`my-app`) or a key
(`github.com/acme/my-app`), case-insensitive. Only a running instance answers, found in this order:

- this project reads its own storage;
- another running project on this machine answers over loopback (`ultimate.projects()`'s URL);
- a project in the user's `remotes` (`{ <machine>: { <project>: url } }`; see [settings](../../docs/settings.md))
  answers at that URL, and a project listed on several machines needs a `machine`;
- otherwise, with cloud backups on, the cloud's register names the machine that last backed it up, and the tailnet
  address it registered answers.

The call is the target's `codemode.read {op, args}` action, sent with the target's own `Origin`; on the tailnet,
Tailscale Serve's identity header and `tailscale.allow` admit it, as for the UI. Nothing falls back to a copy: an
unreachable machine or unknown name fails with a sentence naming it. Answers are capped at 1 MiB of JSON. Locating
the instance lives in `lib/remote.ts`, shared with `tools.tell` (see
[Messages](../messages/README.md#other-projects-ultimates)).

## Actions from scripts

`tools.action({ extension, action, args? })` is the one write: an extension action on behalf of this conversation,
resolving to its JSON result or rejecting with its error. Facets can export `userActions: string[]` to reserve actions
for the UI (project trust, secrets, provider login); `tools.action` rejects them with
`<extension>/<action> is a user-only action`. This restriction is not a sandbox against arbitrary agent code. Side
effects of actions and nested tools are not rolled back when the script fails.

## Store

`store(key, value)` / `load(key)` use Pi's conversation document `pi.codemode.store` (`{ values }`, rewindable, forked
as of the fork point). A script sees the values as they were when it started; its writes commit with its result, only
when it completes. Values of the retired `codemode.store` are copied in once per conversation, marked by
`codemode.store-copied` in the same commit, without replacing newer keys. The Documents tab shows it under Store.

## Summaries

Every finished or failed codemode call gets at most one past-tense line ("Concluded 6 conversations (#190416, …)"), built by an
`afterTool` hook from `details.calls` and the `ultimate.*` calls the script made.

- **Fixed lines:** a script with no call, or one read-only call (an `ultimate.*` read, `read`, `web_search`,
  `web_fetch`), is labelled without a model (`fixedLine`); a failed one reads "Failed: <error>", and a call resumed
  after a restart "Ran a script".
- **Summary model:** any other script starts a background `codemode.summary` task that asks `summaryModel` with only
  each call's name, status, clipped arguments and error, as untrusted data. Scripts and results stay home, since the
  summary model can be another provider and output can hold anything: values under secret-looking keys are dropped and
  every string is scrubbed to plain words (`scrub`). The answer is `{ line, effect }`; `effect` marks a change (a
  conclude, a message, a write), shown first. `codemode.summaries-pending` keeps a call from getting two tasks (a fork
  starts it empty). The task marks the request before sending and memoizes the answer, so a restart never asks twice.
- **Best effort:** without a model, on an answer that does not parse, or after a restart between marking and saving,
  the call gets no line and no event, and its card keeps the script header.
- **Storage:** `codemode.summaries` (`{ calls: { [toolCallId]: { line, effect? } } }`, the newest 1000) and the event
  `codemode.summarized { conversation, call, line, effect }` in the same commit, which the System surface shows.

## UI

`call.solid.tsx` renders each call: a collapsed header with the summary line (an effect led by an accent ◆) or, until
one exists, the script's first line, and the duration; expanded, the highlighted script, the nested-call log (from
`pi.live.nestedTools` while running, `details.calls` when done), the output and images. Its `toolLines` entry gives the
same line to the chat's folded runs.
