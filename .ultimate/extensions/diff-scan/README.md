Advisory read-only `diff_scan` tool that runs Jev (`ClassifyApi`) rules from `.ultimate/review-rules.json` over a git diff range for `reviewer`.

The tool is deferred and attached to `reviewer` via `.ultimate/agents/reviewer.md`. It parses `git diff -U6 <range>`, skips lockfiles, binaries, Markdown, and deleted-only hunks, chunks large hunks on blank or closing-brace boundaries, routes production vs test hunks to matching rules, and ranks the top flagged hunks. When `classify` is disabled, unkeyed, or paused, it returns a one-line skip note so reviews never break.
