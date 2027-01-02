// The server side: who sees the specialists and what they remember, a chat made from one, and what a chat's agent may do here:
// remember, ask @ultimate for something, commit its own files. Every right is looked up at the call, from the link's own caller.
import { relative, resolve } from "node:path";
import {
	allow,
	arr,
	type Caller,
	type Ctx,
	callerKeyOf,
	checkValue,
	constant,
	defineFacet,
	deny,
	epochNow,
	forbidden,
	invalid,
	isChordError,
	NO_TIME,
	obj,
	orderedEntries,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	str,
	type TableItem,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	Gives,
	givesTo,
	makeWorkspace,
	OneThing,
	ServerRuntime,
	SessionAccess,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type MainModel, MainModels, ultimateAt, ultimateIn } from "../agent/contract.server.ts";
import { type Memory, type MemoryLine, PassedEntry } from "../agent/contract.ts";
import { AnswerEntry, ASK } from "../ask/contract.ts";
import { Fired } from "../automations/contract.ts";
import { OpenSessions, OwnCommits } from "../branches/contract.server.ts";
import { workerOnly } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { type Asking, answeredBy, askersOf, type Place } from "../shared/asked.ts";
import { everyReader, isClosed, isPrivate } from "../shared/closed.ts";
import { send } from "../shared/deliver.ts";
import { AskStore, askIdOf, askRow, serveAsking } from "./asking.ts";
import { type ChatsOf, SpecialistChats } from "./contract.chats.ts";
import { ChatOwner, SpecialistsMove } from "./contract.server.ts";
import { ChatSubject } from "./contract.subject.ts";
import { type SuppliedSpecialist, SuppliedSpecialists } from "./contract.supply.ts";
import {
	Asked,
	type AskedData,
	type Mine,
	type Specialist,
	type SpecialistId,
	type SpecialistsId,
	SpecialistsKind,
	Wish,
	type WishData,
} from "./contract.ts";
import { serveFollowing } from "./follow.ts";
import { messages } from "./messages.ts";
import { ASK_SPECIALIST, TASK } from "./names.ts";
import { SubjectOf } from "./own.ts";
import { askedText, wishText } from "./prompt.ts";
import { ALL, type Chat, type Known, SpecialistsStore, serveStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];
type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;

const refused = (why: string) => forbidden(`specialists: ${why}`);
const notHere = () =>
	forbidden("specialists: this is for people of the project, at the project", {
		message: messages.message("notHere"),
	});

/** What a plugin supplies has to be this, checked at each contribution: its copy of the contract may be older, or wrong. */
const Supplied = arr(obj({ project: WorkspaceId, name: str({ min: 1, max: 100 }), text: str() }));

export default defineFacet((host, self) => {
	// A contribution that isn't what the contract says counts for nothing, and one of a project and name that another plugin
	// supplies too is left out, the first by plugin name kept: each is reported.
	host.serve(SuppliedSpecialists, {
		compose: (table, { report }) => {
			const kept: TableItem<SuppliedSpecialist>[] = [];
			for (const entry of table) {
				const why = checkValue(Supplied, entry.value);
				if (why !== undefined)
					report({ message: `its specialists aren't as the contract says: ${why}`, plugins: [entry.plugin] });
			}
			const valid = table.filter(({ value }) => checkValue(Supplied, value) === undefined);
			for (const item of orderedEntries(valid, (value) => value)) {
				const taken = kept.find(
					({ value }) => value.project === item.value.project && value.name === item.value.name,
				);
				if (taken === undefined) kept.push(item);
				else
					report({
						message: `specialist ${item.value.name} is supplied twice for one project`,
						plugins: [taken.plugin, item.plugin],
					});
			}
			return kept;
		},
	});
	serveStore(host);
	serveFollowing(host);
	serveAsking(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(SpecialistsStore, {})).forget({ workspace: session }, ctx);
		await (await ctx.get(AskStore, {})).forget({ session }, ctx);
	});
	host.serve(
		SpecialistChats,
		({ project }, principal, _admitted, self) => {
			const store = self.get(SpecialistsStore, {});
			const runtime = self.registry(ServerRuntime);
			const modelSet = self.registry(MainModels);
			// Only a person is admitted.
			const { person } = principal as Person;
			const caller: Caller = { kind: "person", person };
			const homes = self.liveQuery(store.homes.all, {}, { first: ALL });
			const known = self.liveQuery(store.known.all, {}, { first: ALL });
			const chats = self.liveQuery(store.chats.all, {}, { first: ALL });
			const open = self.get(OpenSessions, { caller: callerKeyOf(caller) }).sessions;
			/** What the project's thing gives them there: a guest of one chat gets nothing here. */
			const ticks = self.derive([homes, givesTo(self, project, caller)], ([{ rows }, given]) => {
				const thing = rows.find((each) => each.project === project)?.thing;
				return (thing !== undefined && given[thing]?.ticks) || [];
			});
			return {
				specialists: self.derive(
					[ticks, known, chats, open],
					([may, { rows }, { rows: all }, sessions]): ChatsOf[] =>
						may.includes("read")
							? rows
									.filter((row) => row.project === project)
									.map(({ id, is, gone }) => ({
										id,
										name: is?.name ?? id,
										canStart: may.includes("use") && is !== null && gone === 0,
										chats: all
											.filter(
												(chat) =>
													chat.project === project &&
													chat.id === id &&
													chat.subject !== "" &&
													sessions.includes(chat.session),
											)
											.map(({ session, subject }) => ({ session, subject })),
									}))
							: [],
				),
				start: ({ id, subject }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (!ticks.value.includes("use")) throw notHere();
						const about = subjectOf(subject);
						// Its name until the first message names it.
						const asked = { id: id as SpecialistId, person, project, subject: about, called: about };
						return { session: await chatWith(asked, modelSet.value, runtime.value.host, root) };
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("specialists: this is for people")),
		},
	);
	host.serve(ChatOwner, (_params, self) => {
		const store = self.get(SpecialistsStore, {});
		return {
			of: async ({ session }, ctx) => {
				const [chat] = (await store.chats.one.page({ session }, 1, ctx)).items;
				if (chat === undefined) return null;
				const { project, id } = chat;
				const known = (await store.known.all.page({}, ALL, ctx)).items;
				const name = known.find((each) => each.project === project && each.id === id)?.is?.name ?? id;
				const set = (await store.models.all.page({}, ALL, ctx)).items.find(
					(each) => each.project === project && each.id === id,
				);
				return { project, id, name, model: set?.model ?? null };
			},
		};
	});
	host.serve(SpecialistsMove, (_params, self) => {
		const store = self.get(SpecialistsStore, {});
		const linesOf = async (project: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) =>
			(await store.lines.all.page({}, ALL, ctx)).items.filter((each) => each.project === project);
		const modelsOf = async (project: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) =>
			(await store.models.all.page({}, ALL, ctx)).items.filter((each) => each.project === project);
		return {
			export: async ({ project }, ctx) => {
				const lines = await linesOf(project, ctx);
				const models = await modelsOf(project, ctx);
				const ids = new Set([...lines.map(({ id }) => id), ...models.map(({ id }) => id)]);
				const found = [];
				for (const id of ids) {
					const slugs = lines.filter((each) => each.id === id).map(({ line }) => line.slug);
					const memories = await store.memories({ project, id, slugs }, ctx);
					found.push({
						id,
						memories: memories.map(({ slug, kind, line, body }) => ({ slug, kind, line, body })),
						model: models.find((each) => each.id === id)?.model ?? null,
					});
				}
				return found;
			},
			import: async ({ project, specialists }, ctx) => {
				const lines = await linesOf(project, ctx);
				const models = await modelsOf(project, ctx);
				const done: string[] = [];
				for (const { id, memories, model } of specialists) {
					const here = new Set(lines.filter((each) => each.id === id).map(({ line }) => line.slug));
					const added = memories.filter(({ slug }) => !here.has(slug));
					if (added.length > 0) {
						await store.remember({ project, id, ops: added.map((memory) => ({ op: "add", ...memory })) }, ctx);
						done.push(`${id}: ${added.length} memories added`);
					}
					if (model !== null && !models.some((each) => each.id === id)) {
						await store.setModel({ project, id, model }, ctx);
						done.push(`${id}: its model set to ${model.model}`);
					}
				}
				return done;
			},
		};
	});
	const ownChat = { admit: workerOnly("specialists: only a chat's own agents say what it is about") };
	host.serve(
		ChatSubject,
		({ session }, _principal, _admitted, self) => {
			const chat = self.liveQuery(self.get(SpecialistsStore, {}).chats.one, { session }, { first: 1 });
			return { subject: self.derive([chat], ([{ rows }]) => rows[0]?.subject || null) };
		},
		ownChat,
	);
	// Its tool `set_subject` writes here; plugins elsewhere that copied `own.ts` still read here.
	host.serve(
		SubjectOf,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(SpecialistsStore, {});
			const chat = self.liveQuery(store.chats.one, { session }, { first: 1 });
			const runtime = self.registry(ServerRuntime);
			return {
				subject: self.derive([chat], ([{ rows }]) => rows[0]?.subject || null),
				set: ({ subject }, ctx) =>
					runtime.value.host.root((root) => store.about({ session, subject: subjectOf(subject) }, root), ctx),
			};
		},
		ownChat,
	);
	thingServer(host, SpecialistsKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(SpecialistsStore, {});
			const runtime = self.registry(ServerRuntime);
			const modelSet = self.registry(MainModels);
			const homes = self.liveQuery(store.homes.all, {}, { first: ALL });
			const known = self.liveQuery(store.known.all, {}, { first: ALL });
			const chats = self.liveQuery(store.chats.all, {}, { first: ALL });
			const open =
				caller.kind === "person"
					? self.get(OpenSessions, { caller: callerKeyOf(caller) }).sessions
					: constant<SessionId[]>([]);

			/** Runs `act` as the server, with the project this thing is of. */
			const acting = <T>(ctx: Root, act: (project: WorkspaceId, root: Root) => Promise<T>): Promise<T> =>
				runtime.value.host.root(async (root) => {
					const home = (await store.homes.all.page({}, ALL, root)).items.find((each) => each.thing === thing);
					if (home === undefined) throw refused("this project has none now");
					return act(home.project, root);
				}, ctx);
			/** The same for a person who holds it at the project: through a session, its guest would be let in. */
			const byPerson = <T>(ctx: Root, act: (person: PersonId, project: WorkspaceId, root: Root) => Promise<T>) =>
				acting(ctx, async (project, root) => {
					if (caller.kind !== "person" || workspace !== project) throw notHere();
					return act(caller.person, project, root);
				});
			/** The same for the agents of one of their chats, whoever asked them. */
			const byChat = <T>(ctx: Root, act: (chat: Chat, root: Root) => Promise<T>) =>
				acting(ctx, async (project, root) => {
					const chat = await chatOf(caller, project, root);
					if (chat === undefined) throw refused("only a specialist's own chat does this");
					return act(chat, root);
				});
			const mine = () => {
				if (caller.kind !== "agent") return constant(null);
				const { session } = caller;
				return self.derive([homes, chats, known], ([{ rows: places }, { rows: all }, { rows }]): Mine | null => {
					// Also where somebody moved it to another project: it stays what it is, held to its own folders.
					const chat = all.find((each) => each.session === session);
					const own = chat && rows.find((each) => each.project === chat.project && each.id === chat.id);
					if (!own?.is) return null;
					const home = places.find((each) => each.project === own.project);
					return { id: own.id, is: own.is, gone: own.gone === 1, folder: home?.folder ?? "" };
				});
			};
			return {
				specialists: () =>
					self.derive(
						[homes, chats, known, open],
						([{ rows: places }, { rows: all }, { rows }, sessions]): Specialist[] => {
							const project = places.find((each) => each.thing === thing)?.project;
							const here = all.filter((each) => each.project === project && sessions.includes(each.session));
							const only =
								caller.kind === "person" && workspace !== project
									? here.filter(({ session }) => session === workspace)
									: undefined;
							return rows
								.filter(
									(row) =>
										row.project === project && (only === undefined || only.some(({ id }) => id === row.id)),
								)
								.map((row) => shownOf(row, only ?? here))
								.sort((a, b) => (a.is?.name ?? a.id).localeCompare(b.is?.name ?? b.id));
						},
					),
				by: self.derive([homes, known], ([{ rows: places }, { rows }]) => {
					const project = places.find((each) => each.thing === thing)?.project;
					// A guest of one chat sees none, as of models.
					if (caller.kind === "person" && workspace !== project) return {};
					return Object.fromEntries(
						rows.flatMap((row) => (row.project === project && row.by !== "" ? [[row.id, row.by]] : [])),
					);
				}),
				models: self.derive(
					[homes, self.liveQuery(store.models.all, {}, { first: ALL })],
					([{ rows: places }, { rows }]) => {
						const project = places.find((each) => each.thing === thing)?.project;
						// A guest of one chat sees no other specialist's.
						if (caller.kind === "person" && workspace !== project) return {};
						return Object.fromEntries(
							rows.flatMap((row) => (row.project === project ? [[row.id, row.model]] : [])),
						);
					},
				),
				setModel: ({ id, model }, ctx) =>
					byPerson(ctx, async (_person, project, root) => {
						await knownAt(project, id, root);
						await store.setModel({ project, id, model }, root);
						return null;
					}),
				memories: () => {
					if (caller.kind !== "person") return constant(null);
					const lines = self.liveQuery(store.lines.all, {}, { first: ALL });
					return self.derive([homes, lines], ([{ rows: places }, { rows }]) => {
						const project = places.find((each) => each.thing === thing)?.project;
						if (workspace !== project) return null;
						const of = new Map<string, MemoryLine[]>();
						for (const { project: at, id, line } of rows)
							if (at === project) of.set(id, [...(of.get(id) ?? []), line]);
						return Object.fromEntries(of);
					});
				},
				mine,
				start: ({ id, called }, ctx) =>
					byPerson(ctx, async (person, project, root) => ({
						session: await chatWith(
							{ id, called, person, project, subject: "" },
							modelSet.value,
							runtime.value.host,
							root,
						),
					})),
				text: ({ id }, ctx) =>
					byPerson(ctx, async (_person, project, root) => (await knownAt(project, id, root)).is?.text ?? ""),
				readMemories: ({ id, slugs }, ctx) =>
					byPerson(ctx, async (person, project, root) => {
						const all = await store.memories({ project, id, slugs }, root);
						const opens = await root.get(OpenSessions, { caller: callerKeyOf({ kind: "person", person }) });
						return all.map((each) => sourced(each, opens.sessions.value));
					}),
				forget: ({ id, slug }, ctx) =>
					byPerson(ctx, async (_person, project, root) => {
						await store.remember({ project, id, ops: [{ op: "delete", slug }] }, root);
						return null;
					}),
				recall: ({ id, slugs }, ctx) =>
					acting(ctx, async (project, root) => {
						const isOwn = (await chatOf(caller, project, root))?.id === id;
						const isUltimate = caller.kind === "agent" && caller.session === (await ultimateIn(project, root));
						if (!isOwn && !isUltimate)
							throw refused("only its own chats and @ultimate read what a specialist remembers");
						const lines = (await store.lines.all.page({}, ALL, root)).items;
						return {
							index: lines.flatMap((row) => (row.project === project && row.id === id ? [row.line] : [])),
							// Who reads what an agent says may not open the chat where it was learned.
							memories: (await store.memories({ project, id, slugs }, root)).map((each) =>
								sourced(each, caller.kind === "agent" ? [caller.session] : []),
							),
						};
					}),
				remember: ({ ops }, ctx) =>
					byChat(ctx, ({ project, id }, root) => store.remember({ project, id, ops }, root)),
				wish: ({ text, quoted, call }, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { session, project, id } = chat;
						const ultimate = await ultimateAt(session, runtime.value, root);
						if (ultimate === undefined || !(await isLive(ultimate, root)))
							throw refused("this project's @ultimate isn't there now. Tell the people here what is missing");
						// A person's words go only where everybody who reads them may read where they were said.
						if (quoted && (await isClosed({ session, project: ultimate }, runtime.value.host, root)))
							throw refused(
								"this chat is Private, or somebody who reads @ultimate's chat may not open this one, so a person's words stay here. Send what is wanted in your own words, without theirs, with `quoted` false, and tell the person in a line why",
							);
						const name = (await knownAt(project, id, root)).is?.name ?? id;
						const data: WishData = { session, id, name, text };
						await send(
							{
								session: ultimate,
								id: `wish:${session}:${call}`,
								text: wishText(data),
								entry: { kind: Wish.kind, data },
							},
							{ kind: "agent", session, name },
							root,
						);
						return null;
					}),
				ask: (args, ctx) =>
					acting(ctx, async (project, root) => {
						const chat = await chatOf(caller, project, root);
						const isUltimate = caller.kind === "agent" && caller.session === (await ultimateIn(project, root));
						if (chat === undefined && !isUltimate)
							throw refused(
								"only a specialist's own chat and the project's @ultimate ask a specialist. Tell the people here what you would ask it",
							);
						const from = chat ?? { session: (caller as Extract<Caller, { kind: "agent" }>).session, project };
						return asking(from, args, thing, runtime.value.host, modelSet.value, root);
					}),
				open: (_args, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { open, claimed } = await filesOf(chat, root);
						return open.map(({ path, changed }) => ({ path, mine: claimed.get(path) === changed }));
					}),
				gone: (_args, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { open, claimed } = await filesOf(chat, root);
						return open.flatMap(({ path, gone, changed }) =>
							gone && claimed.get(path) !== changed ? [path] : [],
						);
					}),
				claim: ({ since, path, gone }, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { project, session } = chat;
						const files = (await filesOf(chat, root)).open.filter((each) =>
							each.gone
								? path === undefined && gone !== null && !gone.includes(each.path)
								: each.changed >= since && (path === undefined || each.path === path),
						);
						const claimed = files.map(({ path, changed }) => ({ path, changed }));
						const exact = path !== undefined;
						if (files.length > 0) await store.claim({ project, session, exact, files: claimed }, root);
						return null;
					}),
				commit: ({ files, message }, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { writes, folder, open, claimed } = await filesOf(chat, root);
						const paths = [...new Set(files.map((file) => relative(folder, resolve(folder, file))))];
						for (const path of paths) {
							const now = open.find((each) => each.path === path);
							if (now !== undefined && claimed.get(path) !== now.changed)
								throw refused(
									`${path} was not made or changed last by a tool of this chat, so it counts as somebody else's: leave it to them. If it is yours all the same, as from a command that went on in the background, \`touch\` it, or bring it back and delete it again, and try once more`,
								);
						}
						const named = paths.map((path) => ({ path, changed: claimed.get(path) ?? 0 }));
						const commits = await root.get(OwnCommits, { workspace: chat.project });
						const { commit } = await commits.commit({ folders: writes, files: named, message }, root);
						await store.settle({ project: chat.project, paths }, root);
						return { commit, files: paths };
					}),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(SpecialistsStore, {})).empty({ thing }, ctx);
		},
		workspaceGone: async (workspace, ctx) => {
			await (await ctx.get(SpecialistsStore, {})).forget({ workspace }, ctx);
		},
		// A page from before the models asks only for what version 3 had.
		accepts: { 3: {} },
	});
});

/** How the people behind a call are looked up (`../shared/asked.ts`). */
const ASKING: Asking = {
	tool: ASK_SPECIALIST,
	unseen: "this call was not found in its chat, so nobody can say whose wish it is; try it again",
	refused: (why) => refused(why),
};
/** The same for @ultimate's tool. */
const TASKING: Asking = { ...ASKING, tool: TASK };
const KINDS = { answer: AnswerEntry.kind, ask: ASK, fired: Fired.kind, passed: PassedEntry.kind };

type AskArgs = { readonly id: SpecialistId; readonly subject: string; readonly text: string; readonly call: number };

/** Who asks: a specialist's chat, or the project's @ultimate, which has no `id`. */
type From = Pick<Chat, "session" | "project"> & { readonly id?: SpecialistId };

/**
 * Has `chat` ask specialist `id` in its chat about `subject`: the newest there that everybody behind the call may write in and
 * isn't Private, else a new one in the name of the person whose message the call's run answers. Never more than each of them
 * may: no new chat for who may start none, no chat that somebody who reads the asking one may not open. A run that answers no
 * person's own message asks nobody, so two agents never keep each other going; @ultimate's question counts as the message of
 * the people behind it, once: the asked chat may ask on, the one it asks can't.
 */
async function asking(
	chat: From,
	{ id, subject: asked, text, call }: AskArgs,
	thing: SpecialistsId,
	host: Host,
	modelSet: MainModel,
	root: Root,
): Promise<{ session: SessionId; name: string }> {
	const { session: from, project } = chat;
	const subject = subjectOf(asked);
	if (id === chat.id) throw refused("that is you: ask another specialist");
	const { is, gone } = await knownAt(project, id, root);
	if (is === null || gone === 1)
		throw refused(`${id} is not there now: no file in the repository and no plugin gives it`);
	const { name } = is;
	const key = `${from}:${call}`;
	const store = await root.get(AskStore, {});
	const before = await store.one({ key }, root);
	if (before !== null) return { session: before.to, name };
	const conversation = await mainOf(from, root);
	if (conversation === undefined) throw refused("this chat has no agent now");
	const at = { session: from, conversation };
	const lent = await askersOf(at, call, chat.id === undefined ? TASKING : ASKING, KINDS, root);
	const ultimate = await ultimateIn(project, root);
	const [asker, ...also] =
		lent.asker !== undefined
			? [lent.asker, ...(lent.also ?? [])]
			: chat.id === undefined || ultimate === null
				? []
				: await taskedBy(at, call, ultimate, root);
	if (asker === undefined)
		throw refused(
			chat.id === undefined
				? "you may give a specialist work only while you answer a person's own message; tell the person what you would ask it"
				: "you may ask another specialist only while you answer a person's own message here, or @ultimate's question for one; tell the person what you would ask",
		);
	const people = [asker, ...also];
	const mayAll = async (right: Right, session: SessionId) =>
		(await Promise.all(people.map((person) => may(person, right, session, root)))).every(Boolean);
	const { items } = await (await root.get(SpecialistsStore, {})).chats.all.page({}, ALL, root);
	let to: SessionId | undefined;
	for (const each of items)
		if (each.project === project && each.id === id && each.subject === subject)
			if (
				(await isLive(each.session, root)) &&
				!(await isPrivate(each.session, root)) &&
				(await mayAll("send", each.session))
			) {
				to = each.session;
				break;
			}
	if (to === undefined) {
		for (const person of people)
			if (!(await givesUse(person, project, thing, root)))
				throw refused(
					`${name} has no chat about this that everybody here may write in, and starting one needs the role Editor in this project. Ask an Editor to start one, or name a subject of one there is`,
				);
		to = await chatWith({ id, called: subject, person: asker, project, subject, fixed: true }, modelSet, host, root);
	}
	// Everybody who reads this chat may read the specialist's.
	if (!(await everyReader(to, from, root)))
		throw refused(
			`somebody who reads this chat may not open ${name}'s chat about this, so its answer can't come here. Tell the person what you would ask, so that they ask it there themselves`,
		);
	const there = await mainOf(to, root);
	if (there === undefined) throw refused(`${name}'s chat has no agent now: try again in a moment`);
	const own = chat.id === undefined ? ULTIMATE_NAME : ((await knownAt(project, chat.id, root)).is?.name ?? chat.id);
	const data: AskedData =
		chat.id === undefined
			? { from, id: "" as SpecialistId, name: own, subject, text, people }
			: { from, id: chat.id, name: own, subject, text };
	await send(
		{ session: to, id: askIdOf(key), text: askedText(data), entry: { kind: Asked.kind, data } },
		{ kind: "agent", session: from, name: own },
		root,
	);
	await store.expect(askRow({ key, from, to, there, project, id, name, subject }), root);
	return { session: to, name };
}

const ULTIMATE_NAME = "@ultimate";

/**
 * The people behind @ultimate's questions that the run of call `task` answers, the first one's asker first; none where it
 * answers anything else too: an answer that came back, another agent's question, a person's message (which `askersOf` reads).
 */
async function taskedBy(at: Place, task: number, ultimate: SessionId, root: Root): Promise<PersonId[]> {
	const people = new Set<PersonId>();
	for (const entry of (await answeredBy(at, task, ASKING, { skipped: [] }, root)).entries) {
		const author = inputAuthor(entry);
		if (author === undefined) continue;
		const data = entry.kind === Asked.kind ? (drawnInput(entry)?.data as Partial<AskedData> | undefined) : undefined;
		if (author.kind !== "agent" || author.session !== ultimate || !data?.people?.length) return [];
		for (const person of data.people) people.add(person);
	}
	return [...people];
}

type Right = "read" | "send";

/** Whether `person` may do `right` with `session`'s agent now. */
async function may(person: PersonId, right: Right, session: SessionId, root: Root): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return access.answer.value?.ticks.includes(right) === true;
}

/** Whether `person` may start chats with the specialists of `project`. */
async function givesUse(person: PersonId, project: WorkspaceId, thing: SpecialistsId, root: Root): Promise<boolean> {
	const gives = await root.get(Gives, { workspace: project, callerKey: callerKeyOf({ kind: "person", person }) });
	return gives.answers.value[thing]?.ticks.includes("use") === true;
}

function shownOf({ id, is, fault, gone }: Known, chats: readonly Chat[]): Specialist {
	const { text: _, ...shown } = is ?? { text: "" };
	return {
		id,
		is: is === null ? null : (shown as NonNullable<Specialist["is"]>),
		fault,
		gone: gone === 1,
		chats: chats.flatMap((chat) => (chat.id === id ? [chat.session] : [])),
	};
}

/** The specialist `id` of `project`; refused for no such one. */
async function knownAt(project: WorkspaceId, id: SpecialistId, root: Root): Promise<Known> {
	const { items } = await (await root.get(SpecialistsStore, {})).known.all.page({}, ALL, root);
	const found = items.find((row) => row.project === project && row.id === id);
	if (found === undefined) throw refused(`this project has no specialist ${id}`);
	return found;
}

/** The chat of `project` whose own agents `caller` is. */
async function chatOf(caller: Caller, project: WorkspaceId, root: Root): Promise<Chat | undefined> {
	if (caller.kind !== "agent") return undefined;
	const { items } = await (await root.get(SpecialistsStore, {})).chats.one.page({ session: caller.session }, 1, root);
	return items.find((each) => each.project === project);
}

/** The definition behind `chat`, for its files: refused where it has no folders, or its agents no Work on this device. */
async function ownFiles({ project, id, session }: Chat, root: Root) {
	const { is } = await knownAt(project, id, root);
	if (is === null || is.writes.length === 0) throw refused("this specialist has no folders of its own");
	const agents: Caller = { kind: "agent", session };
	const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
	checkMachine(device, agents, await machineAnswer(await root.get(Things, {}), session, device, agents, root));
	return is;
}

/** `memory`, with where it was learned only if that is one of `sessions`: another one may be Private. */
const sourced = ({ source, ...memory }: Memory, sessions: readonly SessionId[]): Memory =>
	source !== undefined && sessions.includes(source.session) ? { ...memory, source } : memory;

/** What isn't committed in the folders of `chat`, and how the files it claimed were then. */
async function filesOf(chat: Chat, root: Root) {
	const { writes } = await ownFiles(chat, root);
	const commits = await root.get(OwnCommits, { workspace: chat.project });
	const folder = await commits.folder({}, root);
	if (folder === null) throw refused("this project has no repository now");
	const open = await commits.open({ folders: writes }, root);
	const claims = await (await root.get(SpecialistsStore, {})).claims({ project: chat.project }, root);
	const own = claims.filter(({ session }) => session === chat.session);
	return { writes, folder, open, claimed: new Map(own.map(({ path, changed }) => [path, changed])) };
}

/** Whether `person` may open `session` now, as `OpenSessions` has it, which hears of a new one a moment later. */
async function mayOpen(person: PersonId, workspace: SessionId, host: Host, ctx: Root): Promise<boolean> {
	const principal = { kind: "person" as const, person, name: "" };
	try {
		return await host.root(async (root) => (await root.get(Workspace, { workspace })).info.value.present, ctx, {
			principal,
		});
	} catch (error) {
		if (isChordError(error, "forbidden")) return false;
		throw error;
	}
}

/** Whether nobody wrote in `chat` yet, and whoever made it may still open it. */
async function isUnused({ session, called, person }: Chat, host: Host, root: Root): Promise<boolean> {
	if (!(await isLive(session, root))) return false;
	if (!(await mayOpen(person, session, host, root))) return false;
	const place = await root.get(Workspace, { workspace: session });
	const { name } = await until(place.info, () => true, root);
	// Its first message names it, and may say just what it was called.
	if (name !== called) return false;
	const { summary } = await until(withTicks(place, "present")!.activity, () => true, root);
	const now = summary as SessionSummary | null;
	return now === null || (now.run === "idle" && now.answeredAt === NO_TIME);
}

/** Whether `workspace` is there and not archived. */
async function isLive(workspace: WorkspaceId, root: Root): Promise<boolean> {
	const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [workspace] }, root);
	return state?.archived === false;
}

/** `text` as a chat's subject: one line, which no agent or list can take for more than a name. */
function subjectOf(text: string): string {
	const subject = text.trim();
	if (subject === "" || /[\p{C}\p{Zl}\p{Zp}]/u.test(subject))
		throw invalid("args", "specialists: a subject is a name on one line, without control characters");
	return subject;
}

/** `fixed`: it keeps its name, as one another specialist asks in, whose first message is no person's. */
type Wanted = Pick<Chat, "id" | "called" | "person" | "project" | "subject"> & { readonly fixed?: true };

/**
 * `person`'s chat with a specialist about `subject` (empty: nothing yet): a new one in the project's folder, or their last one while
 * nobody wrote in it.
 */
function chatWith(asked: Wanted, modelSet: MainModel, host: Host, root: Root): Promise<SessionId> {
	const { project, id, person, subject } = asked;
	const key = JSON.stringify([project, id, person, subject]);
	const now = making.get(key) ?? madeChat(asked, modelSet, host, root).finally(() => making.delete(key));
	making.set(key, now);
	return now;
}
/** The chats being made: two presses at once get the same one. */
const making = new Map<string, Promise<SessionId>>();

async function madeChat(
	{ id, called, person, project, subject, fixed }: Wanted,
	modelSet: MainModel,
	host: Host,
	root: Root,
): Promise<SessionId> {
	const { is, gone } = await knownAt(project, id, root);
	if (is === null || gone === 1)
		throw invalid("args", `specialists: ${id} is not there now: no file in the repository and no plugin gives it`, {
			message: messages.message("noChats"),
		});
	const store = await root.get(SpecialistsStore, {});
	const last = (await store.chats.all.page({}, ALL, root)).items.find(
		(each) => each.project === project && each.id === id && each.person === person && each.subject === subject,
	);
	if (last !== undefined && (await isUnused(last, host, root))) return last.session;
	const folder = await (await root.get(OwnCommits, { workspace: project })).folder({}, root);
	if (folder === null) throw refused("this project has no repository now");
	const set = (await store.models.all.page({}, ALL, root)).items.find(
		(each) => each.project === project && each.id === id,
	)?.model;
	const model = set ?? (is.family === null ? null : await modelSet(is.family, project, root));
	const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
	const input = {
		location: { kind: "folder" as const, location: { machine, folder } },
		nameFromFirstMessage: fixed !== true,
		...(model && { model }),
	};
	const args = { workspace: project, name: called, input, by: { kind: "person" as const, person } };
	const session = sessionOf((await makeWorkspace(await root.get(Things, {}), SessionWorkspace, args, root)).workspace);
	await store.add({ session, project, id, person, called, subject, at: epochNow() }, root);
	return session;
}
