// The agent's side: the tool that marks its next answer as meant for people, for the Ultimate of a project or of the whole
// Pi and for coordinators.
import {
	arr,
	contribute,
	defineFacet,
	described,
	type EpochMs,
	forbidden,
	obj,
	opt,
	PersonId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	type HeldThing,
	HeldThings,
	SessionSettings,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { MARK, UnreadToolsKind } from "./contract.ts";
import { Marks, Reason } from "./own.ts";
import { unreadPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	// Registries are read from an object's `self`.
	contribute(host, unreadPlugin.id("agent"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const settings = part.registry(SessionSettings);
		const isMain = (conversation: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			return now?.known === true && now.main === conversationKey(conversation);
		};
		const tool = defineTool({
			name: MARK,
			direct: true,
			scope: "main",
			description:
				"Marks your next final answer as one people must not miss: something they asked for is live, something broke, or you " +
				"told them something wrong; never progress, or a status that means nothing to them. It shows as a small quiet mark, " +
				"with your reason, until they have seen it, and says that there is something to read, not that you wait for them: what " +
				"they have to answer goes into `ask`, what they have to do into `ask_to_do`: both count for them and need no mark. Call it in the same run, " +
				"before that answer, and put everything they need into the answer: this sends nothing by itself. A run that ends " +
				"without an answer drops the mark.",
			parameters: obj({
				reason: described(
					Reason,
					'Why they should read it, in a few words in their language: "Sizes in tokens are live".',
				),
				to: opt(
					described(arr(PersonId, { min: 1 }), "Whom it is for, by id. Left out: everybody who may write here."),
				),
			}),
			// The same call again marks the same answer.
			replay: "safe",
			execute: async ({ reason, to }, api, context) => {
				if (!isMain(api.conversationId)) throw forbidden("unread: only the main conversation's answers are marked");
				const mark = { call: String(api.taskId), calledAt: api.now() as EpochMs, reason };
				const names = await chord(
					async (ctx) => (await ctx.get(Marks, { session })).mark({ ...mark, ...(to && { to }) }, ctx),
					context,
				);
				return { output: [{ type: "text", text: `Your next final answer is marked for ${names.join(", ")}.` }] };
			},
		});
		const held = part.registry(HeldThings);
		/** What says who this session is: the nearest @ultimate, the Ultimate of all of this Pi, and the repository. */
		const around = () => {
			// The slot named after a kind holds that kind's things.
			const nearest = (kind: string) => held.value?.things.get(kind)?.at(-1);
			const standing = nearest(StandingKind.name) as HeldThing<typeof StandingKind> | undefined;
			const global = nearest(GlobalKind.name) as HeldThing<typeof GlobalKind> | undefined;
			const repository = nearest(RepositoryKind.name) as HeldThing<typeof RepositoryKind> | undefined;
			return {
				sessions: [
					standing && withTicks(standing.ref, "read")?.session,
					global && withTicks(global.ref, "read")?.session,
				].filter((each) => each !== undefined),
				branches: [repository && withTicks(repository.ref, "work")?.mine].filter((each) => each !== undefined),
			};
		};
		thingHarness(part, UnreadToolsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest && withTicks(nearest.ref, "use");
			if (use === undefined) return {};
			const { sessions, branches } = around();
			const isOwn = (standing: string | null) => standing === session;
			const isBranch = (branch: object | null) => branch !== null;
			const watched = [
				againWhen([use.disabled], (off) => off.join()),
				againWhen(sessions, isOwn),
				againWhen(branches, isBranch),
				// Its Ultimate or its repository came, went or is held anew.
				againWhen([held], () => {
					const now = around();
					return [...now.sessions, ...now.branches].every((each) =>
						[...sessions, ...branches].includes(each as never),
					);
				}),
			];
			const again = (refresh: () => void) => {
				const stops = watched.map((watch) => watch(refresh));
				return () => {
					for (const stop of stops) stop();
				};
			};
			const off = use.disabled.value;
			const own = off.includes("manage") ? ({ kindTools: "withheld" } as const) : {};
			const speaks = sessions.some(({ value }) => isOwn(value)) || branches.some(({ value }) => isBranch(value));
			if (off.includes(MARK) || !speaks) return { again, ...own };
			return { again, ...own, tools: [tool] };
		});
		switchesTools(part, UnreadToolsKind, {
			description: "Unread: whether the agents here may mark an answer as meant for people.",
			names: [MARK],
			seed: "Unread",
			scope: "main",
		});
	});
});
