# Game-based client

Archived 2026-11-29 · Ref: none, no isolated branch

## Why

The user wondered whether a different layer could replace the web UI with all the same capabilities: "let's say for
example, we write a small game … in the game, like, I talk to you, you are a character, right? and then you start a
coordinator, where it's like you spawn a robot that does something. at any time, I can go somewhere and then inspect
what's going on and just work with you like this, but from within a game."

## Where it stopped

Investigation only, nothing built; the throwaway proof script was deleted. The user: "its good to know but lets table
the idea we won't go there yet", and dismissed the follow-up card.

- Already reachable outside the browser: a Node script against the running host listed conversations, opened
  `/api/events`, subscribed to a conversation's transcript and extension documents, paged `/history` and called
  extension actions (`POST /api/extensions/:name/actions/:action`). `submit`, `abort`, `configure`, `compact` and
  question answers (`questions/answer`) are the same kind of JSON POST. Conversation parents, branches, busy flags and
  the task graph are in the stream.
- Missing: native renderers for about six kinds (conversation, branch or subagent, question, landing, plan or to-do,
  streaming text), about 100 lines to apply the stream's live updates, and a WebRTC client or server relay for voice.
  Native clients must send an `Origin` header for actions; over the tailnet they go through Tailscale Serve.
- Recommended shape if revived: a Godot 4 scene of about a day in its own project (`~/Projects/ultimate-game` was
  suggested), with a `docs/client-api.md` written after it. Godot over Unity (licence, heavier editor) and Unreal
  (C++, awkward streamed HTTP).

## Decisions

Proposed, tabled (picks 1b 2a 3b, shared by @ultimate):

- 1 client API document: write it after a proof shows what a client needs.
- 2 proof: a throwaway Godot 4 scene in a separate project (or a 100-line terminal client, or none).
- 3 voice: out of scope.

## Touched

Nothing.

## Conversations

- `read-it-back#590239` Assess a Game-Based Client: the investigation, the proof script's output and the tabling.
