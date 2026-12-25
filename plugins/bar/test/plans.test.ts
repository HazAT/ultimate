// Who gets a plan's figures, and where its sign-in goes: to the service of that plan alone, never to a page or into the log.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../crew/test/world.ts";
import { Plans } from "../contract.ts";
import { Answered } from "../own.ts";

const Codex = builtInKindOf("openai-codex")!;
const w = new World();
let session: SessionId;
let ours: ThingId;
let other: WorkspaceId;
let viewer: PagePerson;
let stranger: PagePerson;

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const TOKEN = `${part({})}.${part({ "https://api.openai.com/auth": { chatgpt_account_id: "acc" } })}.sealed`;
const USAGE = "https://chatgpt.com/backend-api/wham/usage";
const window = { used_percent: 40, limit_window_seconds: 604_800, reset_at: 1_900_000_000 };

/** Every request that left the server, and what it carried. */
const sent: { url: string; authorization: string | null }[] = [];
const said: string[] = [];
let service = () => Response.json({ plan_type: "plus", rate_limit: { primary_window: window } });
const real = { fetch: globalThis.fetch, warn: console.warn, error: console.error };

const steps: Record<string, unknown> = {
	"/api/accounts/deviceauth/usercode": { device_auth_id: "d", user_code: "C", interval: 0 },
	"/api/accounts/deviceauth/token": { authorization_code: "c", code_verifier: "v" },
	"/oauth/token": { access_token: TOKEN, refresh_token: "again", expires_in: 86_400 },
};

const asked = () => sent.filter(({ url }) => url === USAGE).length;

/** Signs in to ChatGPT, or what stands for it here, and makes the provider in `workspace`. */
const signedIn = (workspace: WorkspaceId, name: string) =>
	w.asOwner(async (ctx) => {
		const sign = await ctx.get(CredentialSignIn, {});
		const attempt = await sign.start({ flow: flowOf(Codex), method: "oauth" }, ctx);
		const now = await until(sign.attempt, (at) => at?.status === "working" && at.prompt !== null, within(name, ctx));
		if (now?.status !== "working" || now.prompt === null) throw new Error("no question");
		await sign.answer({ prompt: now.prompt.prompt, value: "device_code" }, ctx);
		await until(sign.attempt, (at) => at?.status === "done", within(name, ctx));
		const place = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
		return (await place.makeThing({ kind: Codex.name, name, input: { attempt } }, ctx)).thing;
	});

/** The plans `who` gets in `workspace`, once there are `count`. */
const plansOf = async (who: PagePerson, workspace: WorkspaceId, count: number) => {
	const client = await w.server.client(who, context);
	return client.root(async (ctx) => {
		const { plans } = await ctx.get(Plans, { workspace });
		return until(plans, (now) => now.length === count, within(`${count} plans`, ctx));
	}, context);
};

const answered = (principal: PiRoamPrincipal, thing = ours) =>
	w.server.host.root(async (ctx) => (await ctx.get(Answered, { session })).answered({ thing }, ctx), context, {
		principal,
	});

before(async () => {
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return real.fetch(input, init);
		sent.push({ url: url.href, authorization: new Headers(init?.headers).get("authorization") });
		if (url.href === USAGE) return service();
		const step = steps[url.pathname];
		return step === undefined ? new Response("", { status: 503 }) : Response.json(step);
	};
	for (const level of ["warn", "error"] as const)
		console[level] = (...words: unknown[]) => {
			said.push(words.map(String).join(" "));
		};
	await w.open();
	other = await w.makeProject("Other");
	session = await w.session();
	viewer = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
	stranger = await person(w.server, { name: "Sue", in: [other], role: "admin" }, context);
});
after(async () => {
	await w.close();
	globalThis.fetch = real.fetch;
	Object.assign(console, { warn: real.warn, error: real.error });
});

it("whoever may open the provider gets its figures, and nobody else", async () => {
	ours = await signedIn(w.project, "Ours");
	const [plan] = await plansOf(w.owner, w.project, 1);
	assert.deepEqual(
		[plan!.name, plan!.plan, plan!.limits[0]!.name, plan!.limits[0]!.used],
		["Ours", "plus", "seven_day", 0.4],
	);
	assert.equal((await plansOf(viewer, w.project, 1)).length, 1);
	assert.equal((await plansOf(stranger, other, 0)).length, 0);
	// A place they can't open: as if there were nothing.
	assert.equal((await plansOf(stranger, w.project, 0)).length, 0);
	assert.equal(asked(), 1, "one question, whoever looks");
	await assert.rejects(answered(stranger), /own agents only/);
	await assert.rejects(answered(w.owner), /own agents only/);
	const asAgent = { principal: { kind: "worker", session } } as const;
	await assert.rejects(
		w.server.host.root((ctx) => ctx.get(Plans, { workspace: w.project }), context, asAgent),
		/only a person has a page/,
	);
});

it("an answer right after a question asks nothing, and a provider with settings of its own is never asked", async () => {
	await answered({ kind: "worker", session });
	assert.equal(asked(), 1);
	await w.asOwner(async (ctx) => {
		const thing = await signedIn(other, "Elsewhere");
		const provider = await ctx.get(Codex.contract, { workspace: other, thing: thing as never });
		await withTicks(provider, "configure")!.setConnection({ baseUrl: "https://proxy.example" }, ctx);
	});
	await plansOf(stranger, other, 0);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(asked(), 1);
});

it("a provider with a changed model isn't shown beside another on the same plan, and alone it says why", async () => {
	const changed = async (workspace: WorkspaceId, name: string) => {
		const thing = await signedIn(workspace, name);
		await w.asOwner(async (ctx) => {
			const provider = await ctx.get(Codex.contract, { workspace, thing: thing as never });
			const { rows } = await until(provider.models, ({ rows }) => rows.length > 0, within("models", ctx));
			const change = { model: rows[0]!.model, patch: { contextWindow: 800_000 } };
			await withTicks(provider, "configure")!.setOverride(change, ctx);
		});
		return thing;
	};
	await answered({ kind: "worker", session }, await changed(w.project, "Long context"));
	assert.deepEqual(
		(await plansOf(w.owner, w.project, 1)).map(({ name }) => name),
		["Ours"],
	);
	await changed(other, "Alone");
	const [alone] = await plansOf(stranger, other, 1);
	assert.deepEqual([alone!.name, alone!.check, alone!.limits], ["Alone", "closed", []]);
	assert.equal(asked(), 1);
});

it("the sign-in goes to its service alone, and no word of it is shown or logged", async () => {
	service = () => new Response(`no, ${TOKEN}`, { status: 403 });
	const thing = await signedIn(w.project, "Refused");
	const plans = await plansOf(w.owner, w.project, 1);
	const end = Date.now() + 5_000;
	while (asked() < 2 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(asked(), 2, String(thing));
	assert.deepEqual(
		[...new Set(sent.filter(({ authorization }) => authorization?.includes(TOKEN)).map(({ url }) => url))],
		[USAGE],
	);
	assert.ok(!JSON.stringify(plans).includes("sealed"));
	assert.ok(!said.join("\n").includes("sealed"));
});
