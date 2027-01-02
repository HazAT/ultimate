// How @ultimate's own conversation, a project's or the one above all projects, starts afresh: with nothing of what was
// said in its context, only the prompt and tools as they are now, the memory, <now> and a handoff. All of it stays in the
// transcript and searchable. `compact` has @ultimate write the handoff itself; where its context fills in the middle of a
// run, Durable summarizes all of it and starts anew from that summary (`fresh`).
import { described, forbidden, obj, str } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { CompactionTask, defineExtension, hook, LiveDoc, ResetEntry } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { FreshEntry } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";
import { BACK, freshText } from "./prompt.ts";

/**
 * The tool `compact`, and the extension that has a compaction of the same conversations start afresh. `isOwn`: whether
 * a conversation is the main one of @ultimate's session.
 */
export function freshStarts(isOwn: (conversation: string) => boolean) {
	const tool = defineTool({
		name: "compact",
		direct: true,
		scope: "main",
		// A script can't end the run.
		callers: ["model"],
		description:
			"Starts your conversation afresh, as a new session does: after this step the run ends, and you go on with the " +
			"prompt and tools as they are now, the memory, <now> and your `handoff`, and nothing else of this conversation. " +
			"All of it stays in the chat and can be searched and read (pi__context__tools). Finish what you are doing first.",
		parameters: obj({
			handoff: described(
				str({ min: 1, max: 20_000, pattern: "\\S" }),
				"For yourself, all you need to go on: the goals and their state, decisions of this conversation with their " +
					"reason, what is open, who waits on whom and for what, what you do next. Only what the memory, <now> and " +
					"the files don't hold already.",
			),
		}),
		// Both steps are found again by their request: a call run again adds nothing.
		replay: "safe",
		execute: async ({ handoff }, api, context) => {
			const { conversationId, callId } = api;
			if (!isOwn(conversationKey(conversationId)))
				throw forbidden("agent: only @ultimate's own conversation starts afresh this way");
			const conversation = await api.conversation(conversationId, context);
			if (conversation === undefined) throw new Error("agent: this conversation is gone");
			// Placed where the run ends, as Durable's handoff places its reset: the context starts there.
			await conversation.submit(
				{
					type: "write",
					requestId: `${agentPlugin.name}:reset:${callId}`,
					entry: {
						kind: ResetEntry.kind,
						head: "self",
						model: [{ role: "user", content: freshText(handoff), timestamp: Date.now() }],
					},
				},
				context,
			);
			// What starts the next run, in the fresh context, drawn as its start: how things stand comes with it
			// (`note.ts`).
			const author = { kind: "plugin", plugin: agentPlugin.name, name: "Ultimate" } as const;
			const fresh = inputDraft(author, BACK, [], { kind: FreshEntry.kind, data: { handoff } });
			await conversation.submit({ ...fresh, requestId: `${agentPlugin.name}:fresh:${callId}` }, context);
			return {
				output: [{ type: "text", text: "Your run ends here; you start afresh from your handoff." }],
				control: { terminate: true },
			};
		},
	});

	// Where the context fills in the middle of a run: the generation waits for the summary, which then starts anew. One in
	// the background is declined, as its summary would land while the run goes on and lose what came meanwhile; so this
	// conversation compacts at the blocking line only. A manual one (Pi Roam's own) goes on as it is.
	const extension = defineExtension({
		name: agentPlugin.id("fresh"),
		hooks: [
			hook(CompactionTask, {
				beforeCompact: async ({ reason }, api, context) => {
					if (reason === "manual" || !isOwn(conversationKey(api.conversationId))) return undefined;
					const live = await api.snapshot(LiveDoc, api.conversationId, context);
					const blocking = live?.compactions?.find(({ taskId }) => taskId === api.taskId)?.blocking === true;
					// `fresh` is Pi Roam's with the patch fresh-start (upstream/); without it the summary keeps the newest
					// messages, as before.
					return blocking ? (FRESH as unknown as { readonly kind: "decline" }) : { kind: "decline" };
				},
			}),
		],
	});
	return { tool, extension };
}

const FRESH = { kind: "fresh" } as const;
