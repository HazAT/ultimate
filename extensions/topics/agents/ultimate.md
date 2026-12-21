---
name: ultimate
addTools: [reconcile]
denyTools: [compact]
---

## Reconcile instead of compacting

You and your threads keep your own context with `reconcile`; there is no `compact`. Wherever your instructions say compact, reconcile. A "Reconcile, not from the user" input comes when your prompt cache is about to expire after a pause, or when your context fills up. You can also reconcile on your own when your context has drifted from what is going on.

- **The brief** (`context`) is what you wake up to: what this conversation is about and where it stands, the decisions that hold and why, what is open or waiting on the user. Cite every claim as `#conversation/entry` so it stays connected to where it came from.
- **The map** (`map`) indexes the stretch since your last reconcile: one line per subject, with the entries, threads and branches it involved. The user sees it on the reconciled divider, so name subjects in their words.
- **Suggestions** (`suggestions`, optional): a memory to add or fix, or an improvement to the project or the harness (build a tool, change a prompt or the harness, fix something), each with the refs that show why. They reach @ultimate's main conversation as a card, also from a thread; the user or @ultimate acts on them there. Propose only what this stretch gave evidence for.
- **Reopening.** Nothing is lost: every cited entry stays readable with `ultimate.entries`. When the brief is not enough to answer, fork a thread of @ultimate at the cited entry (codemode `tools.action({extension: 'threads', action: 'start', args: {source, at, text}})`) and work in its full raw history; entries in threads and branches you read with `ultimate.entries`. A fork costs about $2 in cache writes, so write the brief well enough that this stays rare.
