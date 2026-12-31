// What a session's agents get from the project's @ultimate: the memory index in their prompt and the `memory` tool;
// the standing session also its own text, `remember` and how things stand. Only top-level conversations: the harness
// keeps `scope: "main"` tools from subagents, and the sections go where the tools are. Prompt sections are sent again
// after a compaction. And what every agent of this Pi is told it is.

import {
	type Context,
	contribute,
	defineFacet,
	reportError,
	type SessionId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CODEMODE_TOOL_NAME,
	defineExtension,
	type PromptSection,
	WorkerRuntime,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	HarnessSettings,
	type HeldThing,
	type RunSettings,
	SessionHarness,
	SessionSettings,
	shownText,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { isRewritten } from "../shared/rewritten.ts";
import { rulesExtension } from "../shared/rule.ts";
import { followWindows, type Windows } from "../shared/windows.ts";
import { compacting } from "./compact.ts";
import { RuleHelpers } from "./contract.rules.ts";
import { GlobalKind, type GlobalMemoryLine, type MemoryLine, StandingKind } from "./contract.ts";
import { draftIdea } from "./feedback.ts";
import { indexLine } from "./memory.ts";
import { indexIn, placeNote } from "./note.ts";
import { DRAFT, FeedbackKind, State } from "./own.ts";
import { agentPlugin } from "./plugin.ts";
import {
	GLOBAL,
	GLOBAL_MEMORY_INTRO,
	GLOBAL_NAMESPACE,
	IDENTITY,
	IDENTITY_DOCS,
	MEMORY_INTRO,
	NAMESPACE,
	TASTE_INTRO,
	ULTIMATE,
} from "./prompt.ts";
import { RULES } from "./rules.ts";
import { withoutSwitches } from "./switches.ts";
import {
	configureProject,
	coordinatorModel,
	MEMORY,
	memory,
	OVERVIEW,
	overview,
	ownRepositorySettings,
	REMEMBER,
	remember,
	report,
	repositorySettings,
	setUpProject,
} from "./tools.ts";

const MEMORY_KEY = "project_memory";

/** Pi Roam's tool that reads a doc. */
const DOCS = "pi__docs__tools__read";

/** How long the server may take to say how things stand, in ms. */
const STATE_MS = 10_000;

export default defineFacet((host) => {
	// Rules ask the one plugin that offers it.
	host.serve(RuleHelpers, { compose: (table) => [...table][0]?.value });
	// Registries are read from an object's `self`.
	contribute(host, agentPlugin.id("agent"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		const settings = part.registry(SessionSettings);
		const harness = part.registry(SessionHarness);
		const { session } = runtime;
		const isStanding = (standing: SessionId | null) => standing === session;
		const now = (context: Context) =>
			runtime.host.root(
				async (ctx) => (await ctx.get(State, { session })).now({}, ctx),
				withAbortSignal(AbortSignal.timeout(STATE_MS), context),
			);

		/** The owners' taste, which a project's @ultimate has with its memory; refused to any other session. */
		const tasteOf = (context: Context) =>
			runtime.host.root(
				async (ctx) => (await ctx.get(State, { session })).taste({}, ctx),
				withAbortSignal(AbortSignal.timeout(STATE_MS), context),
			);

		/**
		 * The memory index, which stays as the model has it until its context is made anew: changes come as notes. With
		 * `taste`, @ultimate's own conversation also has the owners' taste.
		 */
		const memorySection = (held: HeldThing<typeof StandingKind>, intro: string, taste = false): PromptSection => ({
			key: MEMORY_KEY,
			render: async ({ agent, conversationId, read, shown }, context) => {
				if (!offers(agent.tools, MEMORY)) return undefined;
				const had = shownText(shown, MEMORY_KEY);
				const index = withTicks(held.ref, "memory")?.index.value;
				// Not known: what was shown stays, or the whole prompt would be sent again.
				if (index === undefined || index === null) return had;
				const state =
					isMain(conversationKey(conversationId)) &&
					isStanding(withTicks(held.ref, "read")?.session.value ?? null);
				let shared: readonly GlobalMemoryLine[] = [];
				if (taste && state)
					try {
						shared = await tasteOf(context);
					} catch (error) {
						context.abortSignal?.throwIfAborted();
						reportError("agent: the owners' taste; what was shown stays", error, context);
						if (had !== undefined) return had;
					}
				const current = memoryIndex(intro, index, shared);
				const conversation = await harness.value?.durable.conversation(conversationId, context);
				if (conversation === undefined) return had ?? current;
				const view = await conversation.context(context);
				const text = had === undefined || isRewritten(view) ? current : had;
				const told = { shown: indexIn(text), index: indexIn(current), ...(state && { now: () => now(context) }) };
				await placeNote(conversation, view, told, read, context);
				return text;
			},
		});

		const isMain = (conversation: string) => {
			const known = settings.value;
			return known?.known === true && known.main === conversation;
		};
		const { tool: compact, tasks } = compacting(() => harness.value, isMain);

		// When a context compacts by itself, in every session of a project with @ultimate and in the global one. What
		// somebody set for a conversation counts before it (Durable's `compactionPolicy`).
		const compaction = part.writable<RunSettings>({});
		part.contribute(HarnessSettings, compaction);

		// Every agent of this Pi, in a project or not, helpers too.
		part.contribute(HarnessPlugins, [
			rulesExtension(agentPlugin.name, RULES, part.registry(RuleHelpers)),
			defineExtension({
				name: agentPlugin.id("identity"),
				wraps: [
					wrapSection("identity", (base) => ({
						...base,
						render: ({ agent: { tools, callable } }) =>
							offers(tools, CODEMODE_TOOL_NAME) && offers(callable, DOCS)
								? `${IDENTITY}\n${IDENTITY_DOCS}`
								: IDENTITY,
					})),
					wrapSection("codemode", (base) => ({
						...base,
						render: async (input, context) => {
							const text = await base.render(input, context);
							// The global one sets up what agents get at a place.
							return text === undefined || offers(input.agent.tools, OVERVIEW) ? text : withoutSwitches(text);
						},
					})),
				],
			}),
		]);

		// Whether this session is a project's @ultimate or the global one, for Feedback's part.
		const standingHere = part.writable(false);
		const globalHere = part.writable(false);

		const followCompaction = async (_harness: unknown, context: Context) =>
			followWindows(session, context, (windows) => compaction.set(compactionFor(windows)));

		thingHarness(part, StandingKind, (things) => {
			// The nearest applies (`override`).
			const held = things.at(-1);
			const read = held === undefined ? undefined : withTicks(held.ref, "read");
			standingHere.set(read !== undefined && isStanding(read.session.value));
			if (held === undefined || read === undefined) return { tasks };
			return {
				tasks,
				effect: followCompaction,
				tools: [
					memory(held.thing, StandingKind, { taste: isStanding(read.session.value) }),
					...(isStanding(read.session.value)
						? [
								remember(held.thing),
								ownRepositorySettings(),
								coordinatorModel(),
								configureProject(),
								report(),
								compact,
							]
						: []),
				],
				...(isStanding(read.session.value) && { description: NAMESPACE }),
				prompt: [standingSection(ULTIMATE), memorySection(held, MEMORY_INTRO, true)],
				again: againWhen([read.session], isStanding),
			};
		});
		thingHarness(part, GlobalKind, (things) => {
			// The same shape under another name; everything of it is its own session's alone.
			const held = things.at(-1) as unknown as HeldThing<typeof StandingKind> | undefined;
			const read = held === undefined ? undefined : withTicks(held.ref, "read");
			globalHere.set(read !== undefined && isStanding(read.session.value));
			if (held === undefined || read === undefined) return {};
			return {
				...(isStanding(read.session.value) && {
					effect: followCompaction,
					tools: [
						memory(held.thing, GlobalKind),
						remember(held.thing, GlobalKind),
						overview(),
						setUpProject(),
						repositorySettings(),
						compact,
					],
					description: GLOBAL_NAMESPACE,
					prompt: [standingSection(GLOBAL), memorySection(held, GLOBAL_MEMORY_INTRO)],
				}),
				again: againWhen([read.session], isStanding),
			};
		});
		// `draft_idea` for a project's @ultimate and the global one, while Feedback's switch is on. A direct tool, so
		// the switch is followed here (`switchedTools` gives code mode's alone).
		const feedback = draftIdea();
		thingHarness(part, FeedbackKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest && withTicks(nearest.ref, "use");
			if (use === undefined) return {};
			const switched = againWhen([use.disabled], (off) => off.join());
			const standing = againWhen([standingHere, globalHere], (here) => here);
			const again = (refresh: () => void) => {
				const stops = [switched(refresh), standing(refresh)];
				return () => {
					for (const stop of stops) stop();
				};
			};
			const off = use.disabled.value;
			const own = off.includes("manage") ? ({ kindTools: "withheld" } as const) : {};
			const given = !off.includes(DRAFT) && (standingHere.value || globalHere.value);
			return { again, ...own, ...(given && { tools: [feedback] }) };
		});
		switchesTools(part, FeedbackKind, {
			description: "Feedback: whether Ultimate may draft suggestions about itself for its GitHub Discussions.",
			names: [DRAFT],
			seed: "Feedback",
		});
	});
});

/** Large contexts keep more of what was said last, and compact early enough that nobody waits for the summary. */
function compactionFor(windows: Windows): RunSettings {
	const modelOverrides = Object.fromEntries(
		[...windows].flatMap(([model, window]) => {
			if (window >= 1_000_000)
				return [[model, { reserveTokens: 32_768, keepRecentTokens: 60_000, backgroundTokens: 131_072 }]];
			if (window >= 500_000)
				return [[model, { reserveTokens: 32_768, keepRecentTokens: 40_000, backgroundTokens: 65_536 }]];
			return [];
		}),
	);
	return Object.keys(modelOverrides).length === 0 ? {} : { compaction: { modelOverrides } };
}

function standingSection(text: string): PromptSection {
	return { key: "ultimate", render: ({ agent }) => (offers(agent.tools, REMEMBER) ? text : undefined) };
}

/** The index under `intro`, then the owners' taste, but none whose slug the project's memory has too. */
function memoryIndex(intro: string, index: readonly MemoryLine[], taste: readonly GlobalMemoryLine[]): string {
	const own = new Set(index.map(({ slug }) => slug));
	const shared = taste.filter(({ slug }) => !own.has(slug));
	const lines = (memories: readonly GlobalMemoryLine[]) => memories.map((line) => `- ${indexLine(line)}`);
	return [
		intro,
		...(index.length === 0 ? ["(nothing yet)"] : lines(index)),
		...(shared.length === 0 ? [] : ["", TASTE_INTRO, ...lines(shared)]),
	].join("\n");
}

function offers(tools: readonly { readonly name: string }[], name: string): boolean {
	return tools.some((tool) => tool.name === name);
}
