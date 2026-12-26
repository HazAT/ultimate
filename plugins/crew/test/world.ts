// The tests' world: a real server with the plugins, a project whose sessions run on scripted models in a scratch
// folder, and what those sessions' agents were told.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { drawnInput, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { StandingKind } from "../../agent/contract.ts";
import { Prompt } from "../../test/prompt-probe/contract.ts";
import { repositoryCopy } from "../../test/repository.ts";
import { type TestEnd, TestResult } from "../contract.ts";
import { Tests } from "../own.ts";

type RoamCtx = Ctx<PiRoamPrincipal>;
const PROMPT = fileURLToPath(new URL("../../test/prompt-probe", import.meta.url));

export class World {
	server!: TestServer;
	owner!: PagePerson;
	project!: WorkspaceId;
	machine!: MachineId;
	readonly folder = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-crew-")));
	#ultimate: Promise<SessionId> | undefined;
	#copy: Awaited<ReturnType<typeof repositoryCopy>> | undefined;

	/** `edit` changes the plugins' copy before the server loads it; `setup`: with `ultimate.setup`; `switches`: they can be switched off. */
	async open(edit: (plugins: string) => void = () => {}, { setup = false, switches = false } = {}): Promise<void> {
		this.#copy = await repositoryCopy({ setup });
		edit(this.#copy.dir);
		const { dir } = this.#copy;
		if (!switches) return this.use(await testServer({ plugins: [dir, PROMPT, TEST_MODEL_PROVIDER] }, context));
		// The server requires the plugins it is given to test, but not those a person put into the Pi's folder.
		const dataDir = join(dirname(dir), "data");
		mkdirSync(join(dataDir, "plugins"), { recursive: true });
		symlinkSync(dir, join(dataDir, "plugins/ultimate"));
		await this.use(await testServer({ dataDir, plugins: [TEST_MODEL_PROVIDER] }, context));
	}

	/** The plugins' folder as the server loads it. */
	get plugins(): string {
		return this.#copy!.dir;
	}

	/** Makes the project on `server`. */
	async use(server: TestServer): Promise<void> {
		this.server = server;
		this.owner = await machineOwner(this.server, context);
		await this.asServer(async (ctx) => {
			this.machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
		});
		this.project = await this.makeProject("Shop");
	}

	async close(): Promise<void> {
		try {
			await this.server?.close(context);
		} finally {
			await this.#copy?.remove();
			rmSync(this.folder, { recursive: true, force: true });
		}
	}

	asServer<T>(fn: (ctx: RoamCtx) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	asOwner<T>(fn: (ctx: RoamCtx) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context, { principal: this.owner });
	}

	get by() {
		return { kind: "person", person: this.owner.person } as const;
	}

	makeProject(name: string): Promise<WorkspaceId> {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { folder: this.folder };
			const args = { workspace: await things.pi({}, ctx), name, input, by: this.by };
			return (await makeWorkspace(things, Project, args, ctx)).workspace;
		});
	}

	/** A model that answers a conversation with `script`, in turn. */
	async model(script: string[], workspace = this.project): Promise<ModelChoice> {
		const provider = await testModelProvider(this.server, { workspace, by: this.owner, script }, context);
		return { provider, model: ids.model("faux-1"), thinking: "off" };
	}

	async session(script: string[] = ["Seen."], workspace = this.project): Promise<SessionId> {
		const model = await this.model(script, workspace);
		return this.asServer(async (ctx) => {
			const args = { workspace, name: "Work", input: { model }, by: this.by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	}

	setModel(session: SessionId, model: ModelChoice): Promise<unknown> {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			return withTicks(agent, "configure")!.setModel({ conversation: ROOT_MAIN, model }, ctx);
		});
	}

	/** Runs `fn` with `session`'s test runs, as its own agents. */
	tests<T>(session: SessionId, fn: (tests: Reference<typeof Tests>, ctx: RoamCtx) => Promise<T>): Promise<T> {
		return this.server.host.root(async (ctx) => fn(await ctx.get(Tests, { session }), ctx), context, {
			principal: { kind: "worker", session },
		});
	}

	start(session: SessionId, command: string, more: { timeout?: number; call?: string } = {}) {
		const location = { machine: this.machine, folder: ids.folder(this.folder) };
		return this.tests(session, (tests, ctx) =>
			tests.start({ call: "call-1", ...more, command, conversation: ROOT_MAIN, location }, ctx),
		);
	}

	/** Sends `text` to `session` as `who`, from their page. */
	async say(session: SessionId, text: string, who = this.owner): Promise<void> {
		await (await this.server.client(who, context)).root(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		}, context);
	}

	/** `session`'s entries once `done` holds for them. */
	entries(
		session: SessionId,
		what: string,
		done: (entries: readonly EntryRecord[]) => boolean,
		conversation = ROOT_MAIN,
	): Promise<EntryRecord[]> {
		return this.asServer(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation }), "read")!;
			// The feed sends Durable's shapes as `unknown()`.
			await until(feed.view, (view) => done((view as ConversationView | null)?.entries ?? []), within(what, ctx));
			const all: EntryRecord[] = [];
			for (let more = true; more; ) {
				const minEntry = ((all.at(-1)?.id ?? 0) + 1) as EntryRecord["id"];
				const page = await feed.entries({ minEntry, limit: 100, order: "ascending" }, ctx);
				all.push(...(page.items as EntryRecord[]));
				more = page.more;
			}
			return all;
		});
	}

	/** The sections of `session`'s prompt now, by their key. */
	async sections(session: SessionId): Promise<ReadonlyMap<string, string>> {
		const said = await this.asServer(async (ctx) => (await ctx.get(Prompt, { session })).sections({}, ctx));
		return new Map(said.map(({ key, text }) => [key, text]));
	}

	/** How `session`'s test runs ended so far, once there are `count`. */
	async ends(session: SessionId, count = 1): Promise<TestEnd[]> {
		const found = (entries: readonly EntryRecord[]) => entries.filter(({ kind }) => kind === TestResult.kind);
		const entries = await this.entries(session, `${count} test results`, (now) => found(now).length >= count);
		return found(entries).map((entry) => drawnInput(entry)!.data as TestEnd);
	}

	/** The session of the project's @ultimate, made at the first call. */
	ultimate(): Promise<SessionId> {
		this.#ultimate ??= this.#makeUltimate();
		return this.#ultimate;
	}

	async #makeUltimate(): Promise<SessionId> {
		const client = await this.server.client(this.owner, context);
		return client.root(async (ctx) => {
			const make = withTicks(await ctx.get(Workspace, { workspace: this.project }), "make")!;
			const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
			const ref = await ctx.get(StandingKind.contract, { workspace: this.project, thing: thing as never });
			return (await until(ref.session!, (session) => session !== null, within("@ultimate", ctx)))!;
		}, context);
	}
}

/** A script's answer that runs `code` in code mode. */
export const code = (source: string) => callAnswer("codemode", { code: source });

/** The text of every tool result in `entries`. */
export function resultsOf(entries: readonly EntryRecord[]): string[] {
	return entries
		.flatMap(({ model }) => model ?? [])
		.flatMap((message) => (message.role === "toolResult" ? [JSON.stringify(message.content)] : []));
}

/** Whether the conversation's newest answer is `text`. */
export const answered = (text: string) => (entries: readonly EntryRecord[]) =>
	entries.some(({ model }) => (model ?? []).some((m) => m.role === "assistant" && JSON.stringify(m).includes(text)));

/** Waits until the file `path` is there: no watchable shows it. */
export async function appears(path: string): Promise<void> {
	while (!existsSync(path)) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** Whether process `pid` still runs. */
export function runs(pid: number): boolean {
	try {
		// A zombie is over: only its parent hasn't asked yet.
		return !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
	} catch {
		return false;
	}
}
