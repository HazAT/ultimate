// Who may choose where commands are sent, and that nothing is sent without a model, nor from a Private session to
// another provider than its chat's.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sleep,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { answered, code, resultsOf, World } from "../../crew/test/world.ts";
import { FirstModel } from "../contract.server.ts";
import { FunctionsKind, Lines } from "../contract.ts";
import { Plans } from "../own.ts";

type Held = Reference<typeof FunctionsKind.contract>;
type RoamCtx = Ctx<PiRoamPrincipal>;

const w = new World();
before(() => w.open());
after(() => w.close());

const LONG = "for f in a b c; do echo $f; done; echo and-now-something-else | cat";
const pi = () => w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

/** The whole Pi's functions at `at`, as `principal` holds them. */
const as = async <T>(principal: PiRoamPrincipal, at: WorkspaceId, use: (held: Held, ctx: RoamCtx) => Promise<T>) => {
	const row = await w.asServer(async (ctx) => (await ctx.get(OneThing, { kind: FunctionsKind.name })).thing.value);
	const thing = idOf(FunctionsKind, { thing: row as never, kind: FunctionsKind.name })!;
	return w.server.host.root(
		async (ctx) => use(await ctx.get(FunctionsKind.contract, { workspace: at, thing }), ctx),
		context,
		{ principal },
	);
};
const choose = async (model: ModelChoice | null) =>
	as(w.owner, await pi(), async (held, ctx) => held.setModel!({ model }, ctx));

/** The lines of `session` once there are `count`. */
const lines = (session: SessionId, count: number) =>
	w.asOwner(async (ctx) => {
		const held = await ctx.get(Lines, { session, conversation: ROOT_MAIN });
		return until(held.lines!, (now) => Object.keys(now).length >= count, within(`${count} lines`, ctx));
	});

const worker = (session: SessionId): PiRoamPrincipal => ({ kind: "worker", session });

it("starts with the setup's model, and never puts one over what a person chose or cleared", async () => {
	const one = await w.model(["A line"], await pi());
	const other = await w.model(["A line"], await pi());
	const now = async () => as(w.owner, await pi(), async (held) => held.settings!.value.model);
	const offer = (model: ModelChoice, instead: ModelChoice | null) =>
		w.asServer(async (ctx) => {
			const thing = (await ctx.get(OneThing, { kind: FunctionsKind.name })).thing.value;
			const id = idOf(FunctionsKind, { thing, kind: FunctionsKind.name })!;
			return (await ctx.get(FirstModel, { thing: id })).offer({ model, instead }, ctx);
		});
	assert.equal(await offer(one, null), true);
	assert.deepEqual(await now(), one);
	assert.equal(await offer(other, null), false);
	assert.deepEqual(await now(), one);
	assert.equal(await offer(other, one), true);
	assert.deepEqual(await now(), other);
	await choose(one);
	assert.equal(await offer(other, one), false);
	assert.deepEqual(await now(), one);
	await choose(null);
	assert.equal(await offer(other, null), false);
	assert.equal(await now(), null);
});

it("lets Editors choose the model, and no agent and nobody below them", async () => {
	const model = await w.model(["A line"], await pi());
	const session = await w.session();
	const member = (role: "viewer" | "editor", at: WorkspaceId) =>
		person(w.server, { name: role, in: [at], role }, context);
	const editor: PagePerson = await member("editor", await pi());
	await as(editor, await pi(), async (held, ctx) => held.setModel!({ model }, ctx));
	for (const who of [await member("viewer", await pi()), await member("editor", w.project), worker(session)])
		await as(who, session, async (held) => {
			assert.deepEqual(held.settings!.value.model, model);
			assert.equal(held.setModel, undefined);
			assert.equal(held.setClassifier, undefined);
			assert.equal(held.setOn, undefined);
		});
	await assert.rejects(
		w.server.host.root(async (ctx) => (await ctx.get(Plans, { session })).list({}, ctx), context, {
			principal: w.owner,
		}),
	);
	await choose(null);
});

it("writes a line for a long command and a script once a model is chosen, and names the session", async () => {
	const said = "Please have a look at why the build takes so long on the Raspberry Pi since last week";
	const script = (words: string) => [
		callAnswer("bash", { command: "echo hi" }),
		callAnswer("bash", { command: LONG }),
		code("const a = await tools.bash({ command: 'echo 1' }); return a;"),
		words,
	];
	const silent = await w.session(script("Done one."));
	await w.say(silent, said);
	await w.entries(silent, "an answer", answered("Done one."));
	assert.deepEqual(await lines(silent, 0), {});

	await choose(await w.model(['"Does **something** long."'], await pi()));
	const session = await w.session(script("Done two."));
	await w.asServer(async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: session }), "rename")!.setName({ name: said }, ctx),
	);
	await w.say(session, said);
	await w.entries(session, "an answer", answered("Done two."));
	assert.deepEqual(Object.values(await lines(session, 2)), Array(2).fill("Does **something** long"));
	await w.asServer(async (ctx) => {
		const { info } = await ctx.get(Workspace, { workspace: session });
		await until(info, ({ name }) => name === "Does **something** long", within("its name", ctx));
	});
	assert.deepEqual(await lines(silent, 0), {});
});

it("sends nothing from a Private session to another provider than its chat's", async () => {
	const session = await w.session([
		callAnswer("bash", { command: LONG }),
		code("return await tools.ultimate__functions__tools__run({ name: 'explain', input: 'ls' })"),
		"Done.",
	]);
	await w.asOwner(async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate({ private: true }, ctx),
	);
	await w.say(session, "Go");
	const entries = await w.entries(session, "an answer", answered("Done."));
	assert.match(resultsOf(entries).join("\n"), /This session is Private/);
	await sleep(500, context);
	assert.deepEqual(await lines(session, 0), {});
});
