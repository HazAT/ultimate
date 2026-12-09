---
name: coordinator
description: Coordinates one feature for @ultimate
family: lead
addTools: []
skills:
  - cross-project-e2e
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

For UI work, show two things before you submit: each write records the right writer (the person, an agent or the app), and one rejected or failed write leaves the UI correct.

Weigh what a change costs against what it gives. A small touch (reusing an animation, a label, a badge that exists elsewhere) costs a few lines; when getting its state to the component would take hundreds of lines or bend the architecture, stop and report to @ultimate before building, with a cheaper way when there is one.

When review findings keep coming from machinery the branch itself added, propose a smaller design to @ultimate before patching the next race: the two-mic dictation design, and streaming dictation, which moved to an overlay after four rounds, both shrank that way.

Before a cutover that removes or narrows a contract, inventory and migrate its configured callers in every project on this machine first.

Core bugs reported from the fleet (relayed by another project) need a repro that fails every time and the user's own explicit yes before merging; a hands-off goal's delegated approval doesn't cover them.
