// The agent's side. In a specialist's chat: its own text, its memory, the tools and skills its file names and no others, and where
// `write` and `edit` may go. In @ultimate's session: who the specialists are. Everywhere else nothing.
import {
	allow,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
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
	chord,
	configure,
	defineExtension,
	type EntryRecord,
	type ExecutionEnv,
	type Extension,
	hook,
	section,
	ToolTask,
	WorkerRuntime,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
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
import { ASK } from "../ask/contract.ts";
import { answerOf } from "../shared/answer-of.ts";
import { isRewritten } from "../shared/rewritten.ts";
import { ChatSubject } from "./contract.subject.ts";
import { type Mine, SpecialistsKind } from "./contract.ts";
import { ASK_ULTIMATE } from "./names.ts";
import { givenOf, isGiven, missingTools, namesOf, onlyGroups, onlySkills } from "./narrow.ts";
import { AnswerOf, SAID_MAX } from "./own.ts";
import { specialistsPlugin } from "./plugin.ts";
import { identity, memoryText, type Other, specialistText, subjectText, ultimateText } from "./prompt.ts";
import { replyOf } from "./reply.ts";
import { askSpecialist, askUltimate, commitFiles, look, recall, remember, setSubject, task } from "./tools.ts";

const OWN = "specialist";
const MEMORY = "work_memory";
const SUBJECT = "chat_subject";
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

type EntryId = EntryRecord["id"];
type Text = string | undefined | Promise<string | undefined>;

/** How a question's answer is read: the tool by which an agent asks people, and as much of an answer as is told. */
const READING = { ask: ASK, max: SAID_MAX };

/** How far the time a file was changed may lie behind the clock, in ms. */
const CLOCK_MS = 20;

/** How long the server may take, in ms. */
const LOAD_MS = 10_000;

export default defineFacet((host) => {
	// What became of another specialist's question to this chat, for the server.
	host.serve(
		AnswerOf,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const opened = async (context: Context) => {
				const open = (await until(harness, (now) => now !== undefined, context))!;
				await open.ready(context);
				return open;
			};
			return {
				look: async ({ conversation, request, known }, context) => {
					const open = await opened(context);
					const looked = await answerOf(open, conversation, request, known, READING, context);
					if (looked.kind !== "ended" || looked.end !== "asks") return looked;
					// The answer that asked, after which the people's reply is followed.
					const found = await open.durable.conversation(conversationId(conversation), context);
					const record = await found?.commit((tx) => tx.submissionByRequest(found.id, request), context);
					return record?.status === "done" ? { ...looked, entry: record.answer } : looked;
				},
				after: async ({ conversation, after }, context) =>
					replyOf(await opened(context), conversation, after as unknown as EntryId, READING, context),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("specialists: the server alone asks this")),
		},
	);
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
		const standing = () =>
			held.value?.things.get(StandingKind.name)?.at(-1) as HeldThing<typeof StandingKind> | undefined;
		const ultimateNow = () => {
			const at = standing();
			return at && withTicks(at.ref, "read")?.session;
		};
		const isUltimate = () => ultimateNow()?.value === session;
		/** The project's other specialists that start chats now, which `now` may ask. */
		const others = (now: Mine): Other[] =>
			(workOf(thing())?.specialists.value ?? []).flatMap(({ id, is, gone }) =>
				id === now.id || is === null || gone ? [] : [{ id, name: is.name, description: is.description }],
			);
		/** The tools under way that may change files, by their tasks. */
		const calls = new Map<number, { readonly since: number; readonly gone: string[] | null }>();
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
		const other = (key: string, words: (now: Mine, text: () => Text, extensions: readonly Extension[]) => Text) =>
			wrapSection(key, (base) => ({
				...base,
				render: (input, context) => {
					const now = mine();
					const text = async () => base.render(input, context);
					return !now || isSubagent(input.conversationId) ? text() : words(now, text, input.agent.extensions);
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
						return specialistText(now, others(now));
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
					section(SUBJECT, async ({ conversationId, shown }, context) => {
						if (!mine() || isSubagent(conversationId)) return undefined;
						const bounded = withAbortSignal(AbortSignal.timeout(LOAD_MS), context);
						try {
							const subject = await chord(async (ctx) => {
								const of = await ctx.get(ChatSubject, { session });
								return of.subject.value;
							}, bounded);
							return subject === null ? undefined : subjectText(subject);
						} catch (error) {
							context.abortSignal?.throwIfAborted();
							reportError("specialists: what a chat is about; as it was told last", error, context);
							return shownText(shown, SUBJECT);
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
					other("codemode", async ({ is }, text, extensions) => {
						const all = await text();
						return (
							all &&
							[onlyGroups(all, namesOf(is), extensions), ...notFound(missingTools(is.tools, extensions))].join(
								"\n",
							)
						);
					}),
					other("skills", async ({ is }, text) => {
						const { text: own, missing } = onlySkills(await text(), is.skills);
						return [...(own === undefined ? [] : [own]), ...notFound(missing)].join("\n") || undefined;
					}),
				],
				hooks: [
					hook(ToolTask, {
						// What a tool of this chat changed in its folders is this chat's to commit.
						afterTool: async ({ name, arguments: args }, result, api, context) => {
							const now = mine();
							const began = calls.get(Number(api.taskId));
							calls.delete(Number(api.taskId));
							if (!now || began === undefined) return undefined;
							const names = name === "write" || name === "edit";
							// It changed nothing; a command that failed may have.
							if (names && result.isError === true) return undefined;
							try {
								const path = names ? await ownPath(name, args, api.conversationId, now, context) : undefined;
								if (names && path === undefined) return undefined;
								await workOf(thing())?.claim({ ...began, ...(path && { path }) }, context);
							} catch (error) {
								context.abortSignal?.throwIfAborted();
								reportError("specialists: whose files these are; the chat can't commit them", error, context);
							}
							return undefined;
						},
						// Its threads and helpers too, whatever they were given.
						beforeTool: async ({ name, arguments: args }, api, context) => {
							const now = mine() ?? (await unknownYet(context));
							if (now === null) return undefined;
							if (now === undefined)
								return {
									block: "The connection to Pi's server is down, so nothing was done. Try again in a moment.",
								};
							const names = namesOf(now.is);
							if (!isGiven(names, name) && !(HELPERS_OWN.includes(name) && isSubagent(api.conversationId)))
								return { block: `${name} is none of the tools ${now.is.name} has: its file names them.` };
							if (name !== "write" && name !== "edit") {
								if (changes(now, name)) calls.set(Number(api.taskId), await begun(context));
								return undefined;
							}
							if ((await ownPath(name, args, api.conversationId, now, context)) !== undefined) {
								calls.set(Number(api.taskId), { since: sinceNow(), gone: null });
								return undefined;
							}
							const { writes } = now.is;
							return {
								block: `${name} is refused there: ${now.is.name} ${
									writes.length === 0
										? "has no folder of its own"
										: `changes files only in ${writes.join(", ")}`
								} in this project, by their exact names. What should change elsewhere is @ultimate's to have done (\`${ASK_ULTIMATE}\`).`,
							};
						},
					}),
				],
			}),
		]);

		/** Whether tool `name` can change files in the folders of `now` without naming them. */
		const changes = ({ is }: Mine, name: string) =>
			is.writes.length > 0 && isGiven([...is.files, ...is.tools], name) && name !== "read";
		/** How things stand as a tool begins, for `claim` once it ended. */
		const begun = async (context: Context) => {
			const since = sinceNow();
			const gone = await workOf(thing())
				?.gone({}, context)
				.catch((error) => {
					if (!context.abortSignal?.aborted)
						reportError("specialists: what is gone as a tool begins", error, context);
					return undefined;
				});
			return { since, gone: gone ?? null };
		};
		/** The file `args` of `write` or `edit` name, from the repository's top; `undefined`: it is in no folder of `now`. */
		const ownPath = async (
			name: string,
			args: unknown,
			id: Parameters<typeof conversationKey>[0],
			now: Mine,
			context: Context,
		): Promise<string | undefined> => {
			const env = await environmentOf(id, context);
			const { path } = args as { readonly path?: unknown };
			if (env === undefined || typeof path !== "string") return undefined;
			// Where the exact name isn't there, `edit` takes one that only looks like it.
			if (name === "edit" && !(await env.canonicalPath(path, context)).ok) return undefined;
			return pathOf(env, path, now, context);
		};

		/**
		 * What `mine` can't say: `null` for a chat that never was a specialist's, as every one where there are none; `undefined` for
		 * one that was. An error here is told and holds nobody up: this is asked before each tool call of every session.
		 */
		const unknownYet = async (context: Context): Promise<null | undefined> => {
			if (last === null) return null;
			try {
				const known = settings.value;
				const main = known?.known === true ? conversationId(known.main) : undefined;
				const conversation = main && (await harness.value?.durable.conversation(main, context));
				// The tools of its main conversation were narrowed once, and that stays with it.
				const isNarrowed = await conversation?.commit(async (tx) => {
					const { tools } = await tx.doc(AgentDoc, conversation.id);
					return Array.isArray(tools) && tools.includes(ASK_ULTIMATE);
				}, context);
				if (isNarrowed) return undefined;
				if (isNarrowed === false && held.value && thing() === undefined) last = null;
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				reportError("specialists: whether this is a specialist's chat; its tools run", error, context);
			}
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
			const ultimate = ultimateNow();
			return {
				again: againAll(
					againWhen([work.mine], (own) => own && JSON.stringify([own.id, own.is])),
					againWhen([work.specialists], () => now && JSON.stringify(others(now))),
					// Which session is @ultimate's may be known only later.
					againWhen([held], standing),
					...(ultimate ? [againWhen([ultimate], isUltimate)] : []),
				),
				ready: async () => {
					// Not waited for: it waits itself until every part is ready.
					if (now && live) void narrowMain(live);
				},
				...(now && {
					tools: [
						askUltimate(at.thing),
						remember(at.thing),
						recall(at.thing, now.id),
						setSubject,
						...(others(now).length === 0 ? [] : [askSpecialist(at.thing, others(now))]),
						...(now.is.writes.length === 0 ? [] : [commitFiles(at.thing, now.is.writes)]),
					],
				}),
				...(isUltimate() && {
					description: "Work for this project's specialists, and what they remember.",
					tools: [look(at.thing), task(at.thing)],
				}),
			};
		});
	});
});

/** What a specialist is told of `missing`, skills or tools its file names. */
const notFound = (missing: readonly string[]) =>
	missing.length === 0
		? []
		: [`Named in your file, but not found here: ${missing.join(", ")}. Say so when you need one.`];

/** Now, as `claim` takes it. */
const sinceNow = () => (Date.now() - CLOCK_MS) * 1000;

/** `path`, as a file tool takes it in `env`, from the repository's top; `undefined`: it is not in a folder of `now`, or by a link. */
async function pathOf(
	env: ExecutionEnv,
	path: string,
	{ folder, is }: Mine,
	context: Context,
): Promise<string | undefined> {
	const top = folder === "" ? undefined : await realOf(env, folder, context);
	const full = await realOf(env, path, context);
	if (top === undefined || !full?.startsWith(`${top}/`)) return undefined;
	const from = full.slice(top.length + 1);
	// Where the links lead, compared with the folders as the file names them: one that is a link itself is none of its own.
	return is.writes.some((own) => from.startsWith(`${own}/`)) ? from : undefined;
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
