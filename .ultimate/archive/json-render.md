# json-render for existing UI

Archived 2026-11-29 · Ref: none, no isolated branch

## Why

The user asked where vercel-labs/json-render would make existing functionality better: "can you assess what you would
want to use https://github.com/vercel-labs/json-render for? it seems powerful, what could we use it for? and ideas -
and not net new but how we can existing functionality better/robust/richer".

## Where it stopped

Assessment only, nothing built and no dependency added. The user: "ok do nothing, table this".

- json-render: a generative UI kit. A Zod catalogue of components becomes a system prompt, the model emits a flat JSON
  spec, a `<Renderer>` draws it; it adds `$state`/`$cond`/`$template` and streams JSON patches. Apache-2.0, pre-1.0
  (v0.22.0 on 2026-11-08), roughly 100 KB gzip with Zod, a second schema system next to `pi-schema`/TypeBox, and React
  only at the time.
- Finding: the renderer's `codeBlocks` registry (then `web/src/sdk/registry.ts:135`) already turns a fenced block of a
  named language into a component, unused by any extension. That covers richer agent reports and option previews with
  no dependency, survives durable replay as plain text and degrades to readable JSON.
- Smallest proof proposed: one extension registering a `card` code block (title, status, rows, links) from our UI kit,
  plus one line in the coordinator instructions telling it to use the block for its final report; about 80–120 lines,
  previewed before landing.

## Decisions

Proposed, tabled before an answer (picks 1a 2a 3a, shared by @ultimate):

- 1 json-render: don't add it.
- 2 richer reports: a `codeBlocks` card spike, previewed (or leave reports as Markdown).
- 3 question cards: keep the fixed schema, which push Approve and answer routing depend on (rejected: free-form specs).
- Rejected outright: tool and entry renderers, PR Triage and Memory layouts, one JSON for push and card.

## Touched

Nothing.

## Conversations

- `quiet-foundation#528313` Assess json-render for Existing UI: the assessment and the user's "table this".
