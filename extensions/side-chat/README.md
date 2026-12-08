Side chat is a temporary fork you can type or talk to without interrupting the source conversation. Replies are read aloud by default. Open it from the composer of a standing agent (@ultimate or any other) or a branch, or use **Talk it through** to discuss a question with the conversation that asked it.

## Open and talk

- Use **Side chat** above the composer of a standing agent, a top-level conversation configured from a standing agent's definition (such as a per-question chat), or a branch, once it has a finished reply, or press **Tab** there to switch that composer between Normal and Side chat. Each of those conversations has its own side chat; subagents and roots have none. Switching to a conversation with an open side chat shows that one; elsewhere the window keeps its source, which its header names. The command **Side chat: open or hide** (`Ctrl/⌘+Shift+V`) shows or hides the window.
- On the agent surface at 1280 px or wider, the window docks beside its source. It floats on smaller desktops and other surfaces, and opens as a bottom sheet on a phone. On a desktop, the header's **Dock** and **Pop out** buttons move it between the right panel and the floating window. To tuck it away without ending it, use **Side chat: open or hide**; the sidebar's side chat row brings it back.
- Type, click the mic, or use the Talk shortcut to speak. Both go to the same fork, and you can paste screenshots. The microphone and its cues are shared with dictation; playback and speech settings are shared with read-aloud. You can interrupt a reply with a new turn or switch off spoken replies.

## Handoff and ending

A fork starts with the source's last completed input and answer, takes up the source's recent activity as it changes (each catch-up shows as a folded **caught up** line above the turn that took it up, and expands to the digest the model read), and gets its own prompt for thinking things through with you. It can read and do quick checks, but cannot edit files. If you ask it to hand work off, `side_chat_handoff` sends a brief to the source, to a branch on screen, or to another standing agent by `@name`. The brief links back to the chat. The chat stays open unless you ask it to hand off and close; then it ends after its closing reply without sending a second summary.

The window's **X** ends the fork now (no confirmation); it also ends after 20 quiet minutes. If something was decided or left open beyond what was already handed off, a summary card goes back to the source without waking it. The window keeps the previous transcript and shows how it ended. The next typed or spoken turn starts a new fork and carries its summary forward.

## Talk through a question

**Talk it through** on an open question card forks the asker at the question's tool round. It opens the same Side chat window or shows it in the Inbox reading pane. The question stays pinned and can be folded. The two cards share their draft; the assistant may fill it with `draft_answers` but cannot send it. Review the draft and choose **Send answer**. That ends the fork, returns anything worth summarizing, and answers the card once. If the card was answered elsewhere in the meantime, nothing is sent twice.

## Setup

Side chat is on by default and requires `dictation`, `read-aloud` and `page-agent`, which are also on by default. Text only needs a model login. To talk, use a microphone on a secure page and add `OPENAI_API_KEY` in **Secrets** (an OpenAI provider API key can also supply transcription). The setup card tells you what is missing. Gemini models receive the recording on the newest turn and text thereafter; other models receive the transcript.

The side chat is the `side-chat` agent definition in `agents/side-chat.md`: its family (`chat`, `claude-code/claude-opus-5-5` at low thinking, clamped to the model's levels), the tools it may call and its prompt. A fork is offered exactly those tools (plus `ui` and `side_chat_handoff`), never the rest of its source's, so the model never sees a tool it would be refused. It shows in the Agents panel like every agent; edit it there, or move it to another family there or with the family picker in the side chat's prompt box, which writes the same overlay, so the next fork starts on it. A model picked inside an open fork stays with that fork. The server adds who the source is to the prompt, and in Talk it through the card and a narrower tool set (`draft_answers`, read, bash, memory, web search and fetch).

## Extension contract

`refs.ts` defines the `side-chat` actions and the two documents. `side-chat.session` on the root tracks each source's open fork or last ending, all fork ids, `side-chat.fork` holds fork-local state, including transcripts. `side-chat.transcribe` reads a recording from `<home>/side-chat/<fork>/`; `side-chat.quiet` handles inactivity, explicit ending, summary delivery and cleanup. The web facet renders turns, handoffs and summaries, including the formats already in stored history.
