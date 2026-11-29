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
   - its root: codemode `(await tools.action({extension: 'lineage', action: 'info', args: {id}})).root`;
   - its abstract and report: `ultimate.entries(<root>)` (the tally) and `ultimate.entries(<id>, {limit: 40})`;
   - its checkout: `tools.action({extension: 'workspaces', action: 'info', args: {id}})` → `source` (the repository),
     `branch`, `base`, `target` and `path`. A removed checkout still returns its record: its `path` is gone, but its
     branch may remain in `source`. When `info` returns `null` (an assessment, a conversation that never had a
     checkout), there is no isolated branch: skip the status, ref and delta steps, write `Ref: none, no isolated branch`
     in the entry (describe any changes its report names in the shared checkout), and
     commit the entry in the repository and branch the conversation's project commits `.ultimate/` to (ask when that
     is ambiguous);
   - its subagents and earlier branches on the same feature: `ultimate.conversations()` and `ultimate.search(<name>)`;
   - the active chapter's name: `active` in `chapters.json` next to the `chapters/` folder of the database path in
     `ultimate.system()` (a home without `chapters.json` is `the-beginning`).
2. **Check for uncommitted work** when `<path>` still exists: `git -C <path> status --porcelain`. When it shows changes, ask the user whether to
   commit them on the branch first; otherwise the entry says plainly that uncommitted work is not in the archive.
3. **Pick a slug**: kebab-case, at most 48 characters, the feature's name (`whiteboard`). Before writing anything, check
   `memory {root: <root>}`, `.ultimate/archive/<slug>.md` and `git -C <source> rev-parse --verify -q
   refs/archive/<slug>`. Reuse the slug only when the memory, if it exists, is of kind `archive` and points to this
   entry, and the entry and ref, if they exist, are this feature's archive (then update them). Any other memory with
   that slug, even a decision about the same feature, stays untouched: choose another slug (`<slug>-archive`).
4. **Keep the commit.** Resolve the tip from the named branch, never from the checkout's `HEAD`:
   `tip=$(git -C <source> rev-parse --verify -q refs/heads/<branch>)`; when the branch is gone (merged and deleted),
   keep an existing `refs/archive/<slug>` of this feature as it is, or else write `Ref: none, branch gone`. When the branch has no commits beyond `base`
   (`git -C <source> rev-list --count <base>..<tip>` is 0), skip the ref and write `Ref: none, nothing committed`.
   Otherwise `git -C <source> update-ref refs/archive/<slug> <tip>`, and check it with `git rev-parse`. Never push it:
   an unlanded branch never passed the lander's checks.
5. **Write the entry** `.ultimate/archive/<slug>.md`:

   ```markdown
   # <Feature name>

   Archived <YYYY-MM-DD> · ref `refs/archive/<slug>` (<short sha>) · base `<short base sha>` on `<target>`

   ## Why

   What the user wanted and why, in their words where they gave them.

   ## Where it stopped

   What exists, what works, what was left open (and any uncommitted work not archived), and why it was shelved.

   ## Decisions

   The decisions taken and the alternatives rejected, one line each.

   ## Touched

   The files and dependencies it changed (`git diff --stat <base>..refs/archive/<slug>`), and libraries with their
   versions.

   ## Conversations

   - `<chapter>#<id>` title: what happened there.
   ```

   Link to conversations; never copy transcripts. Keep it to what someone needs months later.

6. **Index it.** In `.ultimate/archive/README.md` (create it with a `# Archive` heading and one sentence on what it
   holds), add or replace the line for `<slug>.md`: `- [<Feature name>](<slug>.md): one line, archived <date>`. Commit
   both files on the target branch the way the project commits `.ultimate/` configuration.
7. **Remember it.** `remember {root: <root>, ops: [{op: 'add', slug: '<slug>', kind: 'archive', line: '<Feature>: <why,
   where it stopped> → .ultimate/archive/<slug>.md', body: 'See .ultimate/archive/<slug>.md.', source:
   '#<id>/<entry>'}]}`; use `op: 'update'` only when step 3 found this entry's own `archive` memory.
8. **Conclude** the branch: `tools.action({extension: 'conversations', action: 'conclude', args: {ids: [<id>]}})`.
   The result's `kept` names the checkouts it left in place (uncommitted or unlanded work, a busy or kept
   descendant); report those as they are. Its unmerged branch stays; the archive ref keeps the commit after the branch is gone.
9. Tell the user in one line: what was archived, the file and the ref, and any checkout Conclude kept.

## Looking an archived feature up

Read the memory, then `.ultimate/archive/<slug>.md`. Only when the user wants to pick it up again or asks what changed,
compute the delta from its base to today's target (the branch the entry names after `on`):

```bash
git log --oneline <base>..<target> -- <touched paths>
git diff --stat <base>..<target> -- <touched paths>
git diff <base>..<target> -- pnpm-lock.yaml package.json   # dependency changes; use the project's own manifests
git show refs/archive/<slug>:<path>                        # the archived code, read-only
```

For a library it used, compare the version in the entry with today's and read the library's changelog for that range.
Open the linked conversations with `ultimate.entries(<id>, {chapter})` (`chapter` for an older chapter). A rebuild
starts fresh from the target as a new branch, with the entry and the delta in its prompt.

## Dropping it for good

When the user no longer wants it: delete the memory, the file and its index line (commit), and
`git update-ref -d refs/archive/<slug>`.
