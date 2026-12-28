// Tables of earlier versions, opened by the code now: every automation is as it was, none became a bar, and nobody knows
// when a context was asked for that was measured before. One that looks with a script still wakes its agent, and still
// looks with its script.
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
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	query,
	Server,
	sqliteBackend,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type AutomationId, ScheduleKind } from "../contract.ts";
import { automationsPlugin } from "../plugin.ts";
import { Rows, RowsV1, RowsV2, RowsV3, RowsV4, RowsV5, RowsV6 } from "../store.ts";

/** The store's name, whose table it is. */
const Store = automationsPlugin.local("store", {
	version: 1,
	params: {},
	members: { run: method(obj({}), unknown()) },
});

const by = { kind: "plugin", name: "Goals", for: null } as const;

const kept = {
	automation: "a" as AutomationId,
	list: ids.thing("l", ScheduleKind),
	key: "k",
	session: ids.session("s"),
	sessionName: "Errands",
	name: "Check",
	text: "Look again.",
	schedule: { kind: "every", ms: 60_000 } as const,
	state: "on" as const,
	problem: "none" as const,
	nextAt: 9 as EpochMs,
	watched: ids.session(""),
	waiting: 0,
	seen: 0 as EpochMs,
	fires: 3,
	calledOff: 1,
	sentAt: 5 as EpochMs,
	madeBy: by,
	setBy: by,
	madeAt: 1 as EpochMs,
};
const measured = { tokens: 41, window: 100, compactsAt: 80 };
/** What versions 4 and 5 add to each. */
const LOOKS = { told: 0, known: "", newsOff: 0, changes: 0, failures: 0, quietSince: 0, neededAskedAt: 0 };
const bar = { ...kept, bar: 1, shown: 1, armed: 0, fullness: measured };

/** What `Rows` reads after `write` ran on an empty database. */
async function opened(write: Facet<PiRoamPrincipal>): Promise<unknown> {
	const folder = mkdtempSync(join(tmpdir(), "ultimate-automations-"));
	const path = join(folder, "store.db");
	try {
		const read = defineFacet((host) => {
			host.serve(Store, (_params, self) => {
				const rows = self.table(Rows);
				return { run: (_args, ctx) => self.tx(async (tx) => (await tx.page(rows, query(Rows), 10)).items, ctx) };
			});
		});
		await on(path, write);
		return await on(path, read);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

it("opens what version 1 stored", async () => {
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV1);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, kept) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [{ ...kept, bar: 0, shown: 0, armed: 1, ...LOOKS }]);
});

it("opens what version 2 stored", async () => {
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV2);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, bar) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [{ ...bar, fullness: { ...measured, askedAt: null }, ...LOOKS }]);
});

it("opens what version 3 stored", async () => {
	const row = { ...bar, fullness: { ...measured, askedAt: 7 as EpochMs } };
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV3);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, row) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [{ ...row, ...LOOKS }]);
});

it("opens what version 4 stored: its news still goes to its agent", async () => {
	const look = { script: "1", rule: "it grows", question: null };
	const { told: _, ...looks } = LOOKS;
	const row = { ...kept, bar: 0, shown: 0, armed: 1, ...looks, look, quietSince: 7 };
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV4);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, row) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [
		{ ...row, told: 0, look: { ...look, to: "agent", signIn: null, plugin: null } },
	]);
});

it("opens what version 5 stored: whoever it runs for stays", async () => {
	const ed = { person: ids.person("ed"), name: "Ed" };
	const agent = { kind: "agent", session: ids.session("s"), name: "Errands", asker: ed } as const;
	const setBy = { kind: "plugin", name: "Goals", for: agent } as const;
	const row = { ...kept, bar: 0, shown: 0, armed: 1, ...LOOKS, madeBy: agent, setBy };
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV5);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, row) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [row]);
});

it("opens what version 6 stored: its script still looks", async () => {
	const look = { script: "1", rule: "it grows", question: "Does it?", to: "inbox", signIn: null } as const;
	const row = { ...kept, bar: 0, shown: 0, armed: 1, ...LOOKS, look };
	const write = defineFacet((host) => {
		host.serve(Store, (_params, self) => {
			const rows = self.table(RowsV6);
			return { run: (_args, ctx) => self.tx(async (tx) => tx.put(rows, row) ?? null, ctx) };
		});
	});
	assert.deepEqual(await opened(write), [{ ...row, look: { ...look, plugin: null } }]);
});

/** What the store of `facet` answers over the database at `path`. */
async function on(path: string, facet: Facet<PiRoamPrincipal>): Promise<unknown> {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: automationsPlugin.name, facet }], context);
		return await (await host.get(Store, {}, context)).run({}, context);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
