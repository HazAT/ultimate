// The plugin's tables: what each project's files said last, the chats made from them and what each specialist remembers, all by
// the project and the file's name, so that a file that comes back finds them. Server code of this plugin only: it checks no caller.
import {
	and,
	arr,
	bool,
	type ColumnsOf,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type RowOf,
	SessionId,
	type Static,
	str,
	type Tx,
	union,
	unknown,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { applied } from "../agent/contract.memory.ts";
import { Memory, type MemoryKind, MemoryLine, MemorySource } from "../agent/contract.ts";
import { Definition, SpecialistId, SpecialistsId } from "./contract.ts";
import type { Said } from "./definition.ts";
import { specialistsPlugin } from "./plugin.ts";

const Fault = union([obj({ en: str(), de: str() }), nul()]);
const ID = { project: WorkspaceId, id: SpecialistId };
const One = obj(ID);

export const SpecialistsV1 = specialistsPlugin.table("specialists", {
	version: 1,
	columns: {
		...ID,
		/** The last good version; `null`: none yet. */
		is: json(union([Definition, nul()]), { version: 1 }),
		fault: json(Fault, { version: 1 }),
		/** 1 once the file is gone. */
		gone: int(),
	},
	key: ["project", "id"],
});
/** Version 2: `by`, the plugin that supplies it; empty: a landed file. */
export const Specialists = evolveTable(SpecialistsV1, (t) => t.add("by", str({ default: "" })));
const Known = obj({ ...ID, is: union([Definition, nul()]), fault: Fault, gone: int(), by: str() });
export type Known = Static<typeof Known>;

const CHAT = {
	session: SessionId,
	...ID,
	/** Who made it, and what it was called until somebody wrote in it. */
	person: PersonId,
	called: str(),
	at: EpochMs,
};
export const ChatsV1 = specialistsPlugin.table("chats", {
	version: 1,
	columns: CHAT,
	key: ["session"],
	indexes: { by_time: ["at"] },
});
/** Version 2: `subject`, what a chat is about; empty: nobody said yet. */
export const Chats = evolveTable(ChatsV1, (t) => t.add("subject", str({ default: "" })));
export const Chat = obj({ ...CHAT, subject: str() });
export type Chat = Static<typeof Chat>;

export const Memories = specialistsPlugin.table("memories", {
	version: 1,
	columns: {
		...ID,
		slug: str(),
		kind: str<MemoryKind>(),
		line: str(),
		body: str(),
		source: json(union([MemorySource, nul()]), { version: 1 }),
		updated: EpochMs,
	},
	key: ["project", "id", "slug"],
});
type MemoryRow = RowOf<ColumnsOf<typeof Memories>>;

/** The model a specialist's new chats start on, set on the Agents page: before what its file's family says. */
export const Models = specialistsPlugin.table("models", {
	version: 1,
	columns: { ...ID, model: json(ModelChoice, { version: 1 }) },
	key: ["project", "id"],
});
const Model = obj({ ...ID, model: ModelChoice });

const HOME = { thing: SpecialistsId, project: WorkspaceId, folder: str() };
const Line = obj({ ...ID, line: MemoryLine });

/** The project each thing is for, and the folder of its repository. */
export const Homes = specialistsPlugin.table("homes", { version: 1, columns: HOME, key: ["thing"] });
const Home = obj(HOME);

/** Whose an uncommitted file in a specialist's folders is: the chat whose tool changed it last, and how it was then. */
export const Claims = specialistsPlugin.table("claims", {
	version: 1,
	columns: {
		project: WorkspaceId,
		path: str(),
		/** Empty: two chats' tools ran while it changed, so nobody's. */
		session: SessionId,
		changed: int(),
		/** 1: the tool named this very file. */
		exact: int(),
	},
	key: ["project", "path"],
	indexes: { by_session: ["session"] },
});
const NOBODY = "" as SessionId;
const Claim = obj({ path: str(), session: SessionId, changed: int() });

export const SpecialistsStore = specialistsPlugin.local("store", {
	version: 4, // the plugin that supplies one
	params: {},
	members: {
		// All projects' together: whoever holds a thing finds out only here which project it is of.
		homes: queries(Home, { all: obj({}) }),
		known: queries(Known, { all: obj({}) }),
		/** Newest first. */
		chats: queries(Chat, { all: obj({}), one: obj({ session: SessionId }) }),
		lines: queries(Line, { all: obj({}) }),
		models: queries(Model, { all: obj({}) }),
		/** `null`: its file's family again. */
		setModel: method(obj({ ...ID, model: union([ModelChoice, nul()]) })),
		/**
		 * Keeps what the files of `project` and the plugins that supply its specialists say now: each one's last good version
		 * stays while a newer one has a fault.
		 */
		landed: method(obj({ project: WorkspaceId, read: arr(unknown()) })),
		add: method(Chat),
		/** Says what a chat is about; of one that isn't there nothing. */
		about: method(obj({ session: SessionId, subject: str() })),
		remember: method(obj({ ...ID, ops: arr(unknown()) }), obj({ done: str() })),
		memories: method(obj({ ...ID, slugs: arr(str()) }), arr(Memory)),
		/** Whose the uncommitted files of `project` are. */
		claims: method(obj({ project: WorkspaceId }), arr(Claim)),
		/** Says that a tool of `session` made `files` what they are; `exact`: it named that one file. */
		claim: method(
			obj({
				project: WorkspaceId,
				session: SessionId,
				exact: bool(),
				files: arr(obj({ path: str(), changed: int() })),
			}),
		),
		/** They are committed. */
		settle: method(obj({ project: WorkspaceId, paths: arr(str()) })),
		home: method(Home),
		/** The thing was deleted: what they remember goes with it. Chats keep what they are. */
		empty: method(obj({ thing: SpecialistsId })),
		/** A session or a project was deleted. */
		forget: method(obj({ workspace: WorkspaceId })),
	},
});

/** All rows: a query wants a number. */
export const ALL = 1_000_000;

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SpecialistsStore, (_params, self) => {
		const specialists = self.table(Specialists);
		const chats = self.table(Chats);
		const memories = self.table(Memories);
		const homes = self.table(Homes);
		const claims = self.table(Claims);
		const models = self.table(Models);
		const memoriesOf = async (tx: Tx, one: Static<typeof One>): Promise<Map<string, Memory>> => {
			const found = new Map<string, Memory>();
			for await (const row of tx.rows(memories, bySlug(one))) found.set(row.slug, memoryOf(row));
			return found;
		};
		return {
			homes: self.queries(homes, { map: (row) => row }, { all: (_args: Record<never, never>) => query(Homes) }),
			known: self.queries(
				specialists,
				{ map: (row) => row },
				{ all: (_args: Record<never, never>) => query(Specialists) },
			),
			chats: self.queries(
				chats,
				{ map: (row) => row },
				{
					all: (_args: Record<never, never>) => query(Chats).orderBy((row) => row.at, "desc"),
					one: ({ session }: { session: SessionId }) => query(Chats).where((row) => eq(row.session, session)),
				},
			),
			lines: self.queries(
				memories,
				{
					map: ({ project, id, slug, kind, line, updated }) => ({
						project,
						id,
						line: { slug, kind, line, updated },
					}),
					reads: ["project", "id", "slug", "kind", "line", "updated"],
				},
				{ all: (_args: Record<never, never>) => query(Memories) },
			),
			models: self.queries(models, { map: (row) => row }, { all: (_args: Record<never, never>) => query(Models) }),
			setModel: ({ model, ...one }, ctx) =>
				self.tx(async (tx) => {
					if (model === null) tx.delete(models, one);
					else tx.put(models, { ...one, model });
					return null;
				}, ctx),
			landed: ({ project, read }, ctx) =>
				self.tx(async (tx) => {
					const before = new Map<SpecialistId, RowOf<ColumnsOf<typeof Specialists>>>();
					for await (const row of tx.rows(
						specialists,
						query(Specialists).where((row) => eq(row.project, project)),
					))
						before.set(row.id, row);
					// What `definition.ts` made of them.
					const files = read as Said[];
					for (const { id, is, fault, by } of files)
						tx.put(specialists, { project, id, is: is ?? before.get(id)?.is ?? null, fault, gone: 0, by });
					for (const [id, row] of before)
						if (!files.some((file) => file.id === id) && row.gone === 0)
							if (row.is === null)
								// One that never was good has no chat and nothing to remember.
								tx.delete(specialists, { project, id });
							else tx.put(specialists, { ...row, fault: null, gone: 1 });
					return null;
				}, ctx),
			add: (chat, ctx) =>
				self.tx(async (tx) => {
					tx.put(chats, chat);
					return null;
				}, ctx),
			about: ({ session, subject }, ctx) =>
				self.tx(async (tx) => {
					const chat = await tx.get(chats, { session });
					if (chat !== undefined) tx.put(chats, { ...chat, subject });
					return null;
				}, ctx),
			remember: ({ ops, ...one }, ctx) =>
				self.tx(async (tx) => {
					const before = await memoriesOf(tx, one);
					const { memories: after, done } = applied(before, ops, epochNow());
					for (const slug of before.keys()) if (!after.has(slug)) tx.delete(memories, { ...one, slug });
					for (const [slug, { source = null, ...memory }] of after)
						if (before.get(slug) !== after.get(slug)) tx.put(memories, { ...one, ...memory, source });
					return { done };
				}, ctx),
			memories: ({ slugs, ...one }, ctx) =>
				self.tx(
					async (tx) => [...(await memoriesOf(tx, one)).values()].filter(({ slug }) => slugs.includes(slug)),
					ctx,
				),
			claims: ({ project }, ctx) =>
				self.tx(async (tx) => {
					const found: Static<typeof Claim>[] = [];
					for await (const { path, session, changed } of tx.rows(
						claims,
						query(Claims).where((row) => eq(row.project, project)),
					))
						found.push({ path, session, changed });
					return found;
				}, ctx),
			claim: ({ project, session, exact, files }, ctx) =>
				self.tx(async (tx) => {
					const before = await Promise.all(files.map(({ path }) => tx.get(claims, { project, path })));
					for (const [at, { path, changed }] of files.entries()) {
						const now = before[at];
						const isSame = now !== undefined && now.changed === changed;
						if (isSame && !exact && now.exact === 1) continue;
						const whose = isSame && !exact && now.session !== session ? NOBODY : session;
						tx.put(claims, { project, path, changed, session: whose, exact: exact ? 1 : 0 });
					}
					return null;
				}, ctx),
			settle: ({ project, paths }, ctx) =>
				self.tx(async (tx) => {
					for (const path of paths) tx.delete(claims, { project, path });
					return null;
				}, ctx),
			home: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(homes, row);
					return null;
				}, ctx),
			empty: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					const home = await tx.get(homes, { thing });
					if (home === undefined) return null;
					tx.delete(homes, { thing });
					tx.deleteWhere(memories, (row) => eq(row.project, home.project));
					return null;
				}, ctx),
			forget: ({ workspace }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(chats, { session: workspace as string as SessionId });
					tx.deleteWhere(claims, (row) => eq(row.session, workspace as string as SessionId));
					tx.deleteWhere(claims, (row) => eq(row.project, workspace));
					tx.deleteWhere(chats, (row) => eq(row.project, workspace));
					tx.deleteWhere(memories, (row) => eq(row.project, workspace));
					tx.deleteWhere(specialists, (row) => eq(row.project, workspace));
					tx.deleteWhere(models, (row) => eq(row.project, workspace));
					return null;
				}, ctx),
		};
	});
}

const memoryOf = ({ project: _, id: _id, source, ...memory }: MemoryRow): Memory =>
	source === null ? memory : { ...memory, source };

const bySlug = ({ project, id }: Static<typeof One>) =>
	query(Memories)
		.where((row) => and(eq(row.project, project), eq(row.id, id)))
		.orderBy((row) => row.slug);
