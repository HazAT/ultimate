// What versions 1 and 2 stored of the models people set, before Ultimate and the coordinators had one and before the
// coordinators' fallback: it stays, and the new rows are empty, so that loading this version moves no session to another model.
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
	nul,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
	union,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { Families, FamiliesKind, NO_FAMILIES } from "../families.ts";
import { Models } from "../families-server.ts";
import { crewPlugin } from "../plugin.ts";

const { name, Values } = Models["~owner"];
const thing = ids.thing("families", FamiliesKind);
const Model = union([ModelChoice, nul()]);
const review = { provider: ids.thing("p", FamiliesKind) as never, model: ids.model("m"), thinking: "high" } as const;

/** The document as version `version` stored it, with `fields`. */
const oldValues = (version: number, fields: readonly string[]) =>
	crewPlugin.document("family-models", {
		schema: obj({ value: obj(Object.fromEntries(fields.map((field) => [field, Model]))) }),
		version,
		keyed: true,
		persist: true,
		initial: () => ({ value: Object.fromEntries(fields.map((field) => [field, null])) }),
		checkpointWhen: () => true,
	});
const HELPERS = ["review", "fast", "tiny", "design"];
/** The value's owner, under its name, so that the document is the same. */
const Store = crewPlugin.local("family-models", {
	version: 1,
	params: {},
	members: { fill: method(obj({})), read: method(obj({}), Families) },
});

it("keeps the helpers' models that version 1 stored, and has none for Ultimate and the coordinators", async () => {
	assert.deepEqual(await stored(oldValues(1, HELPERS)), { ...NO_FAMILIES, review });
});

it("keeps the models that version 2 stored, and has no fallback for the coordinators", async () => {
	assert.deepEqual(await stored(oldValues(2, ["ultimate", "coordinator", ...HELPERS])), { ...NO_FAMILIES, review });
});

/** What this version reads of a store where `old` had the reviewers' model set. */
async function stored(old: ReturnType<typeof oldValues>): Promise<Families> {
	assert.equal(name, Store.name);
	const folder = mkdtempSync(join(tmpdir(), "ultimate-crew-migration-"));
	const path = join(folder, "store.db");
	const before = defineFacet((host) =>
		host.serve(Store, (_params, self) => {
			const values = self.document(old);
			return {
				fill: (_args, ctx) =>
					self.tx(async (tx) => {
						(await tx.draft(values, thing)).value.review = review;
						return null;
					}, ctx),
				read: () => Promise.reject(new Error("not in that version")),
			};
		}),
	);
	const now = defineFacet((host) =>
		host.serve(Store, (_params, self) => {
			const values = self.document(Values);
			return {
				fill: () => Promise.reject(new Error("not in this version")),
				read: (_args, ctx) =>
					self.tx(
						async (tx) => JSON.parse(JSON.stringify((await tx.draft(values, thing)).value)) as Families,
						ctx,
					),
			};
		}),
	);
	try {
		await on(path, before, async (host) => void (await (await host.get(Store, {}, context)).fill({}, context)));
		let read: Families | undefined;
		await on(path, now, async (host) => {
			read = await (await host.get(Store, {}, context)).read({}, context);
		});
		return read!;
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

/** Runs `work` on a host with `facet` over the store file at `path`. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: crewPlugin.name, facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
