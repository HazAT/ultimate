// @ultimate's side: the open goal in its prompt and the tools on it, for the main conversation of its session only.
import {
	agentTool,
	bool,
	type Ctx,
	contribute,
	defineFacet,
	described,
	forbidden,
	type IdOf,
	int,
	type JsonObject,
	obj,
	oneOf,
	type PiRoamPrincipal,
	reportError,
	SessionRequestReceipt,
	type Static,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, type PromptSection, raiseAsAgents, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	getThingWith,
	SessionSettings,
	shownText,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { unmarked } from "../shared/first-words.ts";
import {
	ANSWER_TOOL,
	Answers,
	AskedRequest,
	Criteria,
	type Goal,
	GoalsKind,
	HANDS_OFF_TOOL,
	Line,
	Proposal,
	START_TOOL,
	type Step,
	Text,
} from "./contract.ts";
import { GoalsOf } from "./own.ts";
import { goalsPlugin } from "./plugin.ts";
import { DESCRIPTION, goalRules, goalText, INSTRUCTIONS } from "./prompt.ts";

type Thing = IdOf<typeof GoalsKind>;
type Conversation = Parameters<typeof conversationKey>[0];
type Properties = Parameters<typeof obj>[0];

export default defineFacet((host) => {
	// Registries are read from an object's `self`.
	contribute(host, goalsPlugin.id("agent"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		const settings = part.registry(SessionSettings);
		// @ultimate's session makes its project's goals as it wakes, so its page has them before anyone needs one.
		part.onLive(async (ctx) => {
			try {
				await runtime.host.root(
					async (root) => (await root.get(GoalsOf, { session: runtime.session })).open({}, root),
					ctx,
				);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("goals: opening the project's goals", error, ctx);
			}
		});
		thingHarness(part, GoalsKind, (things) => {
			// The nearest applies (`override`).
			const held = things.at(-1);
			const desk = held && withTicks(held.ref, "work")?.desk;
			if (held === undefined || desk === undefined) return {};
			const again = againWhen([desk], (now) => now !== null);
			if (desk.value === null) return { again };
			/** For the main conversation alone: no subagent and no thread takes up the goal. */
			const section = (key: string, words: (goal: Goal) => string): PromptSection => ({
				key,
				render: ({ shown, conversationId }) => {
					const now = withTicks(held.ref, "work")?.desk.value;
					const session = settings.value;
					if (now === undefined || session?.known !== true) return shownText(shown, key);
					const goal = session.main === conversationKey(conversationId) ? now?.open : null;
					return goal ? words(goal) : undefined;
				},
			});
			return {
				again,
				description: DESCRIPTION,
				instructions: INSTRUCTIONS,
				tools: toolsOf(held.thing, (conversation) => {
					const session = settings.value;
					return session?.known === true && session.main === conversationKey(conversation);
				}),
				prompt: [section("goal", goalText), section("goal_rules", goalRules)],
			};
		});
	});
});

/** What a tool answers: the criteria that are left. */
function leftOf({ criteria, end }: Goal): string {
	if (end !== null) return `The goal has ended: ${end.outcome}.`;
	const those = (state: string) => criteria.flatMap((one, at) => (one.state === state ? [at + 1] : [])).join(", ");
	return `Criteria open: ${those("open") || "none"}; blocked: ${those("blocked") || "none"}; ${criteria.length} in all.`;
}

function toolsOf(goals: Thing, isMain: (conversation: Conversation) => boolean) {
	/** Refuses a thread, which `scope: "main"` lets through. */
	const mainOnly = (conversation: Conversation) => {
		if (!isMain(conversation)) throw forbidden("goals: only @ultimate's main conversation works on the goal");
	};
	/** The tool `name` that has the server `act` on the goals, by its arguments and the call's own task. */
	const acting = <const P extends Properties>(
		name: string,
		description: string,
		parameters: P,
		act: (args: Static<ReturnType<typeof obj<P>>>, task: number, ctx: Ctx<PiRoamPrincipal>) => Promise<Goal>,
	) =>
		defineTool({
			name: agentTool(GoalsKind.name, name),
			description,
			parameters: obj(parameters),
			structuredOutputSchema: str(),
			scope: "main",
			// The goal it was about, for its card once its script has ended.
			subject: (_args, outcome) => (outcome?.details as JsonObject | undefined) ?? {},
			execute: async (args, api, context) => {
				mainOnly(api.conversationId);
				const goal = await chord((ctx) => act(args, api.taskId, ctx), context);
				return { ...answered(leftOf(goal)), details: { goal: goal.goal } };
			},
		});
	const held = (ctx: Ctx<PiRoamPrincipal>) => getThingWith(GoalsKind, goals, "work", ctx);
	/** The tool `name` that does what `stepOf` makes of its arguments to the open goal. */
	const tool = <const P extends Properties>(
		name: string,
		description: string,
		parameters: P,
		stepOf: (args: Static<ReturnType<typeof obj<P>>>) => Step,
	) => acting(name, description, parameters, async (args, _task, ctx) => (await held(ctx)).step(stepOf(args), ctx));
	const N = { n: described(int({ min: 1 }), "The criterion's number in the goal.") };
	return [
		acting(
			START_TOOL,
			"Starts a goal for the person whose message you answer, only if that message asks for a goal or for hands-off work. Then work on it at once. Refused unless all that came since your last answer is one person's messages.",
			{
				text: described(
					Text,
					"What to reach: their own words, copied exactly, or yours where theirs don't say it.",
				),
				criteria: described(Criteria, "How to tell that it is done: each checkable with yes or no."),
				handsOff: described(bool(), "Only if they said to go on without them, as while they are away."),
			},
			async (args, task, ctx) => (await held(ctx)).startAsked({ ...args, task }, ctx),
		),
		acting(
			HANDS_OFF_TOOL,
			'Switches the open goal hands-off on or off for the person whose message you answer, only if that message asks for it ("go on without me", "decide yourself", "I\'m off to bed" with the goal to go on). Refused unless all that came since your last answer is one person\'s messages.',
			{ on: bool() },
			async ({ on }, task, ctx) => (await held(ctx)).handsOffAsked({ on, task }, ctx),
		),
		defineTool({
			name: agentTool(GoalsKind.name, "propose"),
			description:
				"Shows people a goal with a Start button: for work of many steps, or when `start` is refused. Returns at once; if someone starts it, a message wakes you.",
			parameters: obj({
				text: described(Text, "What to reach, in the words of whoever wants it."),
				criteria: described(Criteria, "How to tell that it is done: each checkable with yes or no."),
				why: described(Line, "Why a goal helps here."),
			}),
			structuredOutputSchema: SessionRequestReceipt,
			scope: "main",
			execute: async ({ text, criteria, why }, api, context) => {
				mainOnly(api.conversationId);
				return answered(
					await raiseAsAgents(Proposal, { input: { goals, text, criteria }, why: unmarked(why) }, context),
				);
			},
		}),
		tool(
			"criteria",
			"Sets the goal's criteria, all of them: each checkable with yes or no. One whose words stay keeps its state.",
			{ criteria: Criteria },
			({ criteria }) => ({ kind: "criteria", criteria }),
		),
		tool(
			"decide",
			"Records a decision that changes behaviour or scope.",
			{
				question: described(Line, "What was to decide."),
				picked: described(Line, "What you picked."),
				reason: Line,
			},
			(made) => ({ kind: "decide", ...made }),
		),
		acting(
			ANSWER_TOOL,
			"While hands-off: answers another session's card for the person you stand in for, in their place, and records it among the decisions. Refused once they answered it themselves, or aren't hands-off any more.",
			{
				request: described(AskedRequest, "The card's request, as the message that brought it names it."),
				answers: described(
					Answers,
					'One per question, in order: an option\'s label as it stands, several for one that takes any, or your own words; "" skips one.',
				),
				reason: described(Line, "Why, for the chat that asked and the goal's report."),
			},
			async (args, _task, ctx) => (await held(ctx)).answer(args, ctx),
		),
		tool(
			"met",
			"Marks a criterion met, once you checked it yourself; how stands among the decisions.",
			{
				...N,
				how: described(
					Line,
					"How you checked it and what that showed: the command and its output, the commit, the page you looked at.",
				),
			},
			({ n, how }) => ({ kind: "met", n, how }),
		),
		tool("failed", "Counts a failed try at a criterion; the third blocks it.", N, ({ n }) => ({ kind: "failed", n })),
		tool(
			"pause",
			"Says that the goal waits for a person until `resume`; refused while hands-off, when nothing does.",
			{ reason: described(Line, "Who has to do what.") },
			({ reason }) => ({ kind: "pause", reason }),
		),
		tool("resume", "The wait is over: the goal goes on.", {}, () => ({ kind: "resume" })),
		tool(
			"finish",
			"Ends the goal and shows people its report.",
			{
				outcome: described(
					oneOf("met", "blocked"),
					"`met` takes every criterion met, and nothing of the goal's chats waiting for people.",
				),
				summary: described(
					str({ min: 1, max: 8_000 }),
					"The report, in Markdown: what came of it and what is left.",
				),
			},
			(end) => ({ kind: "finish", ...end }),
		),
	];
}
