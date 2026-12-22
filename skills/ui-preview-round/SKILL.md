---
name: ui-preview-round
description: Run a preview round for UI work that lands only with the user's approval (polish, a new card, a panel, anything the task says to preview first). Use when a branch must show the user a running preview, collect approval, and only then workspace submit.
---

# A preview round

UI polish lands only when the user approved it on a running preview. Checks, a review or your own screenshots are not
approval, and one approval covers one round. On a hands-off goal @ultimate approves in the user's place, from your
screenshots: send them with the request.

1. **Commit the round** in your branch. A preview runs your checkout as it is on disk; committing keeps each round
   recoverable.
2. **Start the preview**: `instance start` (or `instance start {subagent: <id>}` for a designer's worktree). It is a
   clean Ultimate with an empty database and a private copy of your user config (`docs/running.md`); open pages switch
   to a rebuilt UI about 2 s after a `web/` or `extensions/` file changes. A change in `server/` or `shared/` needs `instance stop` and a new `start`.
   When the user wants to try a flow themselves, leave them an untouched instance and the exact first prompt to paste.
3. **Seed it like a user**: open @ultimate (the first row of the sidebar) and send real prompts until the state the user should
   judge exists: a long transcript, a running tool, a skill run, an error. Never fake state by writing entries; drive
   it as `verify-ui` describes (`send`, then `until`).
4. **Look first yourself**: follow the `verify-ui` skill. Fix what is off before you ask anyone.
5. **Ask for approval** the way your instructions ask decisions, with the screenshots as `images`. Open the card's text with the preview as a clickable link (the
   tailnet URL from `instance` list's `tailnet` field when there is one, so it opens on the phone too; the local URL otherwise):
   screenshots alone are not a preview. Then what changed, a short numbered "what to try" naming the conversation you seeded, the review state (the
   reviewed `base..head` and its verdict, or "preview first, review before submit"), and a choice question (approve as
   is, or change something). Review never has to come before a preview. When the change depends on a real device
   (phone, real mic, real playback, on-screen keyboard), name each such check as **confirmed**, **simulated only** or
   **not checked**: a desktop preview cannot show them, so say which one the user still owes.
   Every round asks with `ask` and that choice card, never as plain text in a final answer: only a card reaches the
   user's Inbox, and a final answer that says "say approve here" gets no answer.
   Previews are process-local: a host restart stops them, and a card still links the dead URL. Before you post a card,
   after any host restart, and whenever you are woken while a card waits, check that the link answers:
   `curl -sfo /dev/null --max-time 5 <url>`. If it fails, `instance start` again, seed it again, and post a new card with
   the working link (the tailnet https URL when there is one); say that the earlier link is dead.
6. **Iterate**: each change is a new commit and a new round, asked again with a card as in step 5, follow-ups after
   "change something" included; keep the same preview running. When the user says the preview behaves oddly, repeat
   their action on every seeded example it applies to before you explain it or suggest they did something else.
7. **On approval**: remove anything only the preview needed, `instance stop`, run the review if it has not run, then
   `workspace submit` with the divergence and the reviewed range. Report the landing in your final answer.
