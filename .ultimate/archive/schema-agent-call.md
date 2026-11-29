# Schema-validated agent call for codemode

Archived 2026-11-29 · Ref: none, no isolated branch

## Why

Picked by the user after a comparison with Pi's p2 app: a codemode call that returns parsed, validated JSON from an
agent, sending a bad answer back to the same agent up to 3 times (p2's `tools.agent`, `apps/p2/docs/workflows.md`). It
would let scripts build fan-out-and-verify, draft-and-judge and fix-until-green workflows.

## Where it stopped

Assessment only, nothing built. The user picked "Skip it for now", noting "nothing for now".

- Honest finding: no Ultimate code parses agent prose, so it deletes nothing; its value depends on follow-ups.
- What exists: `subagent` already works in codemode and is safe to re-run; codemode passes a tool's
  `structuredContent` through as an object; `@earendil-works/pi-schema` has `compile(...).check/errors`. p2's tool
  lives in the p2 app (about 180 lines), not in Pi.
- Recommended shape: a `schema` option on `subagent start`, foreground only: parse (allowing a code fence), validate,
  send the first errors back to the same child, up to 3 attempts, return `structuredContent`. About 80 lines in
  `extensions/subagents/server.ts`, one core test, about 25 lines of docs. Retries keyed by fixed request ids and the
  attempt count in `api.memo`; interrupted codemode scripts still don't resume.
- Where it would pay: the review team lead merging findings as JSON, and dream passes reporting findings as JSON so
  checking them becomes a filter.

## Decisions

- 1c: skip it for now (proposed 1a, a `schema` option on `subagent`; rejected 1b, a separate p2-style `agent` tool,
  about 250 lines plus UI duplicating `subagent`).
- Not reached: 2a, option plus docs with review team and dream passes as follow-ups; 3a, accept non-resuming scripts.

## Touched

Nothing.

## Conversations

- `read-it-back#579999` Assess a Schema-Validated Agent Call for Codemode: the assessment and the "skip it" answer.
- `read-it-back#579859`: the p2 comparison it came from.
