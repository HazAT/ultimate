// The agent's side. In a specialist's chat: its own text, its memory, the tools and skills its file names and no others, and where
// `write` and `edit` may go. In @ultimate's session: who the specialists are. Everywhere else nothing.
import {
	type Context,
	contribute,
	defineFacet,
	reportError,
	until,
	untilAborted,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	type Conversation,
	configure,
	defineExtension,
	type ExecutionEnv,
	hook,
	section,
	ToolTask,
	WorkerRuntime,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	SessionHarness,
	SessionSettings,
	shownText,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { indexLine } from "../agent/contract.memory.ts";
import { StandingKind } from "../agent/contract.ts";
import { isRewritten } from "../shared/rewritten.ts";
import { type Mine, SpecialistsKind } from "./contract.ts";
import { ASK_ULTIMATE } from "./names.ts";
import { givenOf, isGiven, namesOf, onlyGroups, onlySkills } from "./narrow.ts";
import { specialistsPlugin } from "./plugin.ts";
import { identity, memoryText, specialistText, ultimateText } from "./prompt.ts";
import { askUltimate, commitFiles, look, recall, remember } from "./tools.ts";

const OWN = "specialist";
const MEMORY = "work_memory";
const ULTIMATES = "specialists";

/** What `ultimate.crew` tells every other chat of a project: how builders work, what a side conversation is for, which helpers there are. */
const BUILDERS = ["principles", "side_conversation", "project_helpers"];

/** What a helper calls to reach whoever started it, whatever tools it was given. */
const HELPERS_OWN = [
	"reply",
	"pi__subagents__tools__send",
	"pi__subagents__tools__answer",
	"pi__subagents__tools__list",
];

type Text = string | undefined | Promise<string | undefined>;

/** How long the server may take, in ms. */
const LOAD_MS = 10_000;

export default defineFacet((host) => {
	// Registries are read from an object's `self`.
	contribute(host, specialistsPlugin.id("agent"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		const { session } = runtime;
		const held = part.registry(HeldThings);
		const settings = part.registry(SessionSettings);
		const harness = part.registry(SessionHarness);

		const thing = () =>
			held.value?.things.get(SpecialistsKind.name)?.at(-1) as HeldThing<typeof SpecialistsKind> | undefined;
		const workOf = (at: HeldThing<typeof SpecialistsKind> | undefined) => at && withTicks(at.ref, "work");
		let last: Mine | null | undefined;
		/** What this chat is, `null` for no specialist's; the last answer stays while the server is away, `undefined` before the first. */
		const mine = (): Mine | null | undefined => {
			const now = workOf(thing())?.mine.value;
			// It never stops being one: a project's thing that is gone says nothing about its chats.
			if (now !== undefined && (now !== null || !last)) last = now;
			return last;
		};
		const isUltimate = () => {
			const standing = held.value?.things.get(StandingKind.name)?.at(-1) as
				| HeldThing<typeof StandingKind>
				| undefined;
			return standing !== undefined && withTicks(standing.ref, "read")?.session.value === session;
		};
		const isSubagent = (conversation: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			return now?.known === true && now.conversations.get(conversationKey(conversation))?.name !== undefined;
		};

		/** Has `conversation` offer the tools its file names; by name, so that what comes later is left out until it is looked at again. */
		const narrow = async (conversation: Conversation, is: Mine["is"], context: Context) => {
			const { extensions } = await conversation.agent(context);
			const given = givenOf(namesOf(is), extensions);
			const wanted = given.map(({ name }) => name).join();
			await conversation.commit(async (tx) => {
				const { tools } = await tx.doc(AgentDoc, conversation.id);
				if (!Array.isArray(tools) || tools.join() !== wanted)
					await configure(tx, conversation.id, { tools: given });
			}, context);
		};
		/** Before the first message of a chat, and whenever its file changed. */
		const narrowMain = async (context: Context) => {
			try {
				const open = await until(harness, (opened) => opened !== undefined, context);
				const known = await until(settings, (now) => now?.known === true, context);
				await open!.ready(context);
				const now = mine();
				if (!now || known?.known !== true) return;
				const conversation = await open!.durable.conversation(conversationId(known.main), context);
				if (conversation !== undefined) await narrow(conversation, now.is, context);
			} catch (error) {
				if (!context.abortSignal?.aborted) reportError("specialists: the tools of a chat", error, context);
			}
		};
		let live: Context | undefined;
		part.onLive(async (ctx) => {
			live = ctx;
			await untilAborted(ctx);
		});

		/** A section of `key` that a specialist's chat has in another form, or not at all. */
		const other = (key: string, words: (now: Mine, text: () => Text) => Text) =>
			wrapSection(key, (base) => ({
				...base,
				render: (input, context) => {
					const now = mine();
					const text = async () => base.render(input, context);
					return !now || isSubagent(input.conversationId) ? text() : words(now, text);
				},
			}));

		part.contribute(HarnessPlugins, [
			defineExtension({
				name: specialistsPlugin.id("way-of-working"),
				sections: [
					section(OWN, async ({ conversationId }, context) => {
						const now = mine();
						if (!now || isSubagent(conversationId)) return undefined;
						// The tools of the next request: a server that connected meanwhile, a file that changed.
						const conversation = await harness.value?.durable.conversation(conversationId, context);
						if (conversation !== undefined) await narrow(conversation, now.is, context);
						return specialistText(now);
					}),
					section(MEMORY, async ({ conversationId, shown }, context) => {
						const now = mine();
						const at = thing();
						if (!now || isSubagent(conversationId)) return undefined;
						const had = shownText(shown, MEMORY);
						const conversation = await harness.value?.durable.conversation(conversationId, context);
						if (had !== undefined && conversation && !isRewritten(await conversation.context(context)))
							return had;
						const work = workOf(at);
						if (work === undefined) return had;
						const bounded = withAbortSignal(AbortSignal.timeout(LOAD_MS), context);
						try {
							const { index } = await work.recall({ id: now.id, slugs: [] }, bounded);
							return memoryText(index.map(indexLine));
						} catch (error) {
							context.abortSignal?.throwIfAborted();
							reportError("specialists: what it remembers; not told", error, context);
							return had;
						}
					}),
					// What stands there stays until the context is made anew: a landing never has a whole conversation read again.
					section(ULTIMATES, async ({ conversationId, shown }, context) => {
						if (!isUltimate() || isSubagent(conversationId)) return undefined;
						const had = shownText(shown, ULTIMATES);
						const conversation = await harness.value?.durable.conversation(conversationId, context);
						if (had !== undefined && conversation && !isRewritten(await conversation.context(context)))
							return had;
						const all = workOf(thing())?.specialists.value ?? [];
						return ultimateText(all.flatMap(({ id, is, gone }) => (is === null || gone ? [] : [{ id, is }])));
					}),
				],
				wraps: [
					other("identity", ({ is }) => identity(is)),
					...BUILDERS.map((key) => other(key, () => undefined)),
					other("codemode", async ({ is }, text) => {
						const all = await text();
						return all && onlyGroups(all, namesOf(is));
					}),
					other("skills", async ({ is }, text) => {
						const { text: own, missing } = onlySkills(await text(), is.skills);
						const said =
							missing.length === 0
								? []
								: [`Named in your file, but not found here: ${missing.join(", ")}. Say so when you need one.`];
						return [...(own === undefined ? [] : [own]), ...said].join("\n") || undefined;
					}),
				],
				hooks: [
					hook(ToolTask, {
						// Its threads and helpers too, whatever they were given.
						beforeTool: async ({ name, arguments: args }, api, context) => {
							const now = mine() ?? (await unknownYet(api.conversationId, context));
							if (now === null) return undefined;
							if (now === undefined)
								return {
									block: "The connection to Pi's server is down, so nothing was done. Try again in a moment.",
								};
							const names = namesOf(now.is);
							if (!isGiven(names, name) && !(HELPERS_OWN.includes(name) && isSubagent(api.conversationId)))
								return { block: `${name} is none of the tools ${now.is.name} has: its file names them.` };
							if (name !== "write" && name !== "edit") return undefined;
							const env = await environmentOf(api.conversationId, context);
							const path = (args as { readonly path?: unknown }).path;
							if (env !== undefined && typeof path === "string" && (await isOwn(env, path, now, context)))
								return undefined;
							const { writes } = now.is;
							return {
								block: `${name} is refused there: ${now.is.name} ${
									writes.length === 0
										? "has no folder of its own"
										: `changes files only in ${writes.join(", ")}`
								} in this project. What should change elsewhere is @ultimate's to have done (\`${ASK_ULTIMATE}\`).`,
							};
						},
					}),
				],
			}),
		]);

		/** Of a chat nobody has said anything of yet: `null` where it never was a specialist's, `undefined` where it was. */
		const unknownYet = async (id: Parameters<typeof conversationKey>[0], context: Context) => {
			if (last === null) return null;
			const conversation = await harness.value?.durable.conversation(id, context);
			const tools = (await conversation?.commit((tx) => tx.doc(AgentDoc, id), context))?.tools;
			// Its tools were narrowed once, and that stays with it.
			if (Array.isArray(tools) && tools.includes(ASK_ULTIMATE)) return undefined;
			if (held.value && thing() === undefined) last = null;
			return null;
		};
		const environmentOf = async (id: Parameters<typeof conversationKey>[0], context: Context) => {
			const at = await harness.value?.location(conversationKey(id), context);
			return at && harness.value?.env(at, context);
		};

		thingHarness(part, SpecialistsKind, (things) => {
			const at = things.at(-1);
			const work = workOf(at);
			if (at === undefined || work === undefined) return {};
			const now = mine();
			return {
				again: againWhen([work.mine], (own) => own && JSON.stringify([own.id, own.is])),
				ready: async () => {
					// Not waited for: it waits itself until every part is ready.
					if (now && live) void narrowMain(live);
				},
				...(now && {
					tools: [
						askUltimate(at.thing),
						remember(at.thing),
						recall(at.thing, now.id),
						...(now.is.writes.length === 0 ? [] : [commitFiles(at.thing, now.is.writes)]),
					],
				}),
				...(isUltimate() && {
					description: "What this project's specialists remember; yours to read.",
					tools: [look(at.thing)],
				}),
			};
		});
	});
});

/** Whether `path`, as a file tool takes it in `env`, is in one of the folders of `now`, by no link that leads elsewhere. */
async function isOwn(env: ExecutionEnv, path: string, { folder, is }: Mine, context: Context): Promise<boolean> {
	if (folder === "") return false;
	const full = await realOf(env, path, context);
	if (full === undefined) return false;
	for (const own of is.writes) {
		const root = await realOf(env, `${folder}/${own}`, context);
		if (root !== undefined && full.startsWith(`${root}/`)) return true;
	}
	return false;
}

/** The full path of `path`, links followed as far as it is there already; `undefined`: it can't be said. */
async function realOf(env: ExecutionEnv, path: string, context: Context): Promise<string | undefined> {
	const absolute = await env.absolutePath(path, context);
	if (!absolute.ok) return undefined;
	const missing: string[] = [];
	for (let at = absolute.value; ; ) {
		const real = await env.canonicalPath(at, context);
		if (real.ok) return [real.value.replace(/\/$/, ""), ...missing].join("/");
		// A link that leads nowhere yet isn't there either, but writing goes through it.
		const info = await env.fileInfo(at, context);
		if (info.ok) return undefined;
		const cut = at.lastIndexOf("/");
		if (cut < 0 || at === "/") return undefined;
		missing.unshift(at.slice(cut + 1));
		at = at.slice(0, cut) || "/";
	}
}
