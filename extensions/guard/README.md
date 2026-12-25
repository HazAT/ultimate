Refuses `read` and `bash` calls that name a credential file, and rewrites credential-shaped values in every tool result before it is committed, so no password reaches the transcript or a backup. A fence, not a wall.

## What it refuses

A `read` whose path, or a `bash` command naming a file, that holds credentials:

- `.env` and its variants (`.env.local`, `.env.production`).
- any name containing `secret` or `credential`, such as `secrets.yaml` or `credentials.json`.
- keystores: `*.p12`, `*.pfx`, `*.jks`, `*.keystore`.
- `*.properties`, except `gradle.properties`.

The refusal names the file and the fix: read only its key names with `grep -oE '^[A-Za-z_.]+=' file`, which the fence
lets through. A value an agent needs comes from the user.

`~/.ultimate/secrets.json`, the user's secret store, is not listed above because `coding-tools` already refuses it with
a message saying where the user manages secrets; the guard stays out of the way so that message wins.

Hooks run on nested calls too, so a `codemode` script reaching `read` or `bash` is refused the same way.

## What it rewrites

In every tool result, and before the result is committed to the journal: `KEY=value`, `password: value`,
`set -e --password value`, `--password=value`, `storePassword=…`, `"password": "…"` when the key or flag names a
password, pass, secret, token, API key or credential. The name is kept, the value becomes `[redacted]`.

It rewrites the text the model reads and the diagnostics, and the strings in a result's `details` and
`structuredOutput` — `bash` keeps its output there too, and a nested call's result is journaled in its caller's
document.

## Limits, accepted

- **False positives.** Documentation that shows an example credential, or a command that merely names a file (a
  `git commit -m "add .env.example"`), is refused or rewritten. Say so in the report rather than working around it.
- **It is a fence, not a wall.** A script that builds the name at run time (`cat ".en""v"`), or a `grep` with an
  `-o` pattern that prints whole lines, passes. That is why the rewrite covers every result: what the fence misses, it
  does not persist.
- The patterns are the shapes this repository and its projects use; they are not entropy heuristics, and a credential
  in a shape they do not name (a bare JWT on its own line) is not rewritten.

The guard cannot keep a value out of a tool's arguments: a `bash` command that carries a literal password is part of
the model's own call, which the journal keeps as written.
