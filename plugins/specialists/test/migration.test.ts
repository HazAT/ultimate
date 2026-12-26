// Chats that version 1 of their table stored, opened by the code now.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type EpochMs,
	type Facet,
	type Host,
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { SpecialistId } from "../contract.ts";
import { specialistsPlugin } from "../plugin.ts";
import { ChatsV1, SpecialistsStore, serveStore } from "../store.ts";

const CHAT = {
	session: ids.session("one"),
	project: ids.workspace("project"),
	id: "designer" as SpecialistId,
	person: ids.person("ann"),
	called: "New chat",
	at: 5 as EpochMs,
};

it("keeps a chat of version 1, which is about nothing yet", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-specialists-"));
	const path = join(base, "store.db");
	const OldStore = specialistsPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });
	const old = defineFacet((host) => {
		host.serve(OldStore, (_params, self) => {
			const chats = self.table(ChatsV1);
			return {
				fill: (_args, ctx) =>
					self.tx(async (tx) => {
						tx.put(chats, CHAT);
						return null;
					}, ctx),
			};
		});
	});
	try {
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(SpecialistsStore, {}, context);
				const all = async () => (await store.chats.all.page({}, 10, context)).items;
				assert.deepEqual(await all(), [{ ...CHAT, subject: "" }]);
				await store.about({ session: CHAT.session, subject: "stand" }, context);
				assert.deepEqual(await all(), [{ ...CHAT, subject: "stand" }]);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: "specialists", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
