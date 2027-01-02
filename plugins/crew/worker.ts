// The agent's side: the prompt sections and the guard, installed in every session and in effect only below an
// @ultimate, and the tools through the crew tools thing in effect.
import {
	type AnyKind,
	agentTool,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	type KindName,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ListPage } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	type HookApi,
	hook,
	section,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	type CodeModeTool,
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type Holding,
	SessionHarness,
	SessionSettings,
	shownText,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RuleHelpers } from "../agent/contract.rules.ts";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { isCoordinator, RepositoryKind } from "../branches/contract.ts";
import { unlessEnded } from "../shared/errors.ts";
import { limitSession } from "../shared/memory-group.ts";
import { isRewritten } from "../shared/rewritten.ts";
import { rulesExtension } from "../shared/rule.ts";
import { nearest } from "../shared/things.ts";
import { serveCrossMentions, serveCrossWorker } from "./at-worker.ts";
import { commandLimit } from "./command-limit.ts";
import { CREW_SWITCHES, CrewToolsKind } from "./contract.ts";
import { FamiliesKind, familyOf, type RowName } from "./families.ts";
import { serveHands } from "./hands-worker.ts";
import { link, serveLinkWorker, unlink, writeLinked } from "./link-tools.ts";
import { maskedOutput } from "./masked.ts";
import { memoryWords } from "./memory.ts";
import { needsOf } from "./needs.ts";
import { AgentsOf, ModelOf, Reach, ToolProfile, Working } from "./own.ts";
import { crewPlugin } from "./plugin.ts";
import {
	isGivenTool,
	narrowMain,
	ownerOf,
	type Profile,
	profileSection,
	refusalOf,
	serversAbove,
	toldOf,
	type Who,
	withheldTools,
} from "./profile.ts";
import {
	DIRECT_TEST,
	EDITING_PRINCIPLES,
	GLOBAL_PRINCIPLES,
	GLOBAL_SIDE,
	NO_EDITS,
	NO_TERMINALS,
	NO_TESTS,
	ownHelpers,
	PRINCIPLES,
	REFUSED,
	SPAWN,
	sideText,
	TERMINAL_COMMANDS,
	TEST,
	UNKNOWN_PROJECT,
	UNREACHED,
} from "./prompt.ts";
import { LIST, SEND, targetsOf } from "./reaching.ts";
import { EDIT } from "./roles.ts";
import { RULES } from "./rules.ts";
import { draftForUltimate } from "./side-tool.ts";
import { firstEntries, speedHook } from "./speed.ts";
import { standingOf } from "./standing.ts";
import { taskOf } from "./told.ts";
import {
	crewTools,
	giveTools,
	goOn,
	passOn,
	readChat,
	reportUp,
	searchChats,
	setFamilies,
	setSpecialist,
	stuck,
	ultimateMemory,
	ultimateOverview,
} from "./tools.ts";

const PRINCIPLES_KEY = "principles";
const OWN_KEY = "project_helpers";
const SIDE_KEY = "side_conversation";

/** What a helper of @ultimate gets without a list: no tool that is refused to it. */
const LOOK = EDIT.filter((tool) => !REFUSED.includes(tool));

/** A script's call of crew's `test`, as code mode takes it. */
const CALLS_TEST = /ultimate__crew__tools(?:__|\.)test\s*\(/;

/** How long to wait for the server's list, and for an @ultimate it lists to be held, in ms. */
const LOAD_MS = 10_000;

/** How long the server may take to say who asked and what they may do elsewhere, in ms. */
const REACH_MS = 30_000;

/** How Pi Roam's refusal of a message to a session that takes only replies reads. */
const REPLIES_ONLY = "takes only replies";

/** The call a hook is asked about, as the server looks it up. */
const callOf = ({ conversationId, taskId }: HookApi) => ({
	conversation: conversationKey(conversationId),
	task: Number(taskId),
});

export default defineFacet((host, self) => {
	serveCrossWorker(host);
	serveLinkWorker(host);
	serveHands(host);
	serveCrossMentions(self);
	// Registries are read from an object's `self`.
	contribute(host, crewPlugin.id("agent"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		const { session } = runtime;
		part.onLive(async (ctx) => {
			await limitSession(session, ctx.abortSignal).catch((error) =>
				reportError("crew: the session's memory limit", error, ctx),
			);
		});
		// @ultimate's session makes its project's Agents as it wakes.
		part.onLive(async (ctx) => {
			try {
				await runtime.host.root(async (root) => (await root.get(AgentsOf, { session })).open({}, root), ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("crew: opening the project's agents", error, ctx);
			}
		});
		const held = part.registry(HeldThings);
		const settings = part.registry(SessionSettings);
		const harness = part.registry(SessionHarness);
		// The entry, which is a new one when only its grant changed.
		const repository = () => nearestOf(held.value, RepositoryKind);
		/** The branch this session is, `null` for none; `undefined` while no repository is held that could say it. */
		const branchHere = () => {
			const at = repository();
			return at && withTicks(at.ref, "work")?.mine.value;
		};

		/** Whether this project has no repository, once the server said so. */
		const noBranches = part.writable(false);
		part.onLive(async (ctx) => {
			try {
				noBranches.set(!(await listed(RepositoryKind.name)));
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("crew: whether this project has branches", error, ctx);
			}
		});
		let known = false;
		/** Whether this is a side conversation; the last answer stays while a reload keeps the repository away. */
		const isSide = () => {
			const at = ultimateOf(held.value)?.session.value;
			const branch = branchHere();
			if (at === undefined || (branch === undefined && !noBranches.value)) return known;
			known = at !== null && at !== session && !branch;
			return known;
		};

		/** Whether `conversation` is a subagent's. */
		const isSubagent = (conversation: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			return now?.known === true && now.conversations.get(conversationKey(conversation))?.name !== undefined;
		};
		/** Whether the server lists a thing of `kind` in effect here. */
		const listed = (kind: KindName) =>
			runtime.host.root(
				async (ctx) => (await nearest(session, kind, "", ctx)) !== undefined,
				withAbortSignal(AbortSignal.timeout(LOAD_MS), BACKGROUND_CONTEXT),
			);
		const standing = standingOf(session, {
			held: () => ultimateOf(held.value)?.session.value,
			listed: () => listed(StandingKind.name),
			loaded: async () => {
				const context = withAbortSignal(AbortSignal.timeout(LOAD_MS), BACKGROUND_CONTEXT);
				await until(held, (holding) => ultimateOf(holding) !== undefined, context).catch(unlessEnded(context));
			},
		});
		/** Asks the server which sessions this one's agents may turn to. */
		const reach = <T>(
			ask: (at: Reference<typeof Reach>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
			context: Context,
		) =>
			runtime.host.root(
				async (ctx) => ask(await ctx.get(Reach, { session }), ctx),
				withAbortSignal(AbortSignal.timeout(REACH_MS), context),
			);

		let global: boolean | undefined;
		/** Whether this session is the global @ultimate's, which it is from its start or never; a throw refuses the call. */
		const isGlobal = async (context: Context) => {
			global ??= await reach(async (at, ctx) => at.isGlobal({}, ctx), context);
			return global;
		};

		/** Whether this session was a side chat beside the global @ultimate when last asked: its tools follow it. */
		const beside = part.writable(false);
		/** Whether it is one now: who reads it may change, so asked each time. The server asks again at each of its tools' calls. */
		const besideGlobal = async (context: Context) => {
			const now = await reach(async (at, ctx) => at.besideGlobal({}, ctx), context);
			beside.set(now);
			return now;
		};
		part.onLive(async (ctx) => {
			try {
				if ((await standing()) === "none") await besideGlobal(ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("crew: whether this is a side chat beside Ultimate", error, ctx);
			}
		});

		/** The way on for a message Pi Roam refused, whose words name no reason; none unless it went to this project's @ultimate. */
		const wayOn = (to: unknown) => {
			const ultimate = ultimateOf(held.value)?.session.value;
			if (ultimate === undefined || ultimate === null || to !== ultimate || ultimate === session) return undefined;
			return UNREACHED;
		};

		const told = toldOf((context) =>
			runtime.host.root(async (ctx) => (await ctx.get(ToolProfile, { session })).of({}, ctx), context),
		);
		/**
		 * What the holding said last, which stays while a reload takes its things away for a moment: how far above the
		 * session the project is, the setting's tools, and whether this is a coordinator.
		 */
		let kept: { depth: number; named: readonly string[]; coordinates: boolean } | undefined;
		/**
		 * What the agents of a project get of the tools offered (`profile.ts`); `undefined`: all, outside projects. `fresh`:
		 * asked of the server now (a request's look), else its last answer (a tool call).
		 */
		const profileOf = async (
			conversation: ConversationId,
			fresh: boolean,
			context: Context,
			known?: Awaited<ReturnType<typeof standing>>,
		): Promise<{ readonly profile: Profile; readonly who: Who } | undefined> => {
			const now = known ?? (await standing());
			if (now === "none") return undefined;
			const depth = nearestOf(held.value, StandingKind)?.depth;
			const at = repository();
			const named = at && withTicks(at.ref, "work")?.tools.value;
			const branch = branchHere();
			kept = {
				depth: depth ?? kept?.depth ?? 0,
				named: named ?? kept?.named ?? [],
				coordinates: branch === undefined ? (kept?.coordinates ?? false) : branch !== null && isCoordinator(branch),
			};
			const { elsewhere, given } = await (fresh ? told.fresh(context) : told.last(context));
			const coordinates = now === "member" && kept.coordinates;
			const profile = {
				// Not known whether this is a project's session at all (the server can't be asked): withheld as if it were.
				elsewhere: now === undefined ? null : elsewhere,
				above: now === undefined ? [{ name: "mcp__", hashed: true }] : serversAbove(held.value, kept.depth),
				named: now === undefined ? [] : kept.named,
				...(coordinates && { coordinator: { given } }),
			};
			const who = isSubagent(conversation) ? "helper" : coordinates ? "coordinator" : (now ?? "member");
			return { profile, who };
		};
		/**
		 * Whether `conversation` hands tests, waits and long commands on instead of running them (`NO_TESTS`): the main
		 * conversation of a project's @ultimate or of Ultimate above all projects. Its helpers run them.
		 */
		const handsTestsOn = async (
			conversation: ConversationId,
			context: Context,
			known?: Awaited<ReturnType<typeof standing>>,
		) => {
			if (isSubagent(conversation)) return false;
			const now = known ?? (await standing());
			return now === "ultimate" || (now === "none" && (await isGlobal(context)));
		};
		/** The main conversation's own: its requests offer none of what is withheld, so a search finds none. */
		const profiled = profileSection(async (id: ConversationId, extensions, context) => {
			const standsNow = await standing();
			const now = await profileOf(id, true, context, standsNow);
			const known = settings.value;
			if (known?.known !== true || conversationId(known.main) !== id) return now;
			const conversation = await harness.value?.durable.conversation(id, context);
			// Outside a project again: what was withheld here comes back.
			const withheld = now === undefined ? [] : withheldTools(extensions, now.profile);
			const tests = (await handsTestsOn(id, context, standsNow))
				? extensions.flatMap(({ tools = [] }) => tools.filter(({ name }) => name === TEST))
				: [];
			if (conversation !== undefined) await narrowMain(conversation, [...withheld, ...tests], context);
			return now;
		});

		/** The principles, for main conversations of a project with @ultimate. */
		const principles = section(PRINCIPLES_KEY, async ({ conversationId, shown }, context) => {
			if (isSubagent(conversationId)) return undefined;
			const now = await standing();
			// Not known: what was shown stays, or the whole prompt would be sent again.
			if (now === undefined) return shownText(shown, PRINCIPLES_KEY);
			if (now === "none") return (await isGlobal(context)) ? GLOBAL_PRINCIPLES : undefined;
			return now === "ultimate" ? PRINCIPLES : EDITING_PRINCIPLES;
		});

		/**
		 * The helpers only this project has, for the same conversations. What was shown first stays until the context is made
		 * anew, also where there were none: a landing never has a whole conversation read again.
		 */
		const helpers = section(OWN_KEY, async ({ conversationId, shown }, context) => {
			if (isSubagent(conversationId)) return undefined;
			const had = shownText(shown, OWN_KEY);
			if (shownText(shown, PRINCIPLES_KEY) !== undefined) {
				const conversation = await harness.value?.durable.conversation(conversationId, context);
				if (conversation === undefined || !isRewritten(await conversation.context(context))) return had;
			}
			const now = await standing();
			if (now === undefined) return had;
			if (now === "none") return undefined;
			try {
				const bounded = withAbortSignal(AbortSignal.timeout(LOAD_MS), context);
				return ownHelpers(
					await runtime.host.root(async (ctx) => (await ctx.get(AgentsOf, { session })).own({}, ctx), bounded),
				);
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				reportError("crew: the project's own helpers; not told", error, context);
				return had;
			}
		});

		/** What a side conversation is told; a branch's session has its own text from `ultimate.branches`. */
		const side = section(SIDE_KEY, async ({ conversationId, shown }, context) => {
			if (isSubagent(conversationId)) return undefined;
			const now = await standing();
			if (now === undefined) return shownText(shown, SIDE_KEY);
			// Moved into a project: no longer beside Ultimate.
			if (now !== "none") beside.set(false);
			if (now !== "member" && now !== "none") return undefined;
			if (now === "none") {
				try {
					return (await besideGlobal(context)) ? GLOBAL_SIDE : undefined;
				} catch (error) {
					// Told only where owners alone read it: not known, not told.
					context.abortSignal?.throwIfAborted();
					beside.set(false);
					reportError("crew: whether this is a side chat beside Ultimate; not told", error, context);
					return undefined;
				}
			}
			try {
				if (repository() === undefined) {
					if (!(await listed(RepositoryKind.name))) return sideText(false);
					// Listed but not held yet: until it is, nobody knows whether this is a branch's session.
					const bounded = withAbortSignal(AbortSignal.timeout(LOAD_MS), context);
					await until(held, () => repository() !== undefined, bounded);
				}
				return branchHere() === null ? sideText(true) : undefined;
			} catch {
				context.abortSignal?.throwIfAborted();
				return shownText(shown, SIDE_KEY);
			}
		});

		/** A helper's family's row, by its conversation: what it was started as stays. */
		const helperRows = new Map<string, readonly RowName[]>();
		/** The rows whose speed counts for a request: a helper's family, @ultimate's or a coordinator's. */
		const rowsOf = async (api: HookApi, context: Context): Promise<readonly RowName[]> => {
			if (isSubagent(api.conversationId)) {
				const key = conversationKey(api.conversationId);
				const known = helperRows.get(key);
				if (known !== undefined) return known;
				const role = taskOf(await firstEntries(api, context))?.role;
				const family =
					role === undefined
						? null
						: (familyOf(role) ??
							(await runtime.host.root(
								async (ctx) => (await ctx.get(ModelOf, { session })).family({ role }, ctx),
								withAbortSignal(AbortSignal.timeout(LOAD_MS), context),
							)));
				const rows = family === null ? [] : [family];
				helperRows.set(key, rows);
				return rows;
			}
			const now = await standing();
			if (now === "ultimate" || (now === "none" && (await isGlobal(context)))) return ["ultimate"];
			const branch = branchHere();
			// Moved to the fallback, it runs on that row's model.
			return branch && isCoordinator(branch) ? ["coordinator", "coordinatorFallback"] : [];
		};

		part.contribute(HarnessPlugins, [
			rulesExtension(crewPlugin.name, RULES, part.registry(RuleHelpers)),
			memoryWords(),
			maskedOutput(),
			defineExtension({
				name: crewPlugin.id("speed"),
				hooks: [
					speedHook({
						rows: rowsOf,
						held: () => {
							const at = nearestOf(held.value, FamiliesKind);
							const read = at && withTicks(at.ref, "read");
							return read && { families: read.families.value, speeds: read.speeds.value };
						},
					}),
				],
			}),
			commandLimit((conversation) => {
				const told = withAbortSignal(AbortSignal.timeout(LOAD_MS), BACKGROUND_CONTEXT);
				runtime.host
					.root(async (root) => (await root.get(Working, { session })).working({ conversation }, root), told)
					// The server may be loading this plugin anew: the next look tells it again.
					// biome-ignore lint/plugin/silent-catch: the server may be loading this plugin anew: the next look tells it again.
					.catch(() => {});
			}, handsTestsOn),
			defineExtension({
				name: crewPlugin.id("way-of-working"),
				sections: [principles, side, helpers],
				wraps: [profiled],
				hooks: [
					hook(ToolTask, {
						// Its subagents too: the change would skip the lander all the same.
						beforeTool: async ({ name, arguments: args }, api, context) => {
							// What is withheld in a project, for helpers and threads too, whatever they were given.
							const { extensions } = await api.agent(context);
							const now = await profileOf(api.conversationId, false, context);
							const { group, direct } = ownerOf(name, extensions);
							if (now && !isGivenTool(name, group, now.profile, direct))
								return { block: refusalOf(name, group, now.profile, now.who) };
							// Not offered there, so a call fails in the script: refused before it runs, with the way instead.
							if (
								name === "codemode" &&
								typeof args.code === "string" &&
								CALLS_TEST.test(args.code) &&
								(await handsTestsOn(api.conversationId, context))
							)
								return { block: NO_TESTS };
							if (TERMINAL_COMMANDS.includes(name) && (await handsTestsOn(api.conversationId, context)))
								return { block: NO_TERMINALS };
							if (REFUSED.includes(name)) {
								const now = await standing();
								if (now === undefined) return { block: UNKNOWN_PROJECT };
								if (now === "ultimate") return { block: NO_EDITS };
							}
							// Pi Roam gives a helper all its starter's tools when none are named. A fork needs them for its cache.
							if (name === SPAWN && args.tools === undefined && args.context !== "fork") {
								const now = await standing();
								if (now === "ultimate") return { arguments: { ...args, tools: LOOK } };
								if (now === "member") return { arguments: { ...args, tools: EDIT } };
							}
							const targets = targetsOf(name, args);
							if (targets.length === 0 && !(await isGlobal(context))) return undefined;
							// The server knows the project, also where @ultimate is hidden or its plugin fails in this session.
							const call = { ...callOf(api), needs: needsOf(name, args), targets };
							const why = await reach(async (at, ctx) => at.refusal(call, ctx), context);
							return why === "" ? undefined : { block: why };
						},
						// Pi Roam names every session of the agent network, whoever asks. A throw here would let them through.
						afterTool: async ({ name, arguments: args }, result, api, context) => {
							if (name === SEND && result.isError === true) {
								// Pi Roam's words where @ultimate takes only replies (`agent-to-agent/rules.ts`).
								const refused = result.diagnostics?.some(({ message }) => message.includes(REPLIES_ONLY));
								const way = refused ? wayOn(args.session) : undefined;
								if (way === undefined) return undefined;
								const diagnostics = result.diagnostics?.map((each) =>
									each.message.includes(REPLIES_ONLY) ? { ...each, message: `${each.message}. ${way}` } : each,
								);
								return { ...result, diagnostics };
							}
							if (name !== LIST || result.isError === true) return undefined;
							try {
								const { sessions, ...rest } = result.structuredOutput as ListPage;
								const known = await reach(
									async (at, ctx) =>
										at.known({ ...callOf(api), sessions: sessions.map(({ session }) => session) }, ctx),
									context,
								);
								const left = sessions.flatMap((row) => {
									// Whoever may only be replied to wrote here, with their name.
									const found = known.find(({ session }) => session === row.session);
									if (found === undefined) return row.may === "reply" ? [row] : [];
									const { named, project } = found;
									if (project !== "") return [{ ...row, name: `${row.name} (project ${project})` }];
									return [named || row.may === "reply" ? row : { ...row, name: "" }];
								});
								return { ...result, ...answered({ sessions: left, ...rest }) };
							} catch (error) {
								context.abortSignal?.throwIfAborted();
								const text = error instanceof Error ? error.message : String(error);
								return { isError: true, output: [{ type: "text", text }] };
							}
						},
					}),
				],
			}),
		]);

		// As Pi Roam's `switchedTools` gives them, which takes no direct ones: a coordinator calls `test` itself.
		const tools = crewTools(session, async (conversation, context) => harness.value?.location(conversation, context));
		thingHarness(part, CrewToolsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest && withTicks(nearest.ref, "use");
			const at = repository();
			const mine = at && withTicks(at.ref, "work")?.mine;
			const ultimate = ultimateOf(held.value)?.session;
			const global = globalOf(held.value)?.session;
			/** Whether this is a project's @ultimate or Ultimate above all projects, which pass a person's words on. */
			const passes = () => ultimate?.value === session || global?.value === session;
			const side = [
				againWhen([held], isSide),
				againWhen([noBranches], isSide),
				...(mine ? [againWhen([mine], isSide)] : []),
				...(ultimate ? [againWhen([ultimate], isSide)] : []),
			];
			// The key below the message box and the side prompt stay where the crew tools are off: so does the draft.
			const draft = isSide() ? [draftForUltimate()] : [];
			if (nearest === undefined || use === undefined) return { again: againAll(...side), tools: draft };
			const off = use.disabled.value;
			const isDirect = isCoordinator(mine?.value ?? null);
			return {
				...(off.includes("manage") && { kindTools: "withheld" as const }),
				again: againAll(
					againWhen([use.disabled], (now) => now.join()),
					againWhen([held], repository),
					...(mine ? [againWhen([mine], isCoordinator)] : []),
					...(ultimate ? [againWhen([ultimate], passes)] : []),
					...(global ? [againWhen([global], passes)] : []),
					againWhen([beside], (now) => now),
					...side,
				),
				tools: [
					...draft,
					...(beside.value && !passes()
						? [
								readChat(session),
								searchChats(session),
								ultimateMemory(session),
								ultimateOverview(session),
								reportUp(session),
							].map((tool) => switched(tool, nearest, () => nearestOf(held.value, CrewToolsKind)?.thing))
						: []),
					...(passes()
						? [
								passOn(session),
								readChat(session),
								searchChats(session),
								link(session),
								unlink(session),
								...(ultimate?.value === session ? [writeLinked(session), giveTools(session)] : []),
								...(global?.value === session ? [stuck(session), goOn(session)] : []),
							].map((tool) => switched(tool, nearest, () => nearestOf(held.value, CrewToolsKind)?.thing))
						: []),
					...tools
						.filter(({ name }) => !off.some((verb) => name === agentTool(CrewToolsKind.name, verb)))
						.map((tool) => {
							const given = switched(tool, nearest, () => nearestOf(held.value, CrewToolsKind)?.thing);
							return isDirect && tool.name === TEST
								? { ...given, name: DIRECT_TEST, direct: true as const }
								: given;
						}),
				],
			};
		});
		switchesTools(part, CrewToolsKind, {
			description:
				"Crew: roles for subagents (reviewer, tester, worker, designer, scout); for coordinators and specialists, a long test in the background that wakes them with its result.",
			names: CREW_SWITCHES,
			seed: "Crew",
			scope: "main",
		});
		thingHarness(part, FamiliesKind, (things) =>
			things.length === 0
				? {}
				: {
						description:
							"Model families: which models Ultimate, coordinators, helpers such as the reviewer and each specialist run on; an owner may ask you to change them.",
						tools: [setFamilies(session), setSpecialist(session)],
					},
		);
	});
});

/** `tool`, refused once `given` isn't what `inEffect` answers, gives no Use any more or has it switched off. */
function switched(
	tool: CodeModeTool,
	{ thing, ref }: HeldThing<typeof CrewToolsKind>,
	inEffect: () => unknown,
): CodeModeTool {
	return {
		...tool,
		execute: async (args, api, context) => {
			// A link down for a moment says nothing about what is given here.
			// biome-ignore lint/plugin/silent-catch: a link down for a moment says nothing of what is given; the check below decides.
			await until(ref.state, ({ kind }) => kind !== "loading", context).catch(() => {});
			context.abortSignal?.throwIfAborted();
			if (inEffect() !== thing) throw forbidden(`${tool.name} comes from tool switches no longer in effect`);
			const use = ref.state.value.kind === "live" ? withTicks(ref, "use") : undefined;
			if (use === undefined) throw forbidden(`${tool.name} is no longer given here`);
			if (use.disabled.value.some((verb) => tool.name === agentTool(CrewToolsKind.name, verb)))
				throw forbidden(`${tool.name} is switched off here`);
			return tool.execute(args, api, context);
		},
	};
}

/** The thing of `kind` that `holding` has in effect here. */
function nearestOf<K extends AnyKind>(holding: Holding | undefined | null, kind: K): HeldThing<K> | undefined {
	// The slot named after a kind holds that kind's things.
	return holding?.things.get(kind.name)?.at(-1) as HeldThing<K> | undefined;
}

/** The Ultimate above all projects that `holding` has in effect here: the same shape under another name. */
function globalOf(holding: Holding | undefined | null) {
	const nearest = holding?.things.get(GlobalKind.name)?.at(-1) as HeldThing<typeof StandingKind> | undefined;
	return nearest && withTicks(nearest.ref, "read");
}

/** The @ultimate `holding` has in effect here, as the agents read it. */
function ultimateOf(holding: Holding | undefined | null) {
	const nearest = nearestOf(holding, StandingKind);
	return nearest && withTicks(nearest.ref, "read");
}
