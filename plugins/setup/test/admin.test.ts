// Who is Admin of all of this Pi: Ultimate above all projects, given back by the setup where it lost it, and nobody else.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	NO_THING,
	type SessionId,
	ShareList,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerCommands, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, NowParts } from "../../agent/contract.server.ts";
import { World } from "../../crew/test/world.ts";
import { SetupStore, STEPS } from "../store.ts";

const w = new World();
let global: SessionId;
let pi: WorkspaceId;

before(async () => {
	await w.open(undefined, { setup: true });
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	await w.model([], pi);
	for (let now = null; now === null; ) {
		now = await w.asServer(async (ctx) => (await ctx.get(GlobalNow, {})).read({}, ctx));
		if (now !== null) global = now.session;
		else await new Promise((resolve) => setTimeout(resolve, 50));
	}
	await admins((sessions) => sessions.includes(global));
});
after(() => w.close());

/** The sessions whose agents have their own Admin row at Pi, once `wanted` holds for them. */
const admins = (wanted: (sessions: string[]) => boolean) =>
	w.asServer(async (ctx) => {
		const { list } = await ctx.get(ShareList, { workspace: pi, thing: NO_THING });
		const deadline = Date.now() + 20_000;
		for (;;) {
			const watch = await list.watch(ctx);
			await watch.stop();
			const sessions = watch.value.rows.flatMap(({ party, rowHere, set }) =>
				party.kind === "agent" && rowHere && set === "admin" ? [party.session as string] : [],
			);
			if (wanted(sessions) || Date.now() > deadline) return sessions;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	});
const unset = (session: SessionId) =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: pi }), "share")!;
		await share.unsetRole({ party: { kind: "agent", session } }, ctx);
	});
const command = (name: string, args: Record<string, boolean>) =>
	w.asServer(async (ctx) => (await w.server.host.registry(ServerCommands, ctx)).value.get(name)!.run(ctx, args));
/** What every @ultimate's `<now>` gets from the setup, and the global one's. */
const told = (session: SessionId) =>
	w.asServer(async (ctx) => {
		const part = (await w.server.host.registry(NowParts, ctx)).value.find(({ name }) => name === "ultimate.setup")!;
		return [...(await part.lines(session, ctx)), ...(await part.above!(ctx))].join("\n");
	});

it("gives Ultimate above all projects its Admin back as soon as it is lost, and no project's @ultimate any", async () => {
	const project = await w.ultimate();
	await unset(global);
	assert.ok((await admins((sessions) => sessions.includes(global))).includes(global));
	assert.deepEqual(await command("ultimate-repair", {}), { undone: false, held: [{ session: global, given: false }] });
	assert.equal(await told(project), "");
	assert.ok(!(await admins(() => true)).includes(project));
});

it("gives nothing back once Ultimate was taken off with undo, and says so", async () => {
	await command("ultimate-setup", { undo: true });
	assert.ok(!(await admins((sessions) => !sessions.includes(global))).includes(global));
	assert.deepEqual(await command("ultimate-repair", {}), { undone: true, held: [] });
	// A look after the undo stays out of it too.
	await w.makeProject("Later");
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	assert.deepEqual(await admins(() => true), []);
	const undone = await w.asServer(async (ctx) => (await ctx.get(SetupStore, {})).all({}, ctx));
	assert.ok(undone.some(({ step }) => step === STEPS.undone));
});
