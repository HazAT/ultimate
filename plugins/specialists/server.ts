// The server side: who sees the specialists and what they remember, a chat made from one, and what a chat's agent may do here:
// remember, ask @ultimate for something, commit its own files. Every right is looked up at the call, from the link's own caller.
import { relative, resolve } from "node:path";
import {
	allow,
	type Caller,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	epochNow,
	forbidden,
	invalid,
	isChordError,
	NO_TIME,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	givesTo,
	makeWorkspace,
	OneThing,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type MainModel, MainModels, ultimateAt, ultimateIn } from "../agent/contract.server.ts";
import type { Memory, MemoryLine } from "../agent/contract.ts";
import { OpenSessions, OwnCommits } from "../branches/contract.server.ts";
import { send } from "../shared/deliver.ts";
import { type ChatsOf, SpecialistChats } from "./contract.chats.ts";
import { type Mine, type Specialist, type SpecialistId, SpecialistsKind, Wish, type WishData } from "./contract.ts";
import { serveFollowing } from "./follow.ts";
import { messages } from "./messages.ts";
import { SubjectOf } from "./own.ts";
import { wishText } from "./prompt.ts";
import { ALL, type Chat, type Known, SpecialistsStore, serveStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];
type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;

const refused = (why: string) => forbidden(`specialists: ${why}`);
const notHere = () =>
	forbidden("specialists: this is for people of the project, at the project", {
		message: messages.message("notHere"),
	});

export default defineFacet((host, self) => {
	serveStore(host);
	serveFollowing(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(SpecialistsStore, {})).forget({ workspace: session }, ctx);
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
	host.serve(
		SubjectOf,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(SpecialistsStore, {});
			const chats = self.liveQuery(store.chats.all, {}, { first: ALL });
			const runtime = self.registry(ServerRuntime);
			return {
				subject: self.derive(
					[chats],
					([{ rows }]) => rows.find((each) => each.session === session)?.subject || null,
				),
				set: ({ subject }, ctx) =>
					runtime.value.host.root((root) => store.about({ session, subject: subjectOf(subject) }, root), ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("specialists: only a chat's own agents say what it is about"),
				),
		},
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
				wish: ({ text, call }, ctx) =>
					byChat(ctx, async (chat, root) => {
						const { session, project, id } = chat;
						const ultimate = await ultimateAt(session, runtime.value, root);
						if (ultimate === undefined || !(await isLive(ultimate, root)))
							throw refused("this project's @ultimate isn't there now. Tell the people here what is missing");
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
	});
});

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
	const { items } = await (await root.get(SpecialistsStore, {})).chats.all.page({}, ALL, root);
	return items.find((each) => each.session === caller.session && each.project === project);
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

type Asked = Pick<Chat, "id" | "called" | "person" | "project" | "subject">;

/**
 * `person`'s chat with a specialist about `subject` (empty: nothing yet): a new one in the project's folder, or their last one while
 * nobody wrote in it.
 */
function chatWith(asked: Asked, modelSet: MainModel, host: Host, root: Root): Promise<SessionId> {
	const { project, id, person, subject } = asked;
	const key = JSON.stringify([project, id, person, subject]);
	const now = making.get(key) ?? madeChat(asked, modelSet, host, root).finally(() => making.delete(key));
	making.set(key, now);
	return now;
}
/** The chats being made: two presses at once get the same one. */
const making = new Map<string, Promise<SessionId>>();

async function madeChat(
	{ id, called, person, project, subject }: Asked,
	modelSet: MainModel,
	host: Host,
	root: Root,
): Promise<SessionId> {
	const { is, gone } = await knownAt(project, id, root);
	if (is === null || gone === 1)
		throw invalid("args", `specialists: ${id} is not in the repository now`, {
			message: messages.message("noChats"),
		});
	const store = await root.get(SpecialistsStore, {});
	const last = (await store.chats.all.page({}, ALL, root)).items.find(
		(each) => each.project === project && each.id === id && each.person === person && each.subject === subject,
	);
	if (last !== undefined && (await isUnused(last, host, root))) return last.session;
	const folder = await (await root.get(OwnCommits, { workspace: project })).folder({}, root);
	if (folder === null) throw refused("this project has no repository now");
	const model = is.family === null ? null : await modelSet(is.family, project, root);
	const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
	const input = {
		location: { kind: "folder" as const, location: { machine, folder } },
		nameFromFirstMessage: true,
		...(model && { model }),
	};
	const args = { workspace: project, name: called, input, by: { kind: "person" as const, person } };
	const session = sessionOf((await makeWorkspace(await root.get(Things, {}), SessionWorkspace, args, root)).workspace);
	await store.add({ session, project, id, person, called, subject, at: epochNow() }, root);
	return session;
}
