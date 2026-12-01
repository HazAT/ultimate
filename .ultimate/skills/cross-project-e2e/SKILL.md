---
name: cross-project-e2e
description: Test Ultimate end to end through another of the user's projects (another project's @ultimate, its branches and UI) with tools.tell and project reads. Use when a change must be proven in a project other than Ultimate itself, or when asked to have another project's @ultimate do something and watch it.
---

# End-to-end test through another project

Only @ultimate can `tell`; a branch asks @ultimate to run this.

1. **Find the project and its URL**: codemode `ultimate.projects()` lists projects with their running instances and
   tailnet URLs. A project that is not running cannot be told anything; say so.
2. **Tell it what to do**, as a user would, in one self-contained message:
   `tools.tell({ project, text: 'Start a branch that …; tell the ultimate project the result when it lands.' })`, then
   end your turn. A tell is one-way: the result comes back as that project's own `tell`, and a tell that cannot be
   delivered fails at once (`extensions/messages/README.md`, "Other projects' Ultimates").
3. **No result**: nothing waits on a tell, so when the next relevant input finds no result, read the other project
   directly (step 4); work there that ended without telling back is a bug to report.
4. **Watch it** with read-only calls: `ultimate.conversations({ project })` to find the branch,
   `ultimate.entries(id, { project })` for what it did, `ultimate.trace({ project })` for why something did not happen.
5. **Look at its UI** through a coordinator branch: you have no `browser` or `screenshot` tool. Start a branch that
   checks that project's tailnet URL with the `verify-ui` skill and reports back with its screenshots; read its
   report.
6. **Clean up**: ask it (another `tell`) to conclude test branches and delete scratch automations; to-dos it added at
   your request come off with them.

Never change another project's files or settings yourself; its @ultimate does, on request.
