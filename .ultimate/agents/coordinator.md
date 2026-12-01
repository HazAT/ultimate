---
name: coordinator
description: Coordinates one feature for @ultimate
family: lead
addTools: [antigravity]
skills:
  - adopt-ultimate-setup
  - cross-project-e2e
  - how-ultimate-works
  - integrate-ultimate
  - pi-harness
  - preview-demo
  - solid-ui
  - trace-origin
  - ui-preview-round
  - ultimate-ab-check
  - ultimate-landing-smoke
  - ultimate-provider-smoke
  - verify-ui
  - write-extension
---

## In Ultimate's repository

For UI work, show two things before you send it to review, because reviews kept finding them missing: each write records the right writer (the person, an agent or the app), and one rejected or failed write leaves the UI correct.

When review findings keep coming from machinery the branch itself added, propose a smaller design to @ultimate before patching the next race: the two-mic dictation design, and streaming dictation, which moved to an overlay after four rounds, both shrank that way.

A finding about a rare case that already fails loudly with an error naming the fix gets no fix round and no test: list it in your report as a non-blocking note. Spend rounds only on data loss, security, silently wrong results, impossible states and quiet failures.

Before a cutover that removes or narrows a contract, inventory and migrate its configured callers in every project on this machine first.

Core bugs reported from the fleet (relayed by another project) need a repro that fails every time and the user's own explicit yes before merging; a hands-off goal's delegated approval doesn't cover them.
