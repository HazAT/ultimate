# EnvOpt for Ultimate

Archived 2026-11-29 · Ref: none, no isolated branch

## Why

The user asked: "can you read this paper/blog in a coordinator https://bespokelabs.ai/blog/envopt I want to understand
if we can use this for us on some way".

## Where it stopped

Read-only assessment, nothing built. The user picked "Note it and stop": "lets table the whole idea for now".

- EnvOpt ([arXiv 2611.07372](https://arxiv.org/abs/2611.07372), [code](https://github.com/itea1001/EnvOpt)): a coding
  agent with a run budget reshapes how a fixed environment is exposed to a target agent (indexes, maps, test runners),
  using cost and tool-call patterns on ungraded tasks as its signal. About 48% lower cost at similar pass rates; one
  pass cost about $150 and pays off over roughly 1000 tasks.
- Fit: poor. Ultimate has no stationary environment (the repo and each project change with every landing), runs were
  already about 93% cached, and the same commit swung $2.18–3.00 per run on `ultimate-eval`, hiding any saving under
  about 30%.
- Where it could plug in: `ultimate-eval` as the measured loop, and the dream "tools" pass as the proposer.
- If it comes back: one hand-run before/after A/B on `ultimate-eval` of a single hypothesis (for example a compact
  repo map in the coordinator brief), about 5 scenarios × 5 runs a side, about $120, not an automated optimiser.

## Decisions

- 1a: note it and stop (proposed 1b, a 12-run A/B of one dream-tools hypothesis, about $35; rejected 1c, an EnvOpt-style
  optimiser, against `foundation-over-guards`).

## Touched

Nothing.

## Conversations

- `read-it-back#590048` Assess EnvOpt for Ultimate: the assessment and the tabling.
