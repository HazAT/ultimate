// The agent's side of a side conversation: the tool that drafts a handoff. It sends nothing and asks no server.
import { described, invalid, obj, str } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { DRAFT } from "./side.ts";

export function draftForUltimate() {
	return defineTool({
		name: DRAFT,
		direct: true,
		scope: "main",
		// A script's arguments are cut in the chat, and the card is made of them.
		callers: ["model"],
		description:
			"Puts a draft of a handoff to @ultimate into this chat, when a person here asks for one or agreed to your offer. It " +
			"sends nothing: the person changes the draft as they like and sends it in their own name, or doesn't, and you are " +
			"not told. @ultimate knows nothing of this conversation, so write what it needs and no more: what is wanted and " +
			"why, what was decided and by whom, what was tried and what came of it, what is still open, the files that matter. " +
			"Not how the conversation went. Everyone who can open @ultimate's chat will read it: no secrets.",
		parameters: obj({
			text: described(str({ min: 1, max: 10_000 }), "The handoff, in Markdown, in the person's language"),
		}),
		replay: "safe",
		execute: async ({ text }, api) => {
			if (text.trim() === "") throw invalid("args", `${DRAFT}: text is empty`);
			return {
				output: [
					{
						type: "text",
						text: "The draft stands in the chat with a button that sends it. Say so in one short line, without repeating it. For another version call this again.",
					},
				],
				details: { draft: String(api.taskId) },
			};
		},
	});
}
