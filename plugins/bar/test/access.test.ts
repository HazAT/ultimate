// Who gets which totals: each session here wrote another power of ten, so a sum names the sessions in it.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type PagePerson, person, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../crew/test/world.ts";
import { Numbers, Runs } from "../contract.ts";
import { Meter } from "../own.ts";

const EVERYTHING = "";
const w = new World();
let other: WorkspaceId;
let open: SessionId;
let hidden: SessionId;
let plain: SessionId;
let elsewhere: SessionId;
let viewer: PagePerson;
let guest: PagePerson;

const say = (session: SessionId, output: number, principal: PiRoamPrincipal = { kind: "worker", session }) =>
	w.server.host.root(
		async (ctx) => {
			const used = { input: 0, output, cacheRead: 0, cacheWrite: 0, cost: 0 };
			const meter = await ctx.get(Meter, { session });
			await meter.say({ used: [{ provider: "radius", plan: "", used }], writing: 0, at: Date.now() }, ctx);
		},
		context,
		{ principal },
	);

/** Waits until `who` gets `output` written tokens in `project`. */
const gets = async (who: PagePerson, project: string, output: number, what: string) => {
	const client = await w.server.client(who, context);
	await client.root(async (ctx) => {
		const { used } = await ctx.get(Numbers, { project });
		const written = (now: typeof used.value) => now.reduce((all, each) => all + each.used.output, 0);
		await until(used, (now) => written(now) === output, within(what, ctx)).catch((cause) => {
			throw new Error(`${what}: ${written(used.value)}, not ${output}`, { cause });
		});
	}, context);
};

const inProject = async (ctx: Ctx<PiRoamPrincipal>) =>
	withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;

before(async () => {
	await w.open();
	other = await w.makeProject("Other");
	open = await w.session();
	hidden = await w.session();
	plain = await w.session();
	elsewhere = await w.session(["Seen."], other);
	viewer = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
	guest = await person(w.server, { name: "Gus", in: [open], role: "participant" }, context);
	await (await thingsStore(w.server.host, context)).setPrivate({ workspace: hidden, private: true }, context);
	await say(open, 1);
	await say(hidden, 10);
	await say(plain, 100);
	await say(elsewhere, 1_000);
});
after(() => w.close());

it("a person's totals have the sessions they may open, and no other", async () => {
	await gets(w.owner, w.project, 111, "the owner, in the project");
	await gets(w.owner, EVERYTHING, 1_111, "the owner, everywhere");
	await gets(viewer, w.project, 101, "a viewer of the project: no private session");
	await gets(viewer, EVERYTHING, 101, "a viewer of the project, everywhere");
	await gets(viewer, other, 0, "a viewer of the project, in one they may not open");
	await gets(guest, w.project, 1, "a guest of one session");
	await gets(guest, EVERYTHING, 1, "a guest of one session, everywhere");
});

it("only a session's own worker says what it used, and no agent reads the totals", async () => {
	await assert.rejects(say(open, 5, { kind: "worker", session: plain }), /own agents only/);
	await assert.rejects(say(open, 5, guest), /own agents only/);
	await assert.rejects(say(open, 5, w.owner), /own agents only/);
	const asAgent = { principal: { kind: "worker", session: open } } as const;
	await assert.rejects(
		w.server.host.root((ctx) => ctx.get(Numbers, { project: w.project }), context, asAgent),
		/only a person has a page/,
	);
});

it("what this Pi runs, with its folders and commits, is for owners only", async () => {
	const look = async (who: PagePerson) => {
		const client = await w.server.client(who, context);
		return client.root(async (ctx) => {
			const { runs } = await ctx.get(Runs, {});
			await until(runs, (now) => now !== null, within("the first look", ctx));
			return runs.value;
		}, context);
	};
	assert.equal((await look(w.owner))?.sources.filter(({ ultimate }) => ultimate).length, 1);
	await assert.rejects(look(viewer), /owner's only/);
	await assert.rejects(look(guest), /owner's only/);
	const asAgent = { principal: { kind: "worker", session: open } } as const;
	await assert.rejects(
		w.server.host.root((ctx) => ctx.get(Runs, {}), context, asAgent),
		/owner's only/,
	);
});

it("a session counts where it is, archived too, and a deleted one for owners only", async () => {
	await w.asOwner(async (ctx) => (await inProject(ctx)).archiveWorkspace({ workspace: plain, archived: true }, ctx));
	await gets(w.owner, w.project, 111, "the owner, with an archived session");
	await gets(viewer, w.project, 101, "a viewer, with an archived session");
	await w.asOwner(async (ctx) => (await inProject(ctx)).moveWorkspace({ workspace: open, to: other }, ctx));
	await gets(w.owner, w.project, 110, "the owner, once a session moved out");
	await gets(w.owner, other, 1_001, "the owner, where it moved to");
	await gets(viewer, w.project, 100, "a viewer, once a session moved out");
	for (const workspace of [plain, hidden])
		await w.asOwner(async (ctx) => (await inProject(ctx)).removeWorkspace({ workspace }, ctx));
	await gets(viewer, w.project, 0, "a viewer, once the rest is deleted");
	await gets(w.owner, w.project, 110, "the owner keeps the share of what was deleted");
	await w.asOwner(async (ctx) => {
		const pi = withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE }), "move")!;
		await pi.archiveWorkspace({ workspace: other, archived: true }, ctx);
	});
	await gets(w.owner, EVERYTHING, 1_111, "the owner, with an archived project");
	await gets(guest, EVERYTHING, 0, "the guest of a session in an archived project");
});
