// The provider on a real Pi with a fake `claude` command: how the command is found, what the provider says of itself, and
// a session that works through it. Nothing here needs a login or the network.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	modelProviderCases,
	owner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { repositoryCopy } from "../../test/repository.ts";
import { ClaudeMachine, ClaudeModels, type CliStatus } from "../contract.ts";
import { UsageReports } from "../own.ts";
import { eventually, Fake } from "./fake.ts";

type RoamCtx = Ctx<PiRoamPrincipal>;

const NAMES = ["HOME", "SHELL", "PATH", "TMPDIR", "FAKE_CLAUDE", "CLAUDE_CONFIG_DIR"] as const;

/** A Pi whose own PATH has no `claude`, and whose person's shell starts with `profile`. */
class World {
	readonly fake = new Fake();
	readonly #was = NAMES.map((name) => [name, process.env[name]] as const);
	#copy!: Awaited<ReturnType<typeof repositoryCopy>>;
	server!: TestServer;
	owner!: PagePerson;
	provider!: string;

	async open(profile: string): Promise<this> {
		const home = join(this.fake.folder, "home");
		mkdirSync(home);
		writeFileSync(join(home, ".bash_profile"), profile.replaceAll("BIN", this.fake.bin));
		Object.assign(process.env, {
			HOME: home,
			SHELL: "/bin/bash",
			PATH: "/usr/bin:/bin",
			TMPDIR: this.fake.temp,
			FAKE_CLAUDE: this.fake.folder,
		});
		delete process.env.CLAUDE_CONFIG_DIR;
		this.#copy = await repositoryCopy();
		await this.start();
		this.provider = await this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: this.owner.person } as const;
			const made = { workspace: await things.pi({}, ctx), by, name: "Claude Code", input: {} };
			return (await makeThing(things, ClaudeModels, made, ctx)).thing;
		});
		return this;
	}

	async start(): Promise<void> {
		this.server = await testServer({ plugins: [this.#copy.dir] }, context);
		this.owner = await owner(this.server, context);
	}

	async close(): Promise<void> {
		await this.server?.close(context);
		await this.#copy?.remove();
		for (const [name, value] of this.#was)
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		await eventually("no claude process is left", () => this.fake.running().length === 0);
		this.fake.remove();
	}

	asServer<T>(fn: (ctx: RoamCtx) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	/** Holds the provider as its owner. */
	held<T>(fn: (ref: Reference<typeof ClaudeModels.contract>, ctx: RoamCtx) => Promise<T>): Promise<T> {
		return this.server.host.root(
			async (ctx) => {
				const workspace = await this.asServer(async (own) => (await own.get(Things, {})).pi({}, own));
				return fn(await ctx.get(ClaudeModels.contract, { workspace, thing: this.provider as never }), ctx);
			},
			context,
			{ principal: this.owner },
		);
	}

	/** What the provider says once it says `state`, with the models it lists then. */
	says(state: CliStatus["state"], ms = 20_000) {
		return this.held(async (ref, ctx) => {
			const cli = await until(ref.cli, (now) => now.state === state, withAbortSignal(AbortSignal.timeout(ms), ctx));
			const models = await until(
				ref.models,
				(list) => state !== "ready" || list.rows.length > 0,
				within("models", ctx),
			);
			return { cli, models: models.rows, status: ref.info.value.status };
		});
	}

	refresh(): Promise<unknown> {
		return this.held((ref, ctx) => withTicks(ref, "manage")!.refreshModels({}, ctx));
	}

	session(model = "claude-haiku-5-5"): Promise<SessionId> {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = {
				model: { provider: this.provider as never, model: model as ModelId, thinking: "off" as const },
			};
			const by = { kind: "person", person: this.owner.person } as const;
			const args = { workspace: await things.pi({}, ctx), name: "Work", input, by };
			return sessionOf((await makeWorkspace(things, SessionWorkspace, args, ctx)).workspace);
		});
	}

	/** Sends `text` and answers the session's transcript once `done` is in it. */
	async ask(session: SessionId, text: string, done: string): Promise<string> {
		const client = await this.server.client(this.owner, context);
		return client.root(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
			const read = withTicks(feed, "read")!;
			const has = (view: unknown) => JSON.stringify((view as ConversationView | null)?.entries ?? []).includes(done);
			return JSON.stringify(await until(read.view, has, withAbortSignal(AbortSignal.timeout(30_000), ctx)));
		}, context);
	}

	/** Stops `session`'s run once it goes on, and waits for its end. */
	async stop(session: SessionId): Promise<string> {
		const client = await this.server.client(this.owner, context);
		return client.root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, ctx)).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await withTicks(feed, "stop")!.abort(ctx);
			const ended = await until(
				agent.conversations!,
				({ rows }) => rows[0]?.run.kind !== "busy",
				within("the stop", ctx),
			);
			return ended.rows[0]!.run.kind;
		}, context);
	}
}

let w: World;
beforeEach(() => {
	w = new World();
});
afterEach(() => w.close());

const FOUND = 'export PATH="BIN:$PATH"\n';

describe("finding the command", () => {
	it("asks the login shell, also one that prints things; its CLAUDE_CONFIG_DIR counts too", async () => {
		await w.open(
			`echo "Welcome back! PATH=/nowhere"; echo noise >&2\n${FOUND}export CLAUDE_CONFIG_DIR=/some/where\n`,
		);
		const { cli, models, status } = await w.says("ready");
		assert.deepEqual([cli.plan, status], ["max", "signedIn"]);
		await w.ask(await w.session(), "hello", ": hello");
		const about = await w.held(async (ref) => ref.about.value);
		assert.deepEqual([about.version, about.credits, about.checkedAt > 0], ["9.8.7", false, true]);
		assert.deepEqual([...new Set(w.fake.calls().map(({ kind, config }) => `${kind} ${config}`))].sort(), [
			"models /some/where",
			"status /some/where",
			"turns /some/where",
			"version /some/where",
		]);
		assert.deepEqual(
			models.map(({ name, contextWindow, cost }) => [name, contextWindow, cost.input, cost.output]).sort(),
			[
				["Claude Haiku 5.5", 1_000_000, 0.1, 0.5],
				["Claude Opus 5.6", 1_000_000, 4, 20],
				["Default (Claude Opus 5.6)", 1_000_000, 4, 20],
			],
		);
	});

	it("says so when the login shell has none, and follows its startup files to one installed later", async () => {
		await w.open("true\n");
		const { models, status } = await w.says("missing");
		assert.deepEqual([models, status], [[], "signInAgain"]);
		writeFileSync(join(w.fake.folder, "home/.bash_profile"), FOUND.replace("BIN", w.fake.bin));
		await w.says("ready");
	});

	it("gives up on a shell that hangs and uses the server's own PATH", { timeout: 100_000 }, async () => {
		await w.open("sleep 600\n");
		process.env.PATH = `${w.fake.bin}:/usr/bin:/bin`;
		await w.says("ready", 60_000);
	});
});

describe("the provider", () => {
	it("follows a logout and a login, and keeps its models while the command gives no answer", async () => {
		await w.open(FOUND);
		const { models } = await w.says("ready");
		w.fake.is("broken");
		await w.refresh();
		await w.held(async (ref, ctx) => {
			await until(ref.cli, ({ state, plan }) => state === "unknown" && plan === "max", within("unknown", ctx));
			assert.deepEqual((await until(ref.models, () => true, ctx)).rows, models);
		});
		w.fake.is("out");
		const session = await w.session();
		await w.refresh();
		assert.equal((await w.says("loggedOut")).status, "signInAgain");
		// The reason, and not that its model is gone.
		await w.ask(session, "hello", "not logged in. Run `claude auth login`");
		w.fake.is("in");
		await w.refresh();
		await w.says("ready");
	});

	it("names what the Pi was started with that would pay another way", async () => {
		process.env.ANTHROPIC_AUTH_TOKEN = "x";
		try {
			await w.open(FOUND);
			const { cli, status } = await w.says("conflict");
			assert.deepEqual([cli.variables, status], [["ANTHROPIC_AUTH_TOKEN"], "signInAgain"]);
			assert.deepEqual(w.fake.calls("models"), []);
		} finally {
			delete process.env.ANTHROPIC_AUTH_TOKEN;
		}
	});

	it("whose command hangs doesn't hold up the server's stop", async () => {
		await w.open(FOUND);
		await w.says("ready");
		w.fake.is("hangs");
		const asked = w.fake.calls("status").length;
		const refresh = w.refresh().catch(() => {});
		await eventually("the check", () => w.fake.calls("status").length > asked);
		const from = Date.now();
		await w.server.close(context);
		assert.ok(Date.now() - from < 8_000, `${Date.now() - from} ms`);
		await refresh;
	});

	it("carries a session: a tool, a second turn in the same process, a stop, and nothing left once the worker ended", async () => {
		await w.open(FOUND);
		await w.says("ready");
		const session = await w.session();
		await w.ask(session, 'TOOL mcp__pi__bash {"command":"echo from-$((40+2))"}', "result: from-42");
		await w.ask(session, "again", ": again");
		const [turn] = w.fake.calls("turns").slice(-1);
		const seen = await w.ask(session, "and again", ": and again");
		assert.ok(seen.includes(`pid ${turn!.pid}, turn`), "the same process answered");
		await w.ask(session, "SLOW", "SLOW");
		assert.equal(await w.stop(session), "stopped");
		// A test server's workers end after 300 ms without work.
		await eventually("no turn's process is left", () =>
			w.fake.calls("turns").every(({ pid }) => !w.fake.running().includes(pid)),
		);
		assert.ok(!seen.includes("example.test"));
	});
});

describe("the plan's usage", () => {
	const HOUR = 3_600_000;
	/** A reading as the command reports it, with what it says beside it of the account. */
	const said = (used: number, more: object = {}) => {
		const window = { utilization: used, resetsAt: Math.round((Date.now() + HOUR) / 1000), status: "allowed" };
		const usageScopes = { others: { "0123abcd": { utilization: 0 } } };
		return `USAGE ${JSON.stringify({ status: "allowed", unifiedWindows: { seven_day: window }, usageScopes, ...more })}`;
	};
	const shown = (used: number) =>
		w.held(async (ref, ctx) => {
			const has = ({ windows }: typeof ref.usage.value) => windows[0]?.used === used;
			return until(ref.usage, has, within(`usage ${used}`, ctx));
		});

	it("comes with an answer, the newest of any session's counts, and outlives a restart; a logout clears it", async () => {
		await w.open(FOUND);
		await w.says("ready");
		assert.deepEqual(await w.held(async (ref) => ref.usage.value), { at: 0, windows: [] });
		const [one, two] = [await w.session(), await w.session()];
		await w.ask(one, said(0.25), '"stop"');
		assert.ok(!(await shown(0.25)).windows[0]!.reached);
		await w.ask(two, said(0.5), '"stop"');
		const { at } = await shown(0.5);
		// One that was read before and comes later.
		const report = (reading: { at: number; windows: object[] }) =>
			w.server.host.root(async (ctx) => (await ctx.get(UsageReports, {})).report(reading as never, ctx), context, {
				principal: { kind: "worker", session: one },
			});
		const window = { name: "seven_day", used: 0.1, reached: false, resetsAt: Date.now() + HOUR };
		await report({ at: at - 1, windows: [window] });
		assert.equal((await shown(0.5)).at, at);
		// A clock that was ahead must not keep every later reading out.
		await report({ at: Date.now() + 24 * HOUR, windows: [{ ...window, used: 0.6 }] });
		assert.ok((await shown(0.6)).at <= Date.now());
		w.server = await w.server.restart(context);
		await shown(0.6);
		w.fake.is("out");
		await w.refresh();
		await w.held((ref, ctx) => until(ref.usage, (now) => now.at === 0, within("none", ctx)));
	});

	it("comes with a refused request too", async () => {
		await w.open(FOUND);
		await w.says("ready");
		await w.ask(await w.session(), said(1, { status: "rejected", rateLimitType: "seven_day" }), "hit your limit");
		assert.equal((await shown(1)).windows[0]!.reached, true);
	});

	it("is told by agents that may use the provider alone, and the command's path to its Admins alone", async () => {
		await w.open(FOUND);
		await w.says("ready");
		const store = await thingsStore(w.server.host, context);
		const viewer = await person(w.server, { name: "Bob", in: [store.pi], role: "viewer" }, context);
		await w.server.host.root(
			async (ctx) => {
				const at = { workspace: store.pi, thing: w.provider as never };
				const ref = await ctx.get(ClaudeModels.contract, at);
				assert.equal(ref.about.value.version, "9.8.7");
				assert.equal(withTicks(ref, "inspect"), undefined);
				await assert.rejects(ctx.get(UsageReports, {}), /not an agent/);
			},
			context,
			{ principal: viewer },
		);
		const path = await w.held(async (ref) => withTicks(ref, "inspect")!.command.value);
		assert.equal(path, join(w.fake.bin, "claude"));
	});
});

describe("the command on this machine", () => {
	/** Reads the object as `principal`, which is the owner unless told otherwise. */
	const machine = <T>(fn: (ref: Reference<typeof ClaudeMachine>, ctx: RoamCtx) => Promise<T>, principal?: unknown) =>
		w.server.host.root(async (ctx) => fn(await ctx.get(ClaudeMachine, {}), ctx), context, {
			principal: (principal ?? w.owner) as PiRoamPrincipal,
		});

	it("tells an owner missing, then ready once it is installed and checked, then logged out", async () => {
		await w.open("true\n");
		const missing = await machine((ref, ctx) =>
			until(ref.cli, (now) => now.state === "missing", within("missing", ctx)),
		);
		assert.deepEqual([missing.plan, missing.variables], ["", []]);
		assert.equal(await machine((ref, ctx) => until(ref.models, (n) => n === 0, within("no models", ctx))), 0);
		writeFileSync(join(w.fake.folder, "home/.bash_profile"), FOUND.replace("BIN", w.fake.bin));
		await machine((ref, ctx) => ref.check({}, ctx));
		const ready = await machine((ref, ctx) => until(ref.cli, (now) => now.state === "ready", within("ready", ctx)));
		assert.equal(ready.plan, "max");
		assert.ok((await machine((ref, ctx) => until(ref.models, (n) => n > 0, within("models", ctx)))) > 0);
		w.fake.is("out");
		await machine((ref, ctx) => ref.check({}, ctx));
		const out = await machine((ref, ctx) =>
			until(ref.cli, (now) => now.state === "loggedOut", within("loggedOut", ctx)),
		);
		assert.equal(out.state, "loggedOut");
	});

	it("refuses a person who is no owner and a session's agent", async () => {
		await w.open(FOUND);
		await w.says("ready");
		const store = await thingsStore(w.server.host, context);
		const viewer = await person(w.server, { name: "Bob", in: [store.pi], role: "viewer" }, context);
		await assert.rejects(machine(async (ref) => ref.cli.value, viewer));
		await assert.rejects(machine(async (ref) => ref.cli.value, { kind: "worker", session: await w.session() }));
	});

	it("names the variables that conflict, never their values", async () => {
		process.env.ANTHROPIC_AUTH_TOKEN = "secret-token-value";
		try {
			await w.open(FOUND);
			const conflict = await machine((ref, ctx) =>
				until(ref.cli, (now) => now.state === "conflict", within("conflict", ctx)),
			);
			assert.deepEqual(conflict.variables, ["ANTHROPIC_AUTH_TOKEN"]);
			assert.ok(!JSON.stringify(conflict).includes("secret-token-value"));
		} finally {
			delete process.env.ANTHROPIC_AUTH_TOKEN;
		}
	});
});

modelProviderCases(ClaudeModels.name, async (t) => {
	const own = new World();
	t.after(() => own.close());
	await own.open(FOUND);
	await own.says("ready");
	const store = await thingsStore(own.server.host, context);
	const session = await own.session();
	return {
		host: own.server.host,
		Kind: ClaudeModels,
		workspace: session,
		provider: own.provider as never,
		maker: own.owner,
		reader: await person(own.server, { name: "Bob", in: [store.pi], role: "viewer" }, context),
		outsider: await person(own.server, { name: "Carl" }, context),
		agent: { kind: "worker", session },
	};
});
