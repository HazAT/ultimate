// The plugin's tables: each @ultimate's standing session (with the intent of one being made) and its memories, keyed
// by the thing. It checks no caller.

import {
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
	union,
	unknown,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { GlobalUltimate } from "./contract.server.ts";
import { GlobalMemory, Memory, type MemoryKind, MemoryLine, MemorySource, StandingId } from "./contract.ts";
import { applied } from "./memory.ts";
import { agentPlugin } from "./plugin.ts";

/** No session yet, in a column. */
const NONE = "" as SessionId;

/**
 * An @ultimate: its project, its standing session (`""`: none) and, while one is being made or named, the one-time
 * name it is made with (`making`, `""`: nothing under way), by which a make cut off by a crash is found again.
 */
const Row = { standing: StandingId, project: WorkspaceId, session: SessionId, making: str() };
export const Standings = agentPlugin.table("standings", {
	version: 1,
	columns: Row,
	key: ["standing"],
	indexes: { by_session: ["session"] },
});
export const StandingRow = obj(Row);
export type StandingRow = Static<typeof StandingRow>;

export const Memories = agentPlugin.table("memories", {
	version: 1,
	columns: {
		standing: StandingId,
		slug: str(),
		kind: str<MemoryKind>(),
		line: str(),
		body: str(),
		source: json(union([MemorySource, nul()]), { version: 1 }),
		updated: EpochMs,
	},
	key: ["standing", "slug"],
});

/** Which @ultimate is the global one, and the owner who made it. */
export const Globals = agentPlugin.table("globals", {
	version: 1,
	columns: { standing: StandingId, maker: PersonId },
	key: ["standing"],
});

/** The global ones that were taken off this Pi: none gets a session, and so no power, until it is set up again. */
export const Retired = agentPlugin.table("retired", {
	version: 1,
	columns: { standing: StandingId },
	key: ["standing"],
});

const One = obj({ standing: StandingId });

export const AgentStore = agentPlugin.local("store", {
	version: 2, // taste
	params: {},
	members: {
		standings: queries(StandingRow, { one: One, all: obj({}) }),
		index: queries(MemoryLine, { of: One }),
		/** A new @ultimate of `project`, before its make's commit; the global one with the owner who makes it. */
		start: method(obj({ standing: StandingId, project: WorkspaceId, maker: opt(PersonId) })),
		/** Who made the global @ultimate `standing`; `null`: it is a project's. */
		maker: method(One, union([PersonId, nul()])),
		/** The global @ultimate; `null`: there is none, or it has no session. */
		global: method(obj({}), union([GlobalUltimate, nul()])),
		/** Every global @ultimate, with a session or not. */
		globals: method(obj({}), arr(StandingId)),
		/** Whether `standing` is retired, and to say that it is or not. */
		isRetired: method(One, bool()),
		retire: method(obj({ standing: StandingId, retired: bool() })),
		/** The row, with the intent to make a session written down when it has none and none is under way. */
		intend: method(One, StandingRow),
		/** `session` is the standing session (its name still the one-time one). */
		made: method(obj({ standing: StandingId, session: SessionId })),
		/** The standing session has its own name: nothing is under way any more. */
		named: method(One),
		/** Session `session` was removed: whichever @ultimate had it has none now; the memory stays. */
		gone: method(obj({ session: SessionId })),
		/** Applies a memory batch, whole or not at all. */
		remember: method(obj({ standing: StandingId, ops: arr(unknown()) }), obj({ done: str() })),
		read: method(obj({ standing: StandingId, slugs: arr(str()) }), arr(Memory)),
		/**
		 * The global @ultimate's memories of kind `taste`, without their source, which every project's @ultimate reads;
		 * none while it has no session.
		 */
		taste: method(obj({}), arr(GlobalMemory)),
		clear: method(One),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AgentStore, (_params, self) => {
		const standings = self.table(Standings);
		const memories = self.table(Memories);
		const globals = self.table(Globals);
		const retired = self.table(Retired);
		const memoriesOf = async (tx: Tx, standing: StandingId): Promise<Map<string, Memory>> => {
			const found = new Map<string, Memory>();
			for await (const { standing: _, source, ...memory } of tx.rows(memories, bySlug(standing)))
				found.set(memory.slug, source === null ? memory : { ...memory, source });
			return found;
		};
		/** The global @ultimate that has a session. */
		const globalIn = async (tx: Tx) => {
			for await (const { standing, maker } of tx.rows(globals, query(Globals))) {
				const session = (await tx.get(standings, { standing }))?.session ?? NONE;
				if (session !== NONE) return { standing, session, maker };
			}
			return null;
		};
		return {
			standings: self.queries(
				standings,
				{ map: (row) => row, reads: ["standing", "project", "session", "making"] },
				{
					// The key.
					one: ({ standing }: Static<typeof One>) => query(Standings).where((row) => eq(row.standing, standing)),
					all: (_args: Record<never, never>) => query(Standings),
				},
			),
			index: self.queries(
				memories,
				{
					map: ({ slug, kind, line, updated }) => ({ slug, kind, line, updated }),
					reads: ["slug", "kind", "line", "updated"],
				},
				// The key: the thing fixed, by slug.
				{ of: ({ standing }) => bySlug(standing) },
			),
			maker: ({ standing }, ctx) => self.tx(async (tx) => (await tx.get(globals, { standing }))?.maker ?? null, ctx),
			global: (_args, ctx) =>
				self.tx(async (tx) => {
					const found = await globalIn(tx);
					return found === null ? null : { session: found.session, maker: found.maker };
				}, ctx),
			taste: (_args, ctx) =>
				self.tx(async (tx) => {
					const found = await globalIn(tx);
					if (found === null) return [];
					const all = [...(await memoriesOf(tx, found.standing)).values()];
					// Without the session it was learned in, which only owners may open.
					return all.filter(({ kind }) => (kind as string) === "taste").map(({ source: _, ...each }) => each);
				}, ctx),
			globals: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: StandingId[] = [];
					for await (const { standing } of tx.rows(globals, query(Globals))) found.push(standing);
					return found;
				}, ctx),
			isRetired: ({ standing }, ctx) =>
				self.tx(async (tx) => (await tx.get(retired, { standing })) !== undefined, ctx),
			retire: ({ standing, retired: isRetired }, ctx) =>
				self.tx(async (tx) => {
					if (isRetired) tx.put(retired, { standing });
					else tx.delete(retired, { standing });
					return null;
				}, ctx),
			start: ({ standing, project, maker }, ctx) =>
				self.tx(async (tx) => {
					if (maker !== undefined) tx.put(globals, { standing, maker });
					tx.put(standings, { standing, project, session: NONE, making: "" });
					return null;
				}, ctx),
			intend: ({ standing }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(standings, { standing });
					if (row === undefined) throw new Error(`agent: ${standing} is gone`);
					if (row.session !== NONE || row.making !== "") return row;
					const making = `@ultimate ${uuidv7()}`;
					tx.update(standings, { standing }, { making });
					return { ...row, making };
				}, ctx),
			made: ({ standing, session }, ctx) =>
				self.tx(async (tx) => {
					tx.update(standings, { standing }, { session });
					return null;
				}, ctx),
			named: ({ standing }, ctx) =>
				self.tx(async (tx) => {
					tx.update(standings, { standing }, { making: "" });
					return null;
				}, ctx),
			gone: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.updateWhere(standings, (row) => eq(row.session, session), { session: NONE, making: "" });
					return null;
				}, ctx),
			remember: ({ standing, ops }, ctx) =>
				self.tx(async (tx) => {
					const before = await memoriesOf(tx, standing);
					const taste = (await tx.get(globals, { standing })) !== undefined;
					const { memories: after, done } = applied(before, ops, epochNow(), { taste });
					for (const slug of before.keys()) if (!after.has(slug)) tx.delete(memories, { standing, slug });
					for (const [slug, { source = null, ...memory }] of after)
						if (before.get(slug) !== after.get(slug)) tx.put(memories, { standing, ...memory, source });
					return { done };
				}, ctx),
			read: ({ standing, slugs }, ctx) =>
				self.tx(async (tx) => {
					const all = [...(await memoriesOf(tx, standing)).values()];
					return all.filter(({ slug }) => slugs.includes(slug));
				}, ctx),
			clear: ({ standing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(standings, { standing });
					tx.delete(globals, { standing });
					tx.delete(retired, { standing });
					tx.deleteWhere(memories, (row) => eq(row.standing, standing));
					return null;
				}, ctx),
		};
	});
}

/** An @ultimate's memories by slug (the key's prefix). */
function bySlug(standing: StandingId) {
	return query(Memories)
		.where((row) => eq(row.standing, standing))
		.orderBy((row) => row.slug);
}
