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
(the script-only `action`) and says in one line that every other top-level tool is `tools.<name>(same args)`,
naming the model-only ones (`callers: ['model']`, such as `restart`, `write` and `edit`) that scripts cannot call.

- **Journaled replay.** The tool is `replay: 'safe'`: Pi journals every nested call's and global's result, and a script
  a restart interrupts reruns from its start, gets the recorded results in order and continues live, so a finished bash
  command or paid classify call never runs twice. A rerun that takes another path fails instead, and so does a nested
  `replay: 'unsafe'` call the restart interrupted, rather than running again.
- **Script-only tools.** `action`, `sql` and `setDoc` have `callers: ['tools']` and `replay: 'unsafe'`. `lib/agents.ts`
  `definitionAgent` keeps it in a definition's tools when it has codemode, so subagents get them too.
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

## Introspection and writes

Only inside codemode. The prompt lists the helpers; their full signatures are here. To change any of that state, see
[Writes from scripts](#writes-from-scripts).

```ts
declare const ultimate: {
  /** Current machine, process, persistence, resources and build identity. */
  system(options?: { project?: string; machine?: string }): Promise<unknown>
  /** Project folders, JSON conversation summaries and URLs of running instances. */
  projects(): Promise<unknown[]>
  /** Durable UI state of the root conversation: what the user is looking at. */
  uiState(): Promise<unknown>
  /** Extension folders, facets, tools, documents and retained load errors. */
  extensions(): Promise<unknown[]>
  /** Extension APIs: who provides, needs and wants each, plus missing providers and dependency cycles. */
  catalogue(): Promise<{
    apis: { name: string; provider?: string; needs: string[]; wants: string[] }[]
    missing: string[]
    cycles: string[][]
  }>
  /** Extension contracts: each enabled extension with an api.ts or refs.ts and the one-line summary of what it offers. */
  apis(): Promise<{ name: string; summary: string }[]>
  /** The contract of one extension: its api.ts (services, documents) and refs.ts (documents, actions with their arguments and results, events), each under a header line. Read it before calling the extension's actions. */
  api(name: string): Promise<string>
  /** Recorded calls (service, action, reactor, tool, model), oldest first (default `limit` 100, at most 1000): filter by trace id, conversation, or ISO `since`/`until`. With `since`, reads the oldest `limit` calls after `since` (up to `until`); otherwise the newest `limit` calls (before `until`). */
  trace(query?: {
    trace?: string
    conversation?: number
    since?: string
    until?: string
    limit?: number
    project?: string
    machine?: string
  }): Promise<
    {
      id: string
      parent?: string
      trace: string
      at: string
      ms: number
      caller: string
      callee: string
      kind: string
      name: string
      ok: boolean
      error?: string
      args?: string
      result?: string
      conversation?: number
      task?: number
      entry?: number
    }[]
  >
  /** The calls of one trace nested under their parents (`children`), in start order. */
  traceTree(traceId: string, options?: { project?: string; machine?: string }): Promise<unknown[]>
  /** All stored conversations: id, owner, and for listed ones title, label, cwd, busy, inputAt and concluded. Live rows also give `underway`: own work, owned subagents or queued background results at any depth. */
  conversations(options?: {
    project?: string
    machine?: string
    after?: number
    limit?: number
  }): Promise<unknown[]>
  /** Newest-first fork-aware stored history, including before resets and compactions. before is an exclusive entry ID. Entries are compact: message text whole, tool results kept at start and end, args and data cut, no thinking; full returns stored entries. */
  entries(
    conversationId: number,
    options?: {
      kinds?: string[]
      limit?: number
      before?: number
      full?: boolean
      project?: string
      machine?: string
    },
  ): Promise<
    {
      id: number
      kind: string
      at?: string
      role?: string
      tool?: string
      text?: string
      tools?: { name: string; args: string }[]
      stopReason?: string
      error?: string | true
      data?: string
    }[]
  >
  /** Case-sensitive substring search over all stored entry JSON, including history before resets and compactions. kinds keeps only those entry kinds. Hits are compact, about 200 characters of the entry JSON around the match; full returns whole entries, or read one with entries(conversation, {before: id + 1, limit: 1}). */
  search(
    text: string,
    options?: {
      conversationId?: number
      kinds?: string[]
      limit?: number
      full?: boolean
      project?: string
      machine?: string
    },
  ): Promise<{ conversation: number; id: number; kind: string; at?: string; excerpt: string }[]>
  /** Live durable tasks and ownership graph. */
  taskGraph(): Promise<unknown>
  /** Model metadata (no credentials or provider headers). */
  models(): Promise<unknown[]>
  /** Agent definitions for subagents, the files that failed to parse, user or project files replacing a built-in, and the project's `.ultimate/` setup decision: its definitions apply only once trusted. To change one, edit its file. */
  agents(options?: { project?: string; machine?: string }): Promise<{
    definitions: {
      name: string
      description: string
      path: string
      source: 'builtin' | 'user' | 'project'
      instructions: string
      model?: { provider: string; modelId: string }
      thinking?: string
      tools?: string[]
      isolate?: 'none' | 'worktree'
      resident?: boolean
      fast?: boolean
      summaries?: boolean
      overlays?: string[]
    }[]
    errors: { name: string; path: string; source: string; error: string }[]
    replaced: { name: string; path: string; source: string }[]
    projectSetup: 'trusted' | 'declined' | 'undecided'
  }>
  /** Read an exported extension document or pi.agent, pi.inbox, pi.live or pi.usage by kind; defaults to this conversation, or to conversation 1 in another project. */
  doc(
    kind: string,
    conversationId?: number,
    options?: { project?: string; machine?: string },
  ): Promise<unknown>
}
```

- `ultimate.system()`, `projects()`, `uiState()`, `extensions()`, `catalogue()`, `taskGraph()`, `models()` (no
  credentials or provider headers), `agents()`.
- `ultimate.apis()` lists every enabled extension with an `api.ts` or `refs.ts`, summarised by the first sentence of
  its opening doc comment; `ultimate.api(name)` returns both files under `// <name>/<file>: …` headers. List first,
  read the one you need. Services in them are not callable from codemode; act through `tools.action`.
- `ultimate.conversations(options?)` lists all conversations by default. `after` takes a nonnegative conversation ID
  and keeps only higher IDs without changing the order. `limit` takes the newest matching rows by ID, newest first,
  and is clamped to 1–1000.
- `ultimate.entries(id, options)` and `search(text, options)`. Entries are compact (1000 raw entries
  of a busy conversation were 7.5 MB, its text 30 KB): message text whole, long tool results kept at start and end
  (where an exit code is), arguments and non-`pi.*` data cut, no thinking, a model turn's `cost` in dollars; `full: true`
  returns stored records, with the messages under `model` and no `text`. `entries` resolves to the array itself, newest first (filter it directly, no `.entries` field), and a
  compact `data`, when present, is a JSON string cut at 500 characters: don't parse it; read with `full: true` to get
  `data` as the stored object. `search` returns hits with about 200 characters around the match instead. Limits default to 100 and are
  clamped to 1–1000; page `entries` with the oldest returned id as the exclusive `before`. There is no `around` or
  `from`/`to`: read the entries up to an id with `before: id + 1`.

```js
// Where did a phrase come up? Each hit names its conversation and entry id.
const hits = await ultimate.search('id must identify a child', {
  kinds: ['pi.tool-result'],
  limit: 20,
})
text(hits.map((h) => `#${h.conversation}/${h.id} ${h.excerpt}`).join('\n'))

// What led up to one hit: the 10 entries up to and including #45/22364, oldest first.
const before = await ultimate.entries(45, { before: 22364 + 1, limit: 10 })
text(
  before
    .reverse()
    .map((e) => `${e.id} ${e.kind} ${e.tool ?? ''} ${(e.text ?? '').slice(0, 300)}`)
    .join('\n'),
)

// One entry whole (tool call arguments, the full result): full: true, limit: 1.
const [call] = await ultimate.entries(45, { before: 22301 + 1, limit: 1, full: true })
```

- `ultimate.trace(query)` and `traceTree(id)`: recorded service, action, reactor, tool and model calls.
- `ultimate.doc(kind, conversationId?, options?)`: an exported document or `pi.agent`/`pi.inbox`/`pi.live`/`pi.usage`.

### Other projects

`system`, `conversations`, `entries`, `search`, `trace`, `traceTree`, `doc` and `agents` take `{ project, machine? }` and then read that
project, read-only; `doc` there reads conversation 1 unless one is named. `project` is a name (`my-app`) or a key
(`github.com/acme/my-app`), case-insensitive. Only a running instance answers, found in this order:

- this project reads its own storage;
- another running project on this machine answers over loopback (`ultimate.projects()`'s URL);
- a project in the user's `remotes` (`{ <machine>: { <project>: url } }`; see [settings](../../docs/settings.md))
  answers at that URL, and a project listed on several machines needs a `machine`.

The call is the target's `codemode.read {op, args}` action, sent with the target's own `Origin`; on the tailnet,
Tailscale Serve's identity header and `tailscale.allow` admit it, as for the UI. Nothing falls back to a copy: an
unreachable machine or unknown name fails with a sentence naming it. Answers are capped at 1 MiB of JSON. Locating
the instance lives in `lib/remote.ts`, shared with `message {to: 'project:<name>'}` (see
[Messages](../messages/README.md#other-projects-ultimates)).

## Writes from scripts

Agents may change any harness state. Three script-only tools (`callers: ['tools']`, `replay: 'unsafe'`, so a restart
never runs one twice) do it:

- `tools.action({ extension, action, args? })` calls an extension action on behalf of this conversation, resolving to
  its JSON result or rejecting with its error; every action the UI calls is open to it. Its summary sends the summary
  model only the extension and action, never the arguments, which can hold a secret.
- `tools.setDoc({ kind, value, conversationId? })` replaces a conversation document (any kind `ultimate.doc` reads) in
  one harness commit.
- `tools.sql({ query, params? })` or `tools.sql({ statements: [{ query, params? }, …] })` runs SQL on `state.sqlite`
  through the harness's own connection and queue, in one transaction that rolls back when a statement fails, and
  returns the rows (a list per statement, at most 10,000 each). SQLite's authorizer refuses transaction control,
  savepoints, `ATTACH` and every pragma but the schema reads (`table_info`, `index_list`, …), and text after a query's first statement is an error, so a failed batch
  never leaves part of it committed. The running harness caches documents, conversations and tasks and does not see
  raw writes to their tables: change those through `setDoc` or an action.

Side effects of actions and nested tools are not rolled back when the script fails.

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
