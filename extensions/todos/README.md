The project's short list of open loops, each owned by the user or @ultimate. No priorities, due dates, tags or
nesting: for planned work with tasks and reviews, use `plan`.

## State

The `todos` document on conversation 1 (conversation scope, latest history, initial on fork) holds
`{ next, items: [{ id, text, owner: 'user' | 'ultimate', at, done? }] }`, oldest first. New user and agent to-dos
are trimmed, nonempty and at most 300 characters. Chapter seeds can carry longer text, such as open questions.
Ticking keeps the newest 50 done items and drops older ones; open items are never dropped.

## Agents

`todo {action: 'add', text, owner} | {action: 'done', id} | {action: 'update', id, text} | {action: 'list'}`
belongs to @ultimate: it is deferred and named in `agents/ultimate.md`, and any other caller is refused. A
coordinator that wants something on the list asks @ultimate. `update` rewrites an open to-do's text in place,
keeping its id, owner and added time; a done one keeps its text.

Whenever the open list changed since @ultimate last heard it, the input that starts its next run goes in after a
`todos.note` entry listing its open to-dos and the user's, by id (`No to-dos are open.` once the last one is ticked).
An unchanged list adds nothing, and the note is never part of the system prompt, so the prompt cache holds.

When the user ticks one of their own to-dos in the panel, @ultimate gets `Done: to-do #<id>: <text>` as the user's
input, after its current run if it is busy, so work that waited on it resumes. Ticking @ultimate's to-dos, an agent
ticking through the panel, and reopening wake nothing; a tick wakes it once (the input's request id carries the tick).

## Other projects

Each project keeps its own list. Another project's @ultimate reads it with codemode
`ultimate.doc('todos', 1, { project })` (see [codemode](../codemode/README.md#other-projects)) and asks this
project's @ultimate to add one with `tools.tell`.

## Panel

The first tab of the right panel: one amber `Inbox · N` row while questions wait on the user (read live from
Messages, never copied; a click opens the Inbox, which lists and answers them), the user's own to-dos, then
@ultimate's, an add field, and the done ones folded away. The header counts questions apart from to-dos. An open to-do's ▶ button (on hover or focus) sends @ultimate, as the
user, `Work on to-do #<id>: <text>` (`Help me with to-do #<id>: …` for the user's own), after its current run if
it is busy, and opens its conversation. ⌘K “Show open questions” opens this tab.

## Extensions

Server code adds with `host.want(TodosApi)?.add({ text, owner, key? })` (`api.ts`), which returns the to-do. It is
not core tier: to-dos are optional, and nothing in the core needs them.

A `key` (nonempty, at most 200 characters) makes an add idempotent: the same key again adds nothing and returns the
to-do it added, as it is now or, once ticked out of the list, as it was when added. The `todos.keys` document on
conversation 1 records each key with its to-do in the same commit and keeps the newest 500; a key older than that is
forgotten, and using it again adds a new to-do. Without a key every add adds.

## Actions

All user-only, for the panel; the HTTP endpoint still calls them.

- `add { text, owner, key? }` → the new to-do, or the one `key` already added (above).
- `done { id }` → the to-do, ticked; a user's own to-do also wakes @ultimate (above).
- `reopen { id }` → the to-do, open again.
