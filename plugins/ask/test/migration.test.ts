// A draft that version 1 of the table stored, opened by the code now; and of two devices' drafts, the later one stays.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type Facet,
	type Host,
	method,
	NO_TIME,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { openNodeSqliteDatabase, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { AskId, Draft } from "../contract.ts";
import { askPlugin } from "../plugin.ts";
import { AskStore, DraftsV1, serveStore } from "../store.ts";

/** Version 1's store, under its name, so that its tables are the same. */
const OldStore = askPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });

const ask = "question" as AskId;
const person = ids.person("ann");
const OLD = { picks: [{ chosen: [], text: "Typed before", other: true }], note: "A note", current: 0 };

it("keeps a draft of version 1, and the later one of two", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	try {
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const drafts = self.table(DraftsV1);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(drafts, { ask, person, draft: OLD, reply: null, sendsAt: NO_TIME });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(AskStore, {}, context);
				const draft = async () => (await store.drafts.one.page({ ask, person }, 1, context)).items[0]?.draft;
				assert.deepEqual(await draft(), OLD);
				const typed = (note: string, at: number): Draft => ({ ...OLD, note, at });
				await store.keep({ ask, person, draft: typed("newer", 20) }, context);
				await store.keep({ ask, person, draft: typed("older, arriving late", 10) }, context);
				assert.equal((await draft())?.note, "newer");
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	// The store waits for the runtime; nothing this test does reads it.
	const base = defineFacet((host) => host.serve(ServerRuntime, { compose: () => ({}) as ServerRuntime }));
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load(
			[
				{ name: "pi.testing", facet: base },
				{ name: askPlugin.name, facet },
			],
			context,
		);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
