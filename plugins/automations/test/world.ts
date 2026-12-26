// The tests' world: a real server with the plugins, a project with a session whose agent answers from a script, people
// in each role, and a clock the test moves.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	RequestInbox,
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
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { drawnInput, inputAuthor, type ModelChoice, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { repositoryCopy } from "../../test/repository.ts";
import {
	type Automation,
	type AutomationId,
	Fired,
	type FiredData,
	Nudge,
	type Schedule,
	type ScheduleId,
	ScheduleKind,
	type Shown,
} from "../contract.ts";
import { listFor } from "../lists.ts";
import type { Reply, Report } from "../report.ts";
import { AutomationsStore } from "../store.ts";

export type Who = PagePerson | SessionId;

export class World {
	server!: TestServer;
	owner!: PagePerson;
	project!: WorkspaceId;
	session!: SessionId;
	model!: ModelChoice;
	readonly folder = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-automations-")));
	#copy: Awaited<ReturnType<typeof repositoryCopy>> | undefined;

	async open(script: string[] = ["Seen."]): Promise<void> {
		this.#copy = await repositoryCopy();
		this.server = await testServer({ plugins: [this.#copy.dir, TEST_MODEL_PROVIDER] }, context);
		await this.fill(script);
	}

	/** The project and its session on the server there is. */
	async fill(script: string[]): Promise<void> {
		this.owner = await machineOwner(this.server, context);
		this.project = await this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const args = {
				workspace: await things.pi({}, ctx),
				name: "Shop",
				input: { folder: ids.folder(this.folder) },
				by: { kind: "person", person: this.owner.person } as const,
			};
			return (await makeWorkspace(things, Project, args, ctx)).workspace;
		});
		const provider = await testModelProvider(
			this.server,
			{ workspace: this.project, by: this.owner, script },
			context,
		);
		this.model = { provider, model: ids.model("faux-1"), thinking: "off" };
		this.session = await this.makeSession("Errands");
	}

	async close(): Promise<void> {
		mock.timers.reset();
		try {
			await this.server?.close(context);
		} finally {
			await this.#copy?.remove();
			rmSync(this.folder, { recursive: true, force: true });
		}
	}

	async makeSession(name: string): Promise<SessionId> {
		return this.asServer(async (ctx) => {
			const by = { kind: "person", person: this.owner.person } as const;
			const args = { workspace: this.project, name, input: { model: this.model }, by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	}

	person(name: string, role: "viewer" | "participant" | "editor", place: WorkspaceId = this.project) {
		return person(this.server, { name, in: [place], role }, context);
	}

	/** Sets what `who` may do at `place`, as the owner does in Share; `none` takes their role there. */
	setRole(who: PagePerson, role: "viewer" | "participant" | "none", place: WorkspaceId = this.project) {
		return this.as(this.owner, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: place }), "share")!;
			await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
		});
	}

	/** Hides This device in the project, so that no agent there runs a command on it. */
	takeDevice(): Promise<unknown> {
		return this.as(this.owner, async (ctx) => {
			const thing = await this.asServer(
				async (root) => (await root.get(OneThing, { kind: ThisDevice.name })).thing.value,
			);
			const here = withTicks(await ctx.get(Workspace, { workspace: this.project }), "hide")!;
			return here.hideThing({ thing, shown: false }, ctx);
		});
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	as<T>(who: Who, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		const principal: PiRoamPrincipal = typeof who === "string" ? { kind: "worker", session: who } : who;
		return this.server.host.root(fn, context, { principal });
	}

	/** The cards of automations that wait in the Inbox of `who`, the newest first. */
	inbox(who: PagePerson): Promise<{ request: RequestId; report: Report }[]> {
		return this.as(who, async (ctx) => {
			const { rows } = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 100 }, ctx);
			return rows.map(({ request, input }) => ({ request, report: input as Report }));
		});
	}

	answer(who: PagePerson, request: RequestId, reply: Reply): Promise<unknown> {
		return this.as(who, async (ctx) => {
			const respond = withTicks(await ctx.get(Request, { request }), "respond");
			if (respond === undefined) throw new Error("not theirs to answer");
			return respond.answer({ answer: reply }, ctx);
		});
	}

	/** Stops the clock at now; `pass` moves it. */
	stopClock(): void {
		mock.timers.enable({ apis: ["Date"], now: Date.now() });
	}

	/** Moves the clock on and has the loop look at it, as its timer would. */
	async pass(time: number): Promise<void> {
		mock.timers.tick(time);
		await this.look();
	}

	look(): Promise<unknown> {
		const nobody = { automation: "none" as AutomationId };
		return this.asServer(async (ctx) => (await ctx.get(AutomationsStore, {})).pause(nobody, ctx));
	}

	/** Runs `fn` on the project's list as `who`, with all its methods. */
	list<T>(
		who: Who,
		fn: (list: List, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		place: WorkspaceId = typeof who === "string" ? who : this.project,
	): Promise<T> {
		return this.asServer((ctx) => listFor(this.session, true, ctx)).then((thing) =>
			this.as(who, async (ctx) => {
				const list = writeOf(await hold(ctx, place, thing!));
				if (list === undefined) throw new Error("no write here");
				return fn(list, ctx);
			}),
		);
	}

	/** Runs `fn` on the project's list as `who` at `place`, with what a reader has. */
	reading<T>(who: Who, place: WorkspaceId, fn: (list: Reads, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.asServer((ctx) => listFor(this.session, true, ctx)).then((thing) =>
			this.as(who, async (ctx) => fn(readOf(await hold(ctx, place, thing!))!, ctx)),
		);
	}

	/** Has `who` stop an automation on the page, with what everybody has there who may read the project or a session in it. */
	stop(
		who: Who,
		verb: "pause" | "remove",
		automation: AutomationId,
		place: WorkspaceId = typeof who === "string" ? who : this.project,
	): Promise<unknown> {
		return this.asServer((ctx) => listFor(this.session, true, ctx)).then((thing) =>
			this.as(who, async (ctx) => {
				const held = withTicks(await hold(ctx, place, thing!), "stop");
				if (held === undefined) throw new Error("no stop here");
				return held[verb]({ automation }, ctx);
			}),
		);
	}

	create(
		who: Who,
		schedule: Schedule,
		more: { session?: SessionId; text?: string; asker?: PagePerson; call?: string } = {},
	): Promise<Automation> {
		const { session = this.session, text = "Look again.", asker, call = uuidv7() } = more;
		return this.list(who, (list, ctx) =>
			list.create(
				{ session, name: "Check", text, schedule, call, ...(asker === undefined ? {} : { asker: asker.person }) },
				ctx,
			),
		);
	}

	/** A bar for the session that shows from 40% on, whose context is `percent` full now. */
	bar(percent: number): Promise<Automation> {
		return this.asServer(async (ctx) => {
			const store = await ctx.get(AutomationsStore, {});
			const list = (await listFor(this.session, true, ctx))!;
			const by = { kind: "plugin", name: "Ultimate", for: null } as const;
			const schedule = { kind: "context", above: 40 } as const;
			const made = { list, key: "bar", session: this.session, sessionName: "Errands", name: "Nudge", text: "x" };
			const automation = await store.ensure({ ...made, schedule, bar: true, by }, ctx);
			const fullness = { tokens: percent, window: 100, compactsAt: 80, askedAt: null };
			await store.measured({ session: this.session, fullness }, ctx);
			return automation!;
		});
	}

	/** The session's bar as `who` gets it, once it is there or gone; refused as they are. */
	barFor(who: Who, there: boolean) {
		return this.as(who, async (ctx) => {
			const { shown } = await ctx.get(Nudge, { session: this.session });
			return until(shown, (now) => (now !== null) === there, within("the bar", ctx));
		});
	}

	press(who: Who, automation: AutomationId, button: "improve" | "compact" | "later"): Promise<unknown> {
		return this.as(who, async (ctx) =>
			(await ctx.get(Nudge, { session: this.session })).press({ automation, button }, ctx),
		);
	}

	/** Who typed what in the session, once there are `count` messages. */
	sentBy(count: number): Promise<[string, string][]> {
		return this.asServer(async (ctx) => {
			const at = { session: this.session, conversation: ROOT_MAIN };
			const feed = withTicks(await ctx.get(AgentConversation, at), "read")!;
			const view = await until(feed.view, (now) => typedIn(now).length >= count, within("the messages", ctx));
			return typedIn(view);
		});
	}

	/** What `who` sees in the list, through the place they have a role at. */
	seen(who: Who, place: WorkspaceId = typeof who === "string" ? who : this.project): Promise<readonly Shown[]> {
		return this.as(who, async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: place, kind: ScheduleKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the list", ctx))).rows;
			const held = await ctx.get(ScheduleKind.contract, { workspace: place, thing: idOf(ScheduleKind, row!)! });
			return until(withTicks(held, "read")!.automations, () => true, within("the automations", ctx));
		});
	}

	/** Waits until the automation is as `done` wants it. */
	async until(automation: AutomationId, what: string, done: (now: Automation) => boolean): Promise<Automation> {
		return this.asServer(async (ctx) => {
			const thing = (await listFor(this.session, false, ctx))!;
			const held = await ctx.get(ScheduleKind.contract, { workspace: this.project, thing });
			const find = (rows: readonly Automation[]) => rows.find((row) => row.automation === automation);
			const rows = await until(
				withTicks(held, "read")!.automations,
				(now) => {
					const found = find(now);
					return found !== undefined && done(found);
				},
				within(what, ctx),
			);
			return find(rows)!;
		});
	}

	/** What the page gets of the session's first `count` fired messages. */
	firedData(count: number): Promise<FiredData[]> {
		return this.asServer(async (ctx) => {
			const at = { session: this.session, conversation: ROOT_MAIN };
			const feed = withTicks(await ctx.get(AgentConversation, at), "read")!;
			const view = await until(feed.view, (now) => firedIn(now).length >= count, within("the news", ctx));
			return entriesOf(view).flatMap((entry) =>
				entry.kind === Fired.kind ? [drawnInput(entry)?.data as unknown as FiredData] : [],
			);
		});
	}

	/** Waits until `session` has `count` fired messages; their request texts, oldest first. */
	fired(count: number, session = this.session): Promise<string[]> {
		return this.asServer(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
			const view = await until(
				feed.view,
				(now) => firedIn(now).length >= count,
				within(`${count} fired messages`, ctx),
			);
			return firedIn(view);
		});
	}
}

const hold = (ctx: Ctx<PiRoamPrincipal>, workspace: WorkspaceId, thing: ScheduleId) =>
	ctx.get(ScheduleKind.contract, { workspace, thing });
const writeOf = (held: Awaited<ReturnType<typeof hold>>) => withTicks(held, "write");
type List = NonNullable<ReturnType<typeof writeOf>>;
const readOf = (held: Awaited<ReturnType<typeof hold>>) => withTicks(held, "read");
type Reads = NonNullable<ReturnType<typeof readOf>>;

// The feed sends Durable's shapes as `unknown()`.
const entriesOf = (view: unknown) => (view as ConversationView | null)?.entries ?? [];
const firedIn = (view: unknown) =>
	entriesOf(view).flatMap(({ kind, model }) => (kind === Fired.kind ? [JSON.stringify(model)] : []));
const typedIn = (view: unknown) =>
	entriesOf(view).flatMap((entry): [string, string][] => {
		const author = inputAuthor(entry);
		const message = entry.model?.[0];
		if (author?.kind !== "person" || message?.role !== "user" || typeof message.content === "string") return [];
		const words = saidParts(message.content, entry).map((part) => (part.type === "text" ? part.text : ""));
		return [[author.person, words.join("").trim()]];
	});
