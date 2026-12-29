// The tests' world: a real server with this plugin, a project on a real git repository, and sessions whose agents
// answer from a script. `call` makes a session's call as its worker does, the link's principal its session.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	createHost,
	type Host,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	Request,
	type RequestId,
	RequestInbox,
	type RequestView,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	webSocketLink,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things, WebSocket } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	type TestThings,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { agentsOf } from "../../shared/agents.ts";
import { unmarked } from "../../shared/first-words.ts";
import { Box } from "../../test/box/contract.ts";
import { repositoryCopy } from "../../test/repository.ts";
import { type Branch, type QueueItem, type RepositoryId, type RepositoryInput, RepositoryKind } from "../contract.ts";

/** Runs git in `cwd`; what it printed. */
export function git(cwd: string, ...args: string[]): string {
	const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
	return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/** Writes `text` to `file` in `cwd` and commits it; the commit. */
export function commit(cwd: string, file: string, text: string): string {
	writeFileSync(join(cwd, file), text);
	git(cwd, "add", file);
	git(cwd, "commit", "--quiet", "-m", `change ${file}`);
	return git(cwd, "rev-parse", "HEAD");
}

/** Makes a repository in `folder` with one commit on `main`. */
export function newRepository(folder: string): void {
	mkdirSync(folder, { recursive: true });
	git(folder, "init", "--quiet", "-b", "main");
	git(folder, "config", "user.name", "Test");
	git(folder, "config", "user.email", "test@example.com");
	commit(folder, "file.txt", "one\n");
}

/** One person's connection: see `World.wire`. */
export type Wire = {
	readonly host: Host<PiRoamPrincipal>;
	readonly held: Reference<typeof RepositoryKind.contract>;
	got(): string;
	forget(): void;
	titles(): string[];
	close(): Promise<void>;
};

type Work = NonNullable<ReturnType<typeof workOf>>;
type Held = Awaited<ReturnType<typeof hold>>;
const hold = (ctx: Ctx<PiRoamPrincipal>, workspace: WorkspaceId, thing: RepositoryId) =>
	ctx.get(RepositoryKind.contract, { workspace, thing });
const workOf = (held: Held) => withTicks(held, "work");
const editOf = (held: Held) => withTicks(held, "edit");
type Edit = NonNullable<ReturnType<typeof editOf>>;
const finishOf = (held: Held) => withTicks(held, "finish");
type Finish = NonNullable<ReturnType<typeof finishOf>>;

export class World {
	server!: TestServer;
	owner!: PagePerson;
	project!: WorkspaceId;
	repository!: RepositoryId;
	/** The session that starts branches. */
	starter!: SessionId;
	model!: ModelChoice;
	readonly base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-branches-")));
	/** The user's checkout, on `main`. */
	readonly source = join(this.base, "source");
	#copy: Awaited<ReturnType<typeof repositoryCopy>> | undefined;

	/** `serve` starts the server where a test needs more than one (a page). */
	async open(
		checks: string[],
		settings: Partial<RepositoryInput> = {},
		serve: (plugins: string[]) => Promise<TestServer> = (plugins) => testServer({ plugins }, context),
		script: string[] = ["Seen."],
		more: (copy: string) => string[] = () => [],
	): Promise<void> {
		newRepository(this.source);
		this.#copy = await repositoryCopy();
		this.server = await serve([this.#copy.dir, TEST_MODEL_PROVIDER, ...more(this.#copy.dir)]);
		this.owner = await machineOwner(this.server, context);
		const by = { kind: "person", person: this.owner.person } as const;
		this.project = await this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { folder: this.source };
			const args = { workspace: await things.pi({}, ctx), name: "Project", input, by };
			return (await makeWorkspace(things, Project, args, ctx)).workspace;
		});
		const provider = await testModelProvider(
			this.server,
			{ workspace: this.project, by: this.owner, script },
			context,
		);
		this.model = { provider, model: ids.model("faux-1"), thinking: "off" };
		const { thing } = await this.as(this.owner, async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: this.project });
			const input = { folder: this.source, checks, ...settings };
			return withTicks(place, "make")!.makeThing({ kind: RepositoryKind.name, name: "Repository", input }, ctx);
		});
		this.repository = thing as RepositoryId;
		this.starter = await this.session("Starter");
	}

	/** Makes the owner a session in the project. */
	session(name: string): Promise<SessionId> {
		const by = { kind: "person", person: this.owner.person } as const;
		return this.asServer(async (ctx) => {
			const args = { workspace: this.project, name, input: { model: this.model }, by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	}

	/** Opens it with another machine, "Box" (`test/box`), its home `home` below `base`, `edit` changing the plugins first; the machine's id. */
	async openWithBox(
		checks: string[],
		settings: Partial<RepositoryInput> = {},
		edit: (copy: string) => void = () => {},
	): Promise<string> {
		const home = join(this.base, "home");
		mkdirSync(join(home, "bin"), { recursive: true });
		process.env.BOX_HOME = home;
		await this.open(checks, settings, undefined, undefined, (copy) => {
			edit(copy);
			return [join(copy, "test/box")];
		});
		return this.as(this.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: this.project }), "make")!;
			return (await place.makeThing({ kind: Box.name, name: "Box", input: {} }, ctx)).thing;
		});
	}

	async close(): Promise<void> {
		try {
			await this.server?.close(context);
		} finally {
			await this.#copy?.remove();
			rmSync(this.base, { recursive: true, force: true });
		}
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	as<T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context, { principal });
	}

	/** Runs `fn` as `session`'s agents holding the repository. */
	call<T>(session: SessionId, fn: (work: Work, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.as({ kind: "worker", session }, async (ctx) =>
			fn(workOf(await hold(ctx, session, this.repository))!, ctx),
		);
	}

	/** Runs `fn` as `by` configuring the repository. */
	edit<T>(fn: (edit: Edit, ctx: Ctx<PiRoamPrincipal>) => Promise<T>, by = this.owner): Promise<T> {
		return this.as(by, async (ctx) => fn(editOf(await hold(ctx, this.project, this.repository))!, ctx));
	}

	/** Runs `fn` as `by` finishing branches. */
	finish<T>(fn: (finish: Finish, ctx: Ctx<PiRoamPrincipal>) => Promise<T>, by = this.owner): Promise<T> {
		return this.as(by, async (ctx) => fn(finishOf(await hold(ctx, this.project, this.repository))!, ctx));
	}

	/** Everything `by`'s own connection receives while it follows the repository, as text. */
	async wire(by: PagePerson): Promise<Wire> {
		const socket = new WebSocket(`ws://127.0.0.1:${this.server.port}/chord`, {
			headers: { authorization: `Bearer ${this.server.token(by)}` },
		});
		let got = "";
		// The link has the socket hand over ArrayBuffers.
		socket.on("message", (data: ArrayBuffer) => {
			got += Buffer.from(data).toString("latin1");
		});
		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		host.connect(webSocketLink(socket), { principal: { kind: "server" } }, context);
		await host.load([], context);
		const params = { workspace: this.project, thing: this.repository };
		const follow = ["github", "branches", "queue", "log"] as const;
		const held = host.hold(RepositoryKind.contract, params, context, { follow });
		return {
			host,
			held,
			got: () => got,
			forget: () => {
				got = "";
			},
			titles: () =>
				held.state.value.kind === "live" ? (held.branches?.value.rows ?? []).map(({ title }) => title) : [],
			close: () => host.close(context),
		};
	}

	/** Runs `write` on the things layer as the server. */
	async things<T>(write: (things: TestThings) => Promise<T>): Promise<T> {
		return write(await thingsStore(this.server.host, context));
	}

	/** What waits in `by`'s Inbox, newest first. */
	inbox(by: PagePerson): Promise<RequestView[]> {
		return this.as(
			by,
			async (ctx) => (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 50 }, ctx)).rows,
		);
	}

	/** Waits until exactly `count` landings wait in `by`'s Inbox. */
	async asked(by: PagePerson, count = 1): Promise<RequestView[]> {
		let rows = await this.inbox(by);
		while (rows.length !== count) {
			await new Promise((next) => setTimeout(next, 30));
			rows = await this.inbox(by);
		}
		return rows;
	}

	/** Answers `request` as `by`: yes, or no with `why`. */
	reply(by: PagePerson, request: RequestId, why?: string): Promise<unknown> {
		return this.as(by, async (ctx) => {
			const held = withTicks(await ctx.get(Request, { request }), "respond");
			if (held === undefined) throw new Error("may not answer");
			return why === undefined ? held.answer({ answer: {} }, ctx) : held.decline({ why }, ctx);
		});
	}

	/** The queue as an owner sees it. */
	queue(): Promise<QueueItem[]> {
		return this.asServer(async (ctx) => {
			const watch = await withTicks(await hold(ctx, this.project, this.repository), "read")!.queue.watch(ctx);
			await watch.stop();
			return watch.value.rows;
		});
	}

	/** The ticks `by` has on the repository. */
	ticks(by: PagePerson): Promise<string[]> {
		return this.as(by, async (ctx) => {
			const held = await hold(ctx, this.project, this.repository);
			return (["read", "finish", "edit"] as const).filter((tick) => withTicks(held, tick) !== undefined);
		});
	}

	removeRepository(): Promise<unknown> {
		return this.asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing: this.repository }, ctx));
	}

	/** Archives `session` as its owner would, or restores it. */
	archive(session: SessionId, archived: boolean): Promise<unknown> {
		return this.as(this.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: this.project }), "move")!;
			return place.archiveWorkspace({ workspace: session, archived }, ctx);
		});
	}

	async archived(session: SessionId): Promise<boolean | undefined> {
		const [found] = await this.asServer(async (ctx) =>
			(await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx),
		);
		return found?.archived;
	}

	/** Sends `session` a message as the owner. */
	say(session: SessionId, text: string): Promise<unknown> {
		return this.as(this.owner, async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!;
			return feed.submit({ parts: [text], whenBusy: "followUp", requestId: text }, ctx);
		});
	}

	/** Waits until the last thing said in `session` is an answer of its agent's. */
	answered(session: SessionId): Promise<unknown> {
		return this.asServer(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			return until(
				withTicks(feed, "read")!.view,
				(now) => (now as ConversationView | null)?.entries.at(-1)?.kind === "pi.assistant",
				within("an answer", ctx),
			);
		});
	}

	/**
	 * Waits until the project's only branch, or the one titled `title`, passes `done`; one that failed instead, with no
	 * cleanup to come, throws.
	 */
	branch(what: string, done: (branch: Branch) => boolean, title?: string): Promise<Branch> {
		return this.asServer(async (ctx) => {
			const held = withTicks(await hold(ctx, this.project, this.repository), "read")!;
			const found = (rows: readonly Branch[]) => rows.find((row) => title === undefined || row.title === title);
			const list = await until(
				held.branches,
				({ rows }) => {
					const row = found(rows);
					return (
						row !== undefined &&
						(done(row) || (row.state === "failed" && !/waiting|removing/.test(row.cleanup.state)))
					);
				},
				within(what, ctx),
			);
			const row = found(list.rows)!;
			if (!done(row)) throw new Error(`${what}: the branch failed: ${row.problem || row.last?.reason}`);
			return row;
		});
	}

	/** Starts branch `title` from the starter and waits until its session works; its session and worktree. */
	async started(
		title = "Change it",
		call = "start-1",
		topic?: string,
		machine?: string,
	): Promise<{ session: SessionId; worktree: string }> {
		const args = {
			title,
			prompt: `Do: ${title}`,
			why: "To try it.",
			call,
			...(topic && { topic }),
			...(machine && { machine }),
		};
		await this.call(this.starter, (work, ctx) => work.start(args, ctx));
		const { session, worktree } = await this.branch(
			`${title} working`,
			({ state }) => state === "working",
			unmarked(title),
		);
		return { session: session!, worktree };
	}

	/** Has `session` use `model`. */
	use(session: SessionId, model: ModelChoice): Promise<unknown> {
		return this.asServer(async (ctx) =>
			withTicks((await agentsOf(session, ctx))!, "configure")!.setModel({ conversation: ROOT_MAIN, model }, ctx),
		);
	}

	/** Another model, which answers from `script`. */
	async scripted(script: string[]): Promise<ModelChoice> {
		const args = { workspace: this.project, by: this.owner, script };
		return { ...this.model, provider: await testModelProvider(this.server, args, context) };
	}

	/** Has `session` run once more, on a model whose answers break. */
	async breaks(session: SessionId, text = "And now?"): Promise<void> {
		await this.answered(session);
		await this.use(session, await this.scripted([callAnswer("none", {}).replace("{}", "{secret")]));
		await this.say(session, text);
	}

	submit(session: SessionId, call = "submit-1") {
		return this.call(session, (work, ctx) => work.submit({ divergence: "None", call }, ctx));
	}

	/** The project's sessions. */
	sessions(): Promise<SessionId[]> {
		return this.asServer(async (ctx) => {
			const children = await (await ctx.get(Workspace, { workspace: this.project })).children.watch(ctx);
			await children.stop();
			return children.value.rows.map(({ workspace }) => sessionOf(workspace));
		});
	}

	async folderOf(session: SessionId): Promise<string | undefined> {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			return agent.location.value?.folder;
		});
	}

	/** Waits until `session` got an input matching `text`; every input it got, as the model reads them. */
	inputs(session: SessionId, text: RegExp): Promise<string[]> {
		return this.asServer(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
			const view = await until(
				withTicks(feed, "read")!.view,
				(now) => inputsOf(now).some((input) => text.test(input)),
				within(`an input matching ${text}`, ctx),
			);
			return inputsOf(view);
		});
	}
}

function inputsOf(view: unknown): string[] {
	// The feed sends Durable's shapes as `unknown()`.
	const entries = (view as ConversationView | null)?.entries ?? [];
	return entries.flatMap(({ model }) =>
		(model ?? []).flatMap((message) => (message.role === "user" ? [JSON.stringify(message.content)] : [])),
	);
}

/** Waits until the file `path` is there (a check's sign that it runs): no watchable shows it. */
export async function appears(path: string): Promise<void> {
	while (!existsSync(path)) await new Promise((resolve) => setTimeout(resolve, 20));
}

export const read = (...path: string[]) => readFileSync(join(...path), "utf8");
