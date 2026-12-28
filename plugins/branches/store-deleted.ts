// The store's sweeps at start for sessions deleted while nobody told it: what it keeps of them is marked or dropped.
import { query, type SessionId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { cleaning } from "./rows.ts";
import type { Cleanup } from "./store-cleanup.ts";
import type { Store } from "./store-context.ts";
import { type BranchRow, Chats, NO_SESSION, Notes } from "./tables.ts";

export function sweepDeleted({ self, branches, chats, notes }: Store, { dropWords }: Pick<Cleanup, "dropWords">): void {
	// A session deleted before version 3 recorded that: without it nobody would see what is kept of the branch.
	self.onLive(async (ctx) => {
		const kept = await self.tx(async (tx) => {
			const found: BranchRow[] = [];
			// The sweep of the cleanup may have taken it up already.
			for (const state of ["waiting", "removing", "kept"] as const)
				for await (const row of tx.rows(branches, cleaning(state)))
					if (row.gone === 0 && row.session !== NO_SESSION) found.push(row);
			return found;
		}, ctx);
		if (kept.length === 0) return;
		const things = await ctx.get(Things, {});
		const there = await things.archivedOf({ workspaces: kept.map(({ session }) => session) }, ctx);
		const known = new Set(there.map(({ workspace }) => workspace));
		const gone = kept.filter(({ session }) => !known.has(session));
		await self.tx(async (tx) => {
			for (const { branch } of gone) tx.update(branches, { branch }, { gone: 1 });
		}, ctx);
	});

	// A session deleted while this plugin was off: nobody told it to drop what it kept of the chat.
	self.onLive(async (ctx) => {
		const kept = await self.tx(async (tx) => {
			const found = new Set<SessionId>();
			for await (const { session } of tx.rows(chats, query(Chats))) found.add(session);
			for await (const { session } of tx.rows(notes, query(Notes))) found.add(session);
			return [...found];
		}, ctx);
		if (kept.length === 0) return;
		const there = await (await ctx.get(Things, {})).archivedOf({ workspaces: kept }, ctx);
		const known = new Set(there.map(({ workspace }) => workspace));
		const gone = kept.filter((session) => !known.has(session));
		await self.tx(async (tx) => {
			for (const session of gone) dropWords(tx, session);
		}, ctx);
	});
}
