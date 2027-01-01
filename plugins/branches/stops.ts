// A branch that stopped: its session works no more and has nothing to land. Notices it and asks the owners about it. Its
// starter hears once (`store-stops.ts`); an owner is asked in the Inbox, where a yes has it go on and a no leaves it. One whose
// last answer was to a person who wrote in its chat waits for that person: nobody else hears of it, and it shows as resting.
import {
	arr,
	CompactionEntry,
	type Ctx,
	EpochMs,
	epochNow,
	isChordError,
	json,
	nul,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	type RequestId,
	ResetEntry,
	reportError,
	type SessionId,
	type Static,
	sleep,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, type RunState, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { AnswerEntry } from "../ask/contract.ts";
import { agentsOf } from "../shared/agents.ts";
import { ignoring, unlessEnded } from "../shared/errors.ts";
import { asksPeople } from "../shared/questions.ts";
import { ThreadNote } from "../threads/contract.ts";
import {
	type AskedOwner,
	type Asking,
	askOwners,
	type Bell,
	type Host,
	isLive,
	line,
	nameOf,
	type Outcomes,
	plain,
	raise,
	settledOf,
	takeBack,
	underLock,
} from "./asking.ts";
import type { Fallback, Moved, Wakes } from "./contract.server.ts";
import type { BranchId, Stopped } from "./contract.ts";
import { NoteEntry } from "./news.ts";
import { isOwner } from "./owners.ts";
import { StoppedRequest, type StoppedRequestInput } from "./request.ts";

/** How often the sessions of branches at work are looked at: a read of the server's memory. */
const LOOK = 2_000;
/** How long a session has to rest before a turn it ended, or a person's Stop, counts: somebody may be writing. */
const QUIET = 60_000;
/** How long whoever started it has for a branch that only ended its turn, before an owner is asked and the sidebar calls it stuck. */
const PATIENCE = 10 * 60_000;
/** How many entries one read answers, on the way back to the newest input. */
const PAGE = 50;
/** The most of a failure's own text an owner is shown. */
const DETAIL = 600;

const STOP = {
	kind: oneOf("failed", "aborted", "idle"),
	/** In words that quote nothing of the session: everyone who sees the branch gets them. */
	reason: str(),
	/** What the failure itself says, which may quote the session: for the owners asked, nobody else. */
	detail: str(),
	/** When it stopped; after a talk with a person, when its starter heard of it. */
	at: EpochMs,
	/** The time of the main conversation's newest entry then: a later one means that it went on since. */
	active: EpochMs,
	/** Whether owners are asked: once it lasted, now, or not (any more). */
	inbox: oneOf("later", "open", "no"),
	requests: arr(obj({ owner: PersonId, request: str<RequestId>() })),
};
const StopV1 = obj(STOP);
const NEVER = 0 as EpochMs;
export const StopColumnV1 = json(union([StopV1, nul()]), { version: 1 });

/** Version 2: what its starter hears, and when it spoke last. */
export const Stop = obj({
	...STOP,
	/** Whether its starter hears of it: told already, or not at all; "later": never, as it waits for a person who talks with it. */
	starter: oneOf("later", "told", "no"),
	/** When it spoke last, where it only ended its turn: the same stop still, once a summary came after it. 0: not known. */
	answered: EpochMs,
});
export type Stop = Static<typeof Stop>;
export const StopColumn = json(union([Stop, nul()]), {
	version: 2, // `starter` and `answered`
	// Told then, or kept quiet by the rule of then: old news either way.
	migrate: (old) =>
		old === null ? null : { ...(old as Static<typeof StopV1>), starter: "no" as const, answered: NEVER },
});

/** A branch at work, or refused by the lander: its session is to do the next step. */
export type AtWork = {
	readonly branch: BranchId;
	readonly session: SessionId;
	readonly state: "working" | "failed";
	/** Whether it has a worktree, and so something to submit. */
	readonly isolated: boolean;
	/** Whether it said that it waits for a branch, or one it started itself is starting or landing: it hears of that. */
	readonly waits: boolean;
	/** The sessions of those it started that work, or whose stop it is yet to hear of: it waits for them unless archived. */
	readonly waitsFor: readonly SessionId[];
	/** The session of the branch it said it waits for, empty before that has one; `null`: it waits for none. */
	readonly awaited: SessionId | null;
	/** When the lander refused it last; 0: never. */
	readonly refusedAt: number;
	/** `undefined`: stored before version 4, and not looked at since. */
	readonly stop: Stop | null | undefined;
};

type WatchRows = {
	/** What other plugins know to wake a session (`WakesLater`). */
	wakes(): readonly Wakes[];
	/** What moves a session whose model isn't available to another (`Fallbacks`). */
	fallbacks(): readonly Fallback[];
	/** It was moved to another model and told to go on, after its run that ended at `active`: its starter hears. */
	moved(branch: BranchId, moved: Moved, active: EpochMs, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	atWork(ctx: Ctx<PiRoamPrincipal>): Promise<readonly AtWork[]>;
	/** Ends the waits for branches that are over, also those at work whose session is `archived`; who waited hears. */
	endWaits(archived: ReadonlySet<SessionId>, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** It stopped: its starter hears where `stop` says "told". Nothing once the branch moved on. */
	stopped(branch: BranchId, stop: Stop, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** It works again, or waits for something that does. */
	went(branch: BranchId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Nobody took care of it meanwhile. */
	ask(branch: BranchId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Concluded branches whose worktree is kept, each with its session and since when it is kept. */
	kept(ctx: Ctx<PiRoamPrincipal>): Promise<readonly Kept[]>;
	/** A kept one works again: it is at work as before it was concluded. Nothing once it moved on. */
	resumed(branch: BranchId, since: EpochMs, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** A concluded branch whose worktree is kept: its session may work again. */
export type Kept = { readonly branch: BranchId; readonly session: SessionId; readonly since: EpochMs };

type Resting = Map<BranchId, { readonly as: string; at: number }>;
/** When each branch was moved to another model, until its next run is seen. */
type Moving = Map<BranchId, number>;
/** The main conversation of a stopped branch's session, as read when its facts were `as`. */
type Mains = Map<BranchId, { readonly as: string; readonly at: number; readonly main: Main | undefined }>;

/** Watches the sessions of the branches at work until `ctx` ends. */
export async function watchStops(rows: WatchRows, host: Host, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	/** Since when each session rests as it does. */
	const resting: Resting = new Map();
	const mains: Mains = new Map();
	const moving: Moving = new Map();
	while (!ctx.abortSignal?.aborted) {
		try {
			// In a scope of its own: what a look holds is let go with it, not when the watch ends.
			await host.root((as) => look(rows, resting, mains, moving, host, as), ctx);
		} catch (error) {
			if (ctx.abortSignal?.aborted) return;
			reportError("branches: looking for branches that stopped; tried again", error, ctx);
		}
		await sleep(LOOK, ctx).catch(unlessEnded(ctx));
	}
}

async function look(
	rows: WatchRows,
	resting: Resting,
	mains: Mains,
	moving: Moving,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const atWork = await rows.atWork(ctx);
	const kept = await rows.kept(ctx);
	const ids = new Set(atWork.map(({ branch }) => branch));
	for (const branch of resting.keys()) if (!ids.has(branch)) resting.delete(branch);
	for (const branch of mains.keys()) if (!ids.has(branch)) mains.delete(branch);
	for (const branch of moving.keys()) if (!ids.has(branch)) moving.delete(branch);
	if (atWork.length === 0 && kept.length === 0) return;
	const things = await ctx.get(Things, {});
	const awaited = atWork.flatMap(({ awaited }) => awaited ?? []);
	if (awaited.length > 0) {
		const known = await things.archivedOf({ workspaces: awaited.filter((session) => session !== "") }, ctx);
		const archived = known.filter((each) => each.archived).map(({ workspace }) => workspace as SessionId);
		await rows.endWaits(new Set(archived), ctx);
	}
	const facts = await things.factsOf({ rows: [...atWork, ...kept].map(({ session }) => session) }, ctx);
	// It is kept only once its session was idle: a run now, or an answer since, is new work. A short run may come and go
	// between two looks; a busy summary may lag, so its own worker confirms it.
	for (const { branch, session, since } of kept) {
		const summary = facts.find((fact) => (fact.row as string) === session)?.summary as SessionSummary | undefined;
		if (summary === undefined) continue;
		if (summary.answeredAt > since || (summary.run === "busy" && (await mainOf(session, ctx))?.run.kind === "busy"))
			await rows.resumed(branch, since, ctx);
	}
	const live = new Set(facts.map(({ row }) => row as string));
	for (const each of atWork) {
		const row = { ...each, waits: each.waits || each.waitsFor.some((session) => live.has(session)) };
		// An archived session is out of the way already, by whoever archived it.
		const seen = facts.find((fact) => (fact.row as string) === row.session);
		const summary = (seen?.summary ?? null) as SessionSummary | null;
		if (seen === undefined || summary === null) continue;
		try {
			await lookAt(row, summary, seen.touchedAt, rows, resting, mains, moving, host, ctx);
		} catch (error) {
			// One that can't be read holds up no other.
			if (ctx.abortSignal?.aborted) throw error;
			reportError(`branches: looking at session ${row.session}; tried again`, error, ctx);
		}
	}
}

async function lookAt(
	row: AtWork,
	summary: SessionSummary,
	touchedAt: EpochMs,
	rows: WatchRows,
	resting: Resting,
	mains: Mains,
	moving: Moving,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { branch, session, stop } = row;
	if (summary.run === "busy") {
		resting.delete(branch);
		moving.delete(branch);
		if (stop !== null) await rows.went(branch, ctx);
		return;
	}
	// A subagent's report wakes the main conversation; a thread at work says nothing about it.
	if (summary.busy > 0) return;
	const now = Date.now();
	const failed = summary.run === "failed" && summary.reason !== "reset";
	if (stop) {
		const facts = `${summary.run}:${summary.answeredAt}:${touchedAt}`;
		const main = await stoppedMain(branch, session, facts, mains, ctx);
		if (main === undefined || main.run.kind === "busy") return;
		// A worker that starts again reports the time of its newest entry alone: none, if that is a question's card.
		if (main.lastActivityAt <= stop.active) {
			// Left by an owner, or by whoever knows of it: it stays so. One that talks with a person waits for them.
			const talks = stop.starter === "later";
			if (stop.kind !== "idle" || (stop.inbox === "no" && !talks)) return;
			// A branch it started works again, and wakes it; or its landing was refused, which a talk once covered: looked at anew.
			if (row.waits || (talks && row.state !== "working")) await rows.went(branch, ctx);
			else if (stop.inbox === "later" && now - stop.at >= PATIENCE) await rows.ask(branch, ctx);
			return;
		}
		// It went on and ended again between two looks. A new failure takes the old one's place below.
		if (!failed) await rows.went(branch, ctx);
	}
	const as = `${summary.run}:${touchedAt}`;
	let rest = resting.get(branch);
	if (rest?.as !== as) {
		rest = { as, at: now };
		resting.set(branch, rest);
	}
	if (!failed && now - rest.at < QUIET) return;
	// One said to wait does so also where a person stopped its run.
	const awaits = !failed && row.awaited !== null;
	if (awaits || (summary.run === "idle" && (row.waits || (await waits(session, rows.wakes(), host, ctx))))) {
		rest.at = now;
		return;
	}
	const main = await mainOf(session, ctx);
	if (main === undefined || main.run.kind === "busy") return;
	// The refusal is still on its way to the session, and wakes it.
	if (main.lastActivityAt < row.refusedAt && now - row.refusedAt < QUIET) return;
	if (main.run.kind === "failed" && main.run.reason === "no_model") {
		// Told to go on: its next run may take a look or two to show.
		const since = moving.get(branch);
		if (since !== undefined && now - since < QUIET) return;
		moving.delete(branch);
		const moved = await movedOn(session, main.lastActivityAt, rows.fallbacks(), ctx);
		if (moved !== undefined) {
			moving.set(branch, now);
			return rows.moved(branch, moved, main.lastActivityAt, ctx);
		}
	}
	const how = told(main.run, row);
	const talk = how.kind === "idle" ? await lastTalk(session, ctx) : undefined;
	const since = { at: epochNow(), active: main.lastActivityAt, answered: talk?.at ?? NEVER };
	const found = { ...how, ...since, requests: [] };
	// What stopped before version 4 is old news.
	if (stop === undefined) return rows.stopped(branch, { ...found, inbox: "no", starter: "no" }, ctx);
	// Whoever talks with a branch sees that it waits for them: nobody else is asked or told. Not where the lander refused it:
	// that is its starter's to settle.
	if (talk?.person && row.state === "working")
		return rows.stopped(branch, { ...found, inbox: "no", starter: "later" }, ctx);
	if (talk?.person) return rows.stopped(branch, { ...found, inbox: "no", starter: "told" }, ctx);
	await rows.stopped(branch, { ...found, starter: "told" }, ctx);
}

/** The words for Pi Roam's code of why a run failed; it gives the detail apart. */
const CODES: Readonly<Record<string, string>> = {
	model_error: "the model answered with an error",
	no_model: "its model isn't available",
	interrupted: "it was cut off",
	restart_limit: "it was cut off by restarts again and again",
	turn_limit: "it took more steps than allowed",
};

function told(run: RunState, { isolated, state }: AtWork): Pick<Stop, "kind" | "reason" | "detail" | "inbox"> {
	if (run.kind === "failed" && run.reason !== "reset") {
		const why = CODES[run.reason] ?? run.reason.replaceAll("_", " ");
		const detail = plain((run.detail ?? "").slice(0, DETAIL));
		return { kind: "failed", reason: `its run failed: ${line(why)}`, detail, inbox: "open" };
	}
	// Whoever stopped it knows, and may want it so.
	if (run.kind !== "idle") return { kind: "aborted", reason: "its run was stopped by hand", detail: "", inbox: "no" };
	const undone = !isolated ? "concluding" : state === "failed" ? "submitting again" : "submitting";
	return { kind: "idle", reason: `it ended its turn without ${undone}`, detail: "", inbox: "later" };
}

/** Where one of `fallbacks` moved `session` to another model: the first that has one. */
async function movedOn(session: SessionId, active: number, fallbacks: readonly Fallback[], ctx: Ctx<PiRoamPrincipal>) {
	for (const each of fallbacks) {
		const moved = await each(session, active, ctx);
		if (moved !== undefined) return moved;
	}
	return undefined;
}

/** Whether something is under way that wakes `session` again: a question to a person, or what another plugin says does. */
async function waits(
	session: SessionId,
	wakes: readonly Wakes[],
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	if (await asksPeople(session, host, ctx, StoppedRequest.name)) return true;
	for (const each of wakes)
		try {
			if (await each(session, ctx)) return true;
		} catch (error) {
			// Its plugin doesn't run now, so nothing of it wakes anybody.
			if (ctx.abortSignal?.aborted || !isAway(error)) throw error;
		}
	return false;
}

/**
 * Whether `session`, whose branch is at work and hears of no branch, rests once its main conversation's run ends: no
 * question to a person, nothing another plugin knows to wake it, no helper at work, and no person spoke to it last.
 */
export async function rests(
	session: SessionId,
	wakes: readonly Wakes[],
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	if (await waits(session, wakes, host, ctx)) return false;
	const [fact] = await (await ctx.get(Things, {})).factsOf({ rows: [session] }, ctx);
	// Its main conversation is busy with the run that asks; another one busy is a helper, whose report wakes it.
	if (((fact?.summary as SessionSummary | undefined)?.busy ?? 0) > 1) return false;
	return (await lastTalk(session, ctx))?.person !== true;
}

const isAway = (error: unknown) => isChordError(error, "unavailable") || isChordError(error, "not_ready");

/** Whom `session`, whose run ended, spoke to last, and when (`talkIn`). */
async function lastTalk(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<Talk | undefined> {
	const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
	const newestFirst: EntryRecord[] = [];
	for (let before = {}; ; ) {
		const page = await feed.entries({ ...before, limit: PAGE }, ctx);
		const entries = page.items as EntryRecord[];
		newestFirst.push(...entries.toReversed());
		const talk = talkIn(newestFirst);
		const oldest = entries[0]?.id;
		if (talk !== undefined || !page.more || oldest === undefined) return talk;
		before = { maxEntry: oldest - 1 };
	}
}

const BESIDES: ReadonlySet<string> = new Set([
	CompactionEntry.kind,
	ResetEntry.kind,
	NoteEntry.kind,
	ThreadNote.kind,
	// Of `ultimate.crew`, which this plugin may not import: what another agent answered somebody here.
	"ultimate.crew.heard",
]);

type Talk = { readonly person: boolean; readonly at: EpochMs };

/**
 * Whether the newest input among `newestFirst` is a person's, and when the conversation spoke last; `undefined`: no input
 * among them. What people say to each other there, Pi Roam's summaries, a handoff's note, a branch's and a thread's are neither.
 */
function talkIn(newestFirst: readonly EntryRecord[]): Talk | undefined {
	let at: number | undefined;
	for (const entry of newestFirst) {
		const message = entry.model?.[0];
		if (message === undefined || BESIDES.has(entry.kind)) continue;
		at ??= message.timestamp;
		// An answer to its question is none of a talk: it may come from the Inbox.
		const person = inputAuthor(entry)?.kind === "person" && entry.kind !== AnswerEntry.kind;
		if (message.role === "user") return { person, at: at as EpochMs };
	}
	return undefined;
}

type Main = NonNullable<Awaited<ReturnType<typeof mainOf>>>;

/**
 * `mainOf` for a branch that stopped: read again only once its session's facts moved, or a while has gone by, as an entry of
 * a run may come without them.
 */
async function stoppedMain(
	branch: BranchId,
	session: SessionId,
	as: string,
	mains: Mains,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Main | undefined> {
	const now = Date.now();
	const kept = mains.get(branch);
	if (kept?.as === as && now - kept.at < QUIET) return kept.main;
	const main = await mainOf(session, ctx);
	mains.set(branch, { as, at: now, main });
	return main;
}

/** `session`'s main conversation as its worker reported it last. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const agent = await agentsOf(session, ctx);
	if (agent === undefined) return undefined;
	const listed = await agent.conversations.watch(ctx);
	await listed.stop();
	const main = agent.main.value;
	return listed.value.rows.find(({ conversation }) => conversation === main);
}

/** What readers of a branch are told of its stop: none while it waits for a person who talks with it. */
export const stoppedOf = (stop: Stop | null | undefined): Stopped | null =>
	stop && stop.starter !== "later" ? { kind: stop.kind, reason: stop.reason, at: stop.at } : null;

/** A stop owners are asked about, as stored now. */
export type AskedStop = {
	readonly session: SessionId;
	readonly title: string;
	readonly startedBy: SessionId;
	readonly askedBy: string;
	readonly stop: Stop;
};

/** What asking about a stop reads and writes; the writes, each one commit, change nothing once it is another's or over. */
type StopRows = {
	look(ctx: Ctx<PiRoamPrincipal>): Promise<AskedStop | undefined>;
	asked(active: EpochMs, requests: readonly AskedOwner[], ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Nobody is asked any more: with `by`, the owner who wants it to go on, its session hears that. */
	settled(active: EpochMs, by: string | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** Asks the owners about the stop of `session`'s branch until it is over or one of them decided. */
export function askAboutStop(
	rows: StopRows,
	bell: Bell,
	session: SessionId,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const tidy = async (at: Ctx<PiRoamPrincipal>) => {
		const counting = (await rows.look(at))?.stop.requests ?? [];
		await takeBack(
			StoppedRequest.name,
			counting.map(({ request }) => request),
			session,
			host,
			at,
		);
	};
	const asking: Asking<AskedStop> = {
		look: (at) => rows.look(at),
		requestsOf: ({ stop }) => stop.requests,
		step: (asked, owners, outcomes, at) => step(asked, rows, owners, outcomes, tidy, host, at),
		tidy,
	};
	return askOwners("a branch that stopped", asking, bell, session, host, ctx);
}

async function step(
	{ session, title, startedBy, askedBy, stop }: AskedStop,
	rows: StopRows,
	owners: readonly PersonId[],
	outcomes: Outcomes,
	tidy: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const { active, requests } = stop;
	const counts = requests.filter(({ owner }) => owners.includes(owner));
	if (counts.length < requests.length) {
		await rows.asked(active, counts, ctx);
		await underLock(session, ctx, () => tidy(ctx));
		return true;
	}
	const missing = owners.filter((owner) => !counts.some((one) => one.owner === owner));
	if (missing.length > 0) {
		// A session that is gone has none; any other failure is tried again, not taken for that.
		const main = (await agentsOf(session, ctx).catch(ignoring((error) => isChordError(error, "gone"))))?.main.value;
		if (!main || !(await isLive(session, ctx))) {
			await rows.settled(active, undefined, ctx);
			return true;
		}
		const input: StoppedRequestInput = {
			title: line(title),
			session,
			kind: stop.kind,
			reason: stop.reason,
			detail: stop.detail,
			startedIn: line(await nameOf(startedBy, ctx)),
			askedBy: line(askedBy),
		};
		await underLock(session, ctx, async () => {
			// Those an earlier try raised and could not store.
			await tidy(ctx);
			const at = { session, conversation: main, toolCall: `stopped:${active}` };
			const ask = { type: StoppedRequest.name, input: input as never, why: sentence(stop.reason) };
			const raised: AskedOwner[] = [];
			for (const owner of missing) raised.push({ owner, request: await raise(at, owner, ask, host, ctx) });
			await rows.asked(active, [...counts, ...raised], ctx);
		});
		return true;
	}
	const settled = settledOf(counts, outcomes);
	for (const { owner, outcome } of settled) {
		if (outcome.kind !== "resolved" && outcome.kind !== "declined") continue;
		if (!(await isOwner(owner, ctx))) continue;
		const by =
			outcome.kind === "resolved" ? (outcome.answers.find(({ person }) => person === owner)?.name ?? "") : undefined;
		await rows.settled(active, by, ctx);
		return true;
	}
	// Archived with its session, or a week without an answer.
	if (counts.length > 0 && settled.length === counts.length) {
		await rows.settled(active, undefined, ctx);
		return true;
	}
	return false;
}

const sentence = (reason: string) => `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
