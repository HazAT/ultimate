// The tool with which @ultimate compacts its own conversation. The summary is made beside the conversation and placed
// between two runs; a stored task waits for that, also over a restart, and then has @ultimate go on by itself.
import { described, forbidden, invalid, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type CompactionResult,
	CompactionTask,
	defineTask,
	LiveDoc,
	type TaskId,
	type TaskRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { BackEntry } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";
import { BACK, NOT_COMPACTED } from "./prompt.ts";

type Input = { compaction: TaskId<CompactionResult> };
type Phase = { phase: "wait" } | { phase: "back" };

/** Has @ultimate go on once compaction `compaction` ended, and `tool`, which starts both. */
export function compacting(harness: () => OpenHarness | undefined, isMain: (conversation: string) => boolean) {
	const done = (runtime: TaskRuntime<Input, Phase, null, object>, context: Parameters<typeof runtime.commit>[1]) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);

	const Back = defineTask<Input, Phase, null>({
		name: agentPlugin.id("back"),
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: ({ input }, runtime, context) =>
				runtime.commit(
					() => ({
						status: "waiting",
						checkpoint: { phase: "back" },
						on: [input.compaction],
						policy: "allSettled",
					}),
					context,
				),
			back: async ({ input }, runtime, context) => {
				const [outcome] = await runtime.outcomes([input.compaction], context);
				// Somebody stopped it: they know, and nothing is to be said.
				if (outcome?.status === "aborted") return done(runtime, context);
				const open = harness();
				if (open === undefined) throw new Error("agent: the harness is closed");
				const { submissionId } = outcome?.status === "completed" ? outcome.result : {};
				// A summary is placed between two runs: what comes before it would be read without it.
				if (submissionId !== undefined) await (await open.durable.submission(submissionId, context))?.wait(context);
				const failed = outcome?.status === "failed" || outcome?.status === "faulted" ? outcome.error.message : "";
				await open.submit(
					conversationKey(runtime.conversationId),
					{
						text: submissionId === undefined ? NOT_COMPACTED(failed) : BACK,
						requestId: `${agentPlugin.name}:back:${input.compaction}`,
						author: { kind: "plugin", plugin: agentPlugin.name, name: "Ultimate" },
						entry: { kind: BackEntry.kind, data: { compacted: submissionId !== undefined } },
					},
					context,
				);
				return done(runtime, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	const tool = defineTool({
		name: "compact",
		direct: true,
		scope: "main",
		// A script can't end the run.
		callers: ["model"],
		description:
			"Compacts your own conversation: older messages become a summary, the newest stay as they are, and all of it can still be " +
			"searched. Finish what you are doing first: the run ends after this step, and a message wakes you once it is done. `keep`: " +
			"what the summary must not lose, such as the decisions of this conversation, what is open, and what you do next.",
		parameters: obj({ keep: opt(described(str({ min: 1, max: 20_000 }), "In your own words, for yourself.")) }),
		execute: async ({ keep }, api, context) => {
			const { conversationId } = api;
			if (!isMain(conversationKey(conversationId)))
				throw forbidden("agent: only @ultimate's main conversation is compacted this way");
			await api.commit(async (tx) => {
				const live = await tx.doc(LiveDoc, conversationId);
				if (live.compactions?.some(({ trigger }) => trigger === "manual"))
					throw invalid("args", "agent: a compaction is under way already");
				const ownership = { kind: "conversation" } as const;
				// As Durable's `Conversation.compact`, which can't be part of a commit: both tasks are there, or neither.
				const compaction = await tx.createTask(
					CompactionTask,
					{ reason: "manual" as const, ...(keep === undefined ? {} : { instructions: keep }) },
					{ ownership, conversationId, background: false },
				);
				live.compactions = [
					...(live.compactions ?? []),
					{ taskId: compaction, trigger: "manual", blocking: false, attempt: 1 },
				];
				await tx.createTask(Back, { compaction }, { ownership, conversationId, background: true });
			}, context);
			return {
				output: [
					{ type: "text", text: "It is being compacted. Your run ends here; you are woken once it is done." },
				],
				control: { terminate: true },
			};
		},
	});
	return { tool, tasks: [Back] };
}
