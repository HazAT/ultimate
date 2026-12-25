// The tests' world: crew's, with @ultimate and its goals, people in each role, and a clock the test moves.
import { mock } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { Automations } from "../../automations/contract.server.ts";
import { answered, World as CrewWorld } from "../../crew/test/world.ts";
import { Threads } from "../../threads/contract.ts";
import {
	type Board,
	type Goal,
	type GoalId,
	GoalsKind,
	News,
	type Press,
	type Start,
	type Step,
	type Waits,
} from "../contract.ts";
import { GoalsStore } from "../store.ts";

type RoamCtx = Ctx<PiRoamPrincipal>;
export type Who = PagePerson | SessionId;

export class World extends CrewWorld {
	ultimateSession!: SessionId;

	override async use(server: TestServer): Promise<void> {
		await super.use(server);
		this.ultimateSession = await this.ultimate();
		await this.answers(["Working on it."]);
		// Its worker makes the goals as it wakes.
		await this.say(this.ultimateSession, "Hi");
		await this.goals();
	}

	override async close(): Promise<void> {
		mock.timers.reset();
		await super.close();
	}

	async answers(script: string[]): Promise<void> {
		await this.setModel(this.ultimateSession, await this.model(script));
	}

	member(name: string, role: "viewer" | "participant" | "editor", place: WorkspaceId = this.project) {
		return person(this.server, { name, in: [place], role }, context);
	}

	setRole(who: PagePerson, role: "viewer" | "participant" | "none", place: WorkspaceId = this.project) {
		return this.as(this.owner, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: place }), "share")!;
			await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
		});
	}

	async archive(archived: boolean): Promise<void> {
		await this.as(this.owner, async (ctx) => {
			const move = withTicks(await ctx.get(Workspace, { workspace: this.project }), "move")!;
			await move.archiveWorkspace({ workspace: this.ultimateSession, archived }, ctx);
		});
	}

	as<T>(who: Who, fn: (ctx: RoamCtx) => Promise<T>): Promise<T> {
		const principal: PiRoamPrincipal = typeof who === "string" ? { kind: "worker", session: who } : who;
		return this.server.host.root(fn, context, { principal });
	}

	/** Runs `fn` on the goals as `who` holds them, seen from `place`. */
	async held<T>(
		who: Who,
		fn: (held: Held, ctx: RoamCtx) => Promise<T>,
		place: WorkspaceId = typeof who === "string" ? who : this.project,
	): Promise<T> {
		const thing = await this.goals();
		return this.as(who, async (ctx) => fn(await hold(ctx, place, thing), ctx));
	}

	goals() {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: this.project, kind: GoalsKind.name, from: "here" });
			const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the goals", ctx));
			return idOf(GoalsKind, rows[0]!)!;
		});
	}

	begin(who: Who, more: Partial<Start> = {}, place?: WorkspaceId): Promise<Goal> {
		const start = { text: "Ship it", criteria: [], handsOff: false, proposed: false, call: uuidv7(), ...more };
		return this.held(who, async (held, ctx) => (withTicks(held, "write") ?? none()).start(start, ctx), place);
	}

	press(who: Who, goal: GoalId, press: Press): Promise<Goal> {
		return this.held(who, async (held, ctx) => (withTicks(held, "write") ?? none()).press({ goal, press }, ctx));
	}

	step(step: Step, who: Who = this.ultimateSession): Promise<Goal> {
		return this.held(who, async (held, ctx) => (withTicks(held, "work") ?? none()).step(step, ctx));
	}

	/** The board `who` sees once `done` holds for it. */
	board(who: Who, done: (board: Board) => boolean = () => true, place?: WorkspaceId): Promise<Board> {
		return this.held(
			who,
			async (held, ctx) => until(withTicks(held, "read")!.board, done, within("the board", ctx)),
			place,
		);
	}

	/** Whom the open goal waits for, as `who` is told; `undefined` for an agent. */
	waits(who: Who, place?: WorkspaceId): Promise<Waits | undefined> {
		return this.held(
			who,
			async (held, ctx) => {
				const read = withTicks(held, "read");
				return read && until(read.waits, () => true, within("whom it waits for", ctx));
			},
			place,
		);
	}

	desk(agent: SessionId) {
		return this.held(agent, async (held, ctx) =>
			until(withTicks(held, "work")!.desk, () => true, within("the desk", ctx)),
		);
	}

	/** The owner's thread from @ultimate's newest answer. */
	async thread(): Promise<ConversationKey> {
		const session = this.ultimateSession;
		const entries = await this.entries(session, "an answer", answered("Working on it."));
		const answer = entries.flatMap(({ model }) => model ?? []).findLast(({ role }) => role === "assistant")!;
		const client = await this.server.client(this.owner, context);
		return client.root(async (ctx) => {
			const threads = withTicks(await ctx.get(Threads, { session }), "send")!;
			return (await threads.start({ answer: answer.timestamp as never }, ctx)).conversation;
		}, context);
	}

	async sayIn(conversation: ConversationKey, text: string): Promise<void> {
		await (await this.server.client(this.owner, context)).root(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: this.ultimateSession, conversation });
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		}, context);
	}

	/** The newest goal once `done` holds for it. */
	async goal(done: (goal: Goal) => boolean): Promise<Goal> {
		const board = await this.board(this.owner, (now) => now?.goals[0] !== undefined && done(now.goals[0]));
		return board!.goals[0]!;
	}

	look(): Promise<unknown> {
		return this.goals().then((goals) =>
			this.asServer(async (ctx) => (await ctx.get(GoalsStore, {})).look({ goals }, ctx)),
		);
	}

	/** The goal's reminder once `done` holds for it; `null`: none. */
	async reminder(goal: GoalId, done: (now: Reminder) => boolean): Promise<Reminder> {
		const kept = { plugin: "ultimate.goals", key: goal };
		for (const end = performance.now() + 20_000; ; ) {
			const now = await this.asServer(async (ctx) => (await ctx.get(Automations, {})).read(kept, ctx));
			if (done(now)) return now;
			if (performance.now() > end) throw new Error(`the reminder stays ${JSON.stringify(now)}`);
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	/** @ultimate's inputs of the goals or their reminder, once there are `count`: who sent each, and its text. */
	async told(count: number, kind: string = News.kind): Promise<{ author: string; text: string }[]> {
		const of = (entries: readonly EntryRecord[]) => entries.filter((entry) => entry.kind === kind);
		const entries = await this.entries(this.ultimateSession, `${count} of ${kind}`, (now) => of(now).length >= count);
		return of(entries).map((entry) => {
			const author = inputAuthor(entry)!;
			return { author: `${author.kind} ${author.name}`, text: JSON.stringify(entry.model) };
		});
	}
}

type Reminder = Awaited<ReturnType<Awaited<ReturnType<typeof automations>>["read"]>>;
const automations = (ctx: RoamCtx) => ctx.get(Automations, {});
const hold = (ctx: RoamCtx, workspace: WorkspaceId, thing: Awaited<ReturnType<World["goals"]>>) =>
	ctx.get(GoalsKind.contract, { workspace, thing });
type Held = Awaited<ReturnType<typeof hold>>;
const none = (): never => {
	throw new Error("no such tick here");
};
