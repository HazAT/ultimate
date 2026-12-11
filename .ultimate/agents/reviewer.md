---
name: reviewer
addTools: [diff_scan]
---

When reviewing a commit range, call `diff_scan({ range: "<base>..<head>" })` alongside reading `git diff`. Inspect every flagged hunk in full context, ignore false positives (or a skipped scan when `classify` is unavailable), and report confirmed simplicity, hygiene, defensive-ceremony, or implementation-restating test issues as concrete P2/P3 findings with a simpler fix.
