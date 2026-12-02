ShowMe tries the feature on a branch's running preview as a fresh user and records a narrated walkthrough for its question card.

ShowMe is off by default. Enable `showme` in `extensions.enable` for a project that uses Ultimate previews. It records once per reply-expected question a preview-owning branch sends to the user. The agent starts in a fresh conversation, with only `browser` and `showme_save`. Its first input is a rewritten brief, excerpts quoted in the branch intent, text the person submitted in the branch before the question, a `/skill:` command as typed rather than its expanded skill (an expansion without the typed text, such as a merged steer, is left out), earlier question texts with the recorded answers verbatim (no option details or previews), and the preview URL. The recorder gets no branch transcript. Recording uses the preview itself and can change its state.

The `showme.scripts` document on the asking branch holds the walkthroughs by message id. Steps refer to visible control labels, kind and row text, never browser refs. `repair { conversation, message, step, reason }` starts a fresh attempt with the original input, old route and zero-based broken step. It replaces the recorded steps on success and marks the step broken on failure.

To verify on a real preview, start one from a branch with a simple visible change. In that branch, ask the user a reply-expected question about the change. The ShowMe child should start once; after it settles, the branch's Documents tab should show a `ready` walkthrough in `showme.scripts`, or `stuck` with what the recorder could not do.

## On the card and in the preview

Under a question card, beside the Reel chip, one row shows the message's walkthrough: `ShowMe is recording a walkthrough…` with a spinner, `Show me · N steps` (`· route changed` after a repair, `· preview stopped` when the preview no longer runs), an amber `ShowMe couldn't use it: …` with **Show what it tried**, or an amber `Step N broke: …` while it is repaired (`finding a new route…`) or after the repair failed.

**Show me** frames the recorded preview through instance's `ui.solid.tsx` (its tailnet URL on the host's tailnet page). Only embedded previews mount a runner. It responds only to its parent window from an origin passed by the host that started the preview. Each message carries a replay id, so a stopped replay's reply cannot finish a later one.

The runner waits for the surface and its reads, then for the target control. It matches the exact label, then the label with numbers ignored when the saved kind matches, then the kind on the same row. A saved row must match in every case. The runner glides a cursor to the control, acts through the page's agent bridge, and waits up to 10 seconds for `expect`. The parent speaks the line through read-aloud and waits for both speech and the runner's reply before the next step.

The strip under the title bar shows `n/N`, the line, Pause/Resume and Stop. Stop cancels pending steps and leaves the preview framed. If the frame is lost, the strip reports it without retrying an unacknowledged step. A step the runner reports broken stops replay and calls `repair` with the zero-based step and reason.
