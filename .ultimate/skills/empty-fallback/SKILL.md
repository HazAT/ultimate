---
name: empty-fallback
description: Fix a file on the no-empty-fallback ignore list in lint/ast-grep/rules/no-empty-fallback.yml, where an error turns into '', [], {}, null or false. Use when the rule flags new code, when a task touches a listed file, or when asked to shrink the list. Delete this skill once the list is empty.
---

# Finish the no-empty-fallback migration

`.catch(() => '')` makes a failure look like a real answer. In #378 a broken git config made `git worktree list`
fail, the empty list read as "checkout missing", and every tool was blocked with the wrong reason (fixed in 648575c38).

## Pick one replacement per match

Decide what the failure means at that call. A codemod can't: someone has to say what the caller should see.

| The failure means                                   | Write                                                                       |
| --------------------------------------------------- | --------------------------------------------------------------------------- |
| Something went wrong the caller must hear about     | No catch. Let it throw, or rethrow with a message that names the fix.       |
| A known, expected case (missing file, no branch)    | `.catch(ignoring(isMissing))` or a narrow check that rethrows anything else |
| "None" is the honest answer for any failure         | `.catch(meansNone)` and handle `undefined` at the caller                    |
| A browser read where the last value stays on screen | `.catch(keepLast)`                                                          |

All helpers come from `lib/errors.shared.ts`. For example, `git symbolic-ref --quiet HEAD` exits 1 on a detached
HEAD, which is an answer, not an error: `.catch(meansNone)` and `if (!ref)`. A failed `git worktree list` is an
error: let it throw.

## Never

- Swap `.catch(() => '')` for `try { … } catch { return '' }`. The rule bans both shapes.
- Add a file to `ignores`. The list only shrinks.
- Change a public function's signature to dodge the rule without updating its callers.

## Steps

1. Fix every match in one file.
2. Delete that file's line from `ignores`.
3. Run `pnpm grep` and the tests for that file.
4. When the last line is gone, delete this skill in the same commit.
