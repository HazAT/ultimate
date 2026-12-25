// Who may set the models helpers start on: Editors of the whole Pi for all of it, Editors of a project for that one, and
// no agent by itself. What an owner tells one to set: `asked.test.ts`.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type IdOf,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { FamiliesKind, NO_FAMILIES } from "../families.ts";
import { ModelOf } from "../own.ts";
import { World } from "./world.ts";

type Held = Reference<typeof FamiliesKind.contract>;

const w = new World();
before(() => w.open());
after(() => w.close());

it("lets Editors of the whole Pi set a model, and everybody else read it", async () => {
	const pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const row = await w.asServer(async (ctx) => (await ctx.get(OneThing, { kind: FamiliesKind.name })).thing.value);
	const thing = idOf(FamiliesKind, { thing: row as never, kind: FamiliesKind.name })!;
	const model = await w.model(["Hi."], pi);
	const session = await w.session();
	/** The setting over a link, as a page holds it. */
	const as = async <T>(who: PagePerson, at: WorkspaceId, use: (held: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		(await w.server.client(who, context)).root(
			async (ctx) => use(await ctx.get(FamiliesKind.contract, { workspace: at, thing }), ctx),
			context,
		);
	const starts = (role: string) =>
		w.server.host.root(async (ctx) => (await ctx.get(ModelOf, { session })).model({ role }, ctx), context, {
			principal: { kind: "worker", session },
		});

	const member = (name: string, role: "viewer" | "editor", at: WorkspaceId) =>
		person(w.server, { name, in: [at], role }, context);
	const editor = await member("Ed", "editor", pi);
	await as(editor, pi, async (held, ctx) => held.setFamily!({ family: "tiny", model }, ctx));
	assert.deepEqual(await starts("scout"), model);
	assert.equal(await starts("reviewer"), null);

	for (const who of [await member("Vic", "viewer", pi), await member("Pat", "editor", w.project)])
		await as(who, w.project, async (held) => {
			assert.deepEqual(held.families!.value, { ...NO_FAMILIES, tiny: model });
			assert.equal(held.setFamily, undefined);
		});
	await w.server.host.root(
		async (ctx) => {
			const held = await ctx.get(FamiliesKind.contract, { workspace: session, thing });
			assert.equal(held.setFamily, undefined);
		},
		context,
		{ principal: { kind: "worker", session } },
	);
});

it("lets Editors of a project override it there and take that back, and no agent or anybody below them", async () => {
	const session = await w.session();
	const model = await w.model(["Hi."], w.project);
	const args = { kind: FamiliesKind.name, name: "Ours", input: { families: { ...NO_FAMILIES, review: model } } };
	/** What a caller may make or remove at `at`; each `undefined` where the server grants them neither. */
	const place = async (at: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) => {
		const { makeThing, removeThing } = await ctx.get(Workspace, { workspace: at });
		return { makeThing, removeThing };
	};
	const as = async <T>(who: PagePerson, use: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		(await w.server.client(who, context)).root(use, context);
	const member = (name: string, role: "viewer" | "participant" | "editor") =>
		person(w.server, { name, in: [w.project], role }, context);
	let thing: IdOf<typeof FamiliesKind>;
	const below = [await member("Val", "viewer"), await member("Pam", "participant")];

	const nothing = { makeThing: undefined, removeThing: undefined };
	for (const who of below) assert.deepEqual(await as(who, (ctx) => place(w.project, ctx)), nothing);
	await w.server.host.root(
		async (ctx) => {
			assert.deepEqual(await place(w.project, ctx), nothing);
			await assert.rejects((await place(session, ctx)).makeThing!(args, ctx), /makePeopleOnly/);
		},
		context,
		{ principal: { kind: "worker", session } },
	);
	const editor = await member("Eve", "editor");
	await as(editor, async (ctx) => {
		// Not in a session: its maker is its Admin, whatever they are in the project.
		await assert.rejects((await place(session, ctx)).makeThing!(args, ctx), /appliesOnlyBelow/);
		const made = await (await place(w.project, ctx)).makeThing!(args, ctx);
		thing = idOf(FamiliesKind, { ...made, kind: FamiliesKind.name })!;
	});

	const held = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(FamiliesKind.contract, { workspace: w.project, thing });
	for (const who of below) assert.equal(await as(who, async (ctx) => (await held(ctx)).setFamily), undefined);
	await as(editor, async (ctx) => {
		await (await held(ctx)).setFamily!({ family: "tiny", model: null }, ctx);
		await (await place(w.project, ctx)).removeThing!({ thing }, ctx);
	});
});
