// The rules of the harness this plugin holds agents to (`../shared/rule.ts`).
import { agentTool, type PersonId, Workspace } from "@earendil-works/pi-roam/v1";
import { chord, type ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import type { AnyRule, ToolRule } from "../shared/rule.ts";
import { ASK } from "./contract.ts";
import { Asks } from "./own.ts";
import { ASK_TO_DO } from "./todo.ts";

type Args = ToolHookCall["arguments"];

/** How much of a new card the classifier reads, in characters. */
const NEW_MAX = 1_000;

const WITHDRAW = agentTool(Workspace.name, "withdraw");

/** A person isn't asked one thing twice: a new card on the matter of one that waits for them is refused once, with what waits. */
const askedAlready = (tool: string, what: (args: Args) => string | undefined): ToolRule => ({
	name: tool === ASK ? "asked-already" : "asked-already-to-do",
	tool,
	replaces: [],
	check: async ({ arguments: args }, _api, context) => {
		if (what(args) === undefined) return undefined;
		const to = [args.to ?? []].flat().filter((each): each is PersonId => typeof each === "string");
		const waiting = await chord(async (ctx) => {
			const { principal } = ctx;
			if (principal?.kind !== "worker") throw new Error("ask: a session's worker asks this");
			return (await ctx.get(Asks, { session: principal.session })).waiting(
				{ ...(to.length > 0 && { to }), question: tool === ASK },
				ctx,
			);
		}, context);
		if (waiting.length === 0) return undefined;
		const here = waiting.filter(({ place }) => place === "").length;
		return {
			line: `${waiting.length} waiting for the same people, ${here} of them from here`,
			told: waiting
				.map(({ request, place, names, gist }) =>
					place === ""
						? `- ${gist} (for ${names}, yours: request "${request}")`
						: `- ${gist} (for ${names}, from the chat ${place})`,
				)
				.join("\n"),
		};
	},
	classify: {
		name: "repeats",
		input: ({ arguments: args }, told) =>
			`New: ${(what(args) ?? "").slice(0, NEW_MAX)}\nWaiting:\n${told.replace(/ \(for [^\n]*\)$/gm, "")}`,
		least: 0.5,
	},
	act: {
		refuse: `This seems to ask the same people what already waits for their answer. If it is the same matter, don't ask it again in any words: wait for that answer, or take back your own (tools.${WITHDRAW}({ request })) and ask anew in this turn; one of another chat belongs to that chat, so tell it what you need instead. If yours is another matter, make the same call again and it goes. What waits:`,
	},
});

const text = (value: unknown) => (typeof value === "string" ? value : "");

export const RULES: readonly AnyRule[] = [
	askedAlready(ASK, ({ text: words, questions }) => {
		const asked = [questions ?? []].flat().map((each) => text((each as { text?: unknown } | null)?.text));
		// The questions first: they name the matter, the text explains it.
		return [...asked, text(words)].filter((each) => each !== "").join("\n");
	}),
	// A note waits for nobody.
	askedAlready(ASK_TO_DO, ({ title, why, note }) => (note === true ? undefined : `${text(title)}\n${text(why)}`)),
];
