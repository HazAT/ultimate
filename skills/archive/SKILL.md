---
name: archive
description: Shelve a feature the user may not continue (an unlanded branch, a tabled spike or assessment) as a reference entry in git, a local ref and an archive memory, then conclude it; or look an archived feature up later with what changed since. Use when the user says "archive this", agrees to archiving you suggested, or asks about an archived feature.
---

# Archive

An archive entry is a reference, not a revival: it keeps why a feature was wanted, where it stopped, the conversations
behind it and its last commit, so a later rebuild starts informed. Never replay the old branch or conversation onto
the target.

Each archived feature has three parts:

- `.ultimate/archive/<slug>.md` in the project's repository, plus one line in `.ultimate/archive/README.md`.
- `refs/archive/<slug>`, a local ref that keeps the branch's last commit reachable. It is never pushed: an unlanded
  branch never passed the lander's checks.
- An `archive` memory `<slug>` that points to the file, so it shows under Archived in the Memory tab and memory
  queries find it.

## Archiving a branch

1. **Gather.** Read the branch's own words rather than retelling them:
   - its abstract and report: codemode `ultimate.entries(<root>)` (the tally) and `ultimate.entries(<id>, {limit: 40})`;
   - its checkout: `tools.action({extension: 'workspaces', action: 'info', args: {id}})` → `branch`, `base`, `tip`;
   - its subagents and earlier branches on the same feature: `ultimate.conversations()` and `ultimate.search(<name>)`;
   - the active chapter's name: `active` in `chapters.json` next to the `chapters/` folder of the database path in
     `ultimate.system()` (a home without `chapters.json` is `the-beginning`).
2. **Pick a slug**: kebab-case, at most 48 characters, the feature's name (`whiteboard`). If
   `.ultimate/archive/<slug>.md` exists, update that entry instead of adding another.
3. **Keep the commit.** In the source repository:
   `git update-ref refs/archive/<slug> <tip>` (use the branch tip; when the branch has no commits of its own, skip the
   ref and write `Ref: none, nothing committed`). Check it with `git rev-parse refs/archive/<slug>`.
4. **Write the entry** `.ultimate/archive/<slug>.md`:

   ```markdown
   # <Feature name>

   Archived <YYYY-MM-DD> · ref `refs/archive/<slug>` (<short sha>) · base `<short base sha>` on `main`

   ## Why

   What the user wanted and why, in their words where they gave them.

   ## Where it stopped

   What exists, what works, what was left open, and why it was shelved.

   ## Decisions

   The decisions taken and the alternatives rejected, one line each.

   ## Touched

   The files and dependencies it changed (`git diff --stat <base>..<ref>`), and libraries with their versions.

   ## Conversations

   - `<chapter>#<id>` title: what happened there.
   ```

   Link to conversations; never copy transcripts. Keep it to what someone needs months later.

5. **Index it.** Add `- [<Feature name>](<slug>.md): one line, archived <date>` to `.ultimate/archive/README.md`
   (create it with a `# Archive` heading and one sentence on what it holds). Commit both files on the target branch
   the way the project commits `.ultimate/` configuration.
6. **Remember it.** `remember {ops: [{op: 'add', slug: '<slug>', kind: 'archive', line: '<Feature>: <why, where it
   stopped> → .ultimate/archive/<slug>.md', body: '<three or four lines: why, state, ref, conversations>', source:
   '#<id>/<entry>'}]}`. Update an existing memory with the same slug instead.
7. **Conclude** the branch: `tools.action({extension: 'conversations', action: 'conclude', args: {ids: [<id>]}})`.
   Its checkout is released; its unmerged branch stays, and the archive ref keeps the commit after that is gone.
8. Tell the user in one line: what was archived, the file and the ref.

## Looking an archived feature up

Read the memory, then `.ultimate/archive/<slug>.md`. Only when the user wants to pick it up again or asks what changed,
compute the delta from its base to today:

```bash
git log --oneline <base>..main -- <touched paths>
git diff --stat <base>..main -- <touched paths>
git diff <base>..main -- pnpm-lock.yaml package.json   # dependency changes; use the project's own manifests
git show refs/archive/<slug>:<path>                    # the archived code, read-only
```

For a library it used, compare the version in the entry with today's and read the library's changelog for that range.
Open the linked conversations with `ultimate.entries(<id>, {chapter})` (`chapter` for an older chapter). A rebuild
starts fresh from main as a new branch, with the entry and the delta in its prompt.

## Dropping it for good

When the user no longer wants it: delete the memory, the file and its index line (commit), and
`git update-ref -d refs/archive/<slug>`.
