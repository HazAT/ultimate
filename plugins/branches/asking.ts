// Asking the owners something about a branch, as a job of its own, so that nothing else waits for a person: one request
// per owner, since Pi Roam gives requests by rung and not by the owner flag. What was asked and answered is read from
// the store and from Pi Roam's requests each time round, so a run after a crash goes on from there.
import { randomInt } from "node:crypto";
import {
	awaitWithContext,
	type Ctx,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type RequestId,
	reportError,
	type SessionId,
	SessionRequests,
	SessionRequestWrites,
	sleep,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { processLock, RequestOutcomeOf, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { followEach } from "../shared/follow-each.ts";
import { OwnersNow } from "./owners.ts";
import { branchesPlugin } from "./plugin.ts";

export type Host = ServerRuntime["host"];
export type Outcome = Reference<typeof RequestOutcomeOf>["outcome"]["value"];
/** How each request followed stands; `undefined`: not known yet. */
export type Outcomes = ReadonlyMap<RequestId, Outcome | undefined>;
/** An open question to one owner. */
export type AskedOwner = { readonly owner: PersonId; readonly request: RequestId };

/** A change to wait for: `next` settles at the first `ring` after it was asked for. */
export type Bell = { next(): Promise<void>; ring(): void };
export function newBell(): Bell {
	let waiting = Promise.withResolvers<void>();
	return {
		next: () => waiting.promise,
		ring: () => {
			waiting.resolve();
			waiting = Promise.withResolvers();
		},
	};
}

/** One question to the owners. */
export type Asking<W> = {
	/** What it is about, as stored now; nothing any more: `undefined`. */
	look(ctx: Ctx<PiRoamPrincipal>): Promise<W | undefined>;
	requestsOf(waiting: W): readonly AskedOwner[];
	/** Takes the next step with `waiting`; answers whether there was one. */
	step(waiting: W, owners: readonly PersonId[], outcomes: Outcomes, ctx: Ctx<PiRoamPrincipal>): Promise<boolean>;
	/** Takes back the session's requests that don't count. */
	tidy(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** Asks the owners about something of `session`'s branch until nothing is left to ask. `bell` rings when the store changed it. */
export async function askOwners<W>(
	what: string,
	asking: Asking<W>,
	bell: Bell,
	session: SessionId,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { owners } = await ctx.get(OwnersNow, {});
	const watch = await owners.watch(ctx);
	watch.start(async () => bell.ring());
	let outcomes: Outcomes = new Map();
	const answers = followEach<RequestId, Outcome>(
		(request, context) => {
			const held = host.hold(RequestOutcomeOf, { request }, context);
			return { value: held.outcome, release: () => held.release() };
		},
		(now) => {
			outcomes = now;
			bell.ring();
		},
		ctx,
	);
	const tidy = () => underLock(session, ctx, () => asking.tidy(ctx));
	try {
		let tidied = false;
		for (let delay = 1_000; ; ) {
			const change = bell.next();
			try {
				if (!tidied) await tidy();
				tidied = true;
				const waiting = await asking.look(ctx);
				if (waiting === undefined) return await tidy();
				if (!(await asking.step(waiting, owners.value, outcomes, ctx))) {
					answers.sync(asking.requestsOf(waiting).map(({ request }) => request));
					await awaitWithContext(change, ctx);
				}
				delay = 1_000;
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				reportError(`branches: asking an owner about ${what}; tried again`, error, ctx);
				await sleep(delay, ctx);
				delay = Math.min(delay * 2, 60_000);
			}
		}
	} finally {
		answers.stop();
		await watch.stop();
	}
}

/** The answers among `outcomes` to `asked`, each with the owner it was asked of. */
export const settledOf = (asked: readonly AskedOwner[], outcomes: Outcomes) =>
	asked.flatMap(({ owner, request }) => {
		const outcome = outcomes.get(request);
		return outcome === undefined || outcome.kind === "open" ? [] : [{ owner, outcome }];
	});

/** Whether `session` is there and not archived. */
export async function isLive(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const [found] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
	return found !== undefined && !found.archived;
}

/** Runs `fn` while no other job of the branch, also one a reload cut off, raises or takes back requests. */
export async function underLock(session: SessionId, ctx: Ctx<PiRoamPrincipal>, fn: () => Promise<void>): Promise<void> {
	const lock = await processLock(`${branchesPlugin.name}:approve:${session}`, ctx);
	try {
		await fn();
	} finally {
		await lock.release();
	}
}

/** Takes back every open request `type` of `session` but `counting`, also one a crash kept from being stored. */
export async function takeBack(
	type: string,
	counting: readonly RequestId[],
	session: SessionId,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	await host.root(
		async (as) => {
			const requests = await as.get(SessionRequests, { session });
			const found: RequestId[] = [];
			for (let after: string | undefined; ; ) {
				const page = await requests.page({ closed: false, limit: 100, ...(after && { after }) }, as);
				for (const row of page.rows)
					if (row.type === type && !counting.includes(row.request)) found.push(row.request);
				after = page.next;
				if (after === undefined) break;
			}
			if (found.length === 0) return;
			const writes = await as.get(SessionRequestWrites, { session });
			for (const request of found)
				await writes.withdraw({ request }, as).catch((error) => {
					// Gone with its session, or expired this moment.
					if (!isChordError(error, "forbidden") && !isChordError(error, "invalid")) throw error;
				});
		},
		ctx,
		{ principal: { kind: "worker", session } },
	);
}

/** Asks `owner` in the name of `session`; its card shows at call `toolCall` of `conversation`. */
export function raise(
	{ session, conversation, toolCall }: { session: SessionId; conversation: string; toolCall: string },
	owner: PersonId,
	{ type, input, why }: { type: string; input: never; why: string },
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<RequestId> {
	return host.root(
		async (as) => {
			const { raise } = await as.get(SessionRequestWrites, { session });
			const origin = { conversation, toolCall };
			const { request } = await raise({ type, input, why, to: [owner], origin, invocation: newInvocation() }, as);
			return request;
		},
		ctx,
		// A request with a card in the session, which can be withdrawn, is only raised as its worker.
		{ principal: { kind: "worker", session } },
	);
}

/**
 * The key of a raise, in the only form Pi Roam takes: a Durable task's id. That task is woken once the request settles;
 * no session gets to ids this large, so nothing is. By chance, so that nobody can raise one beforehand.
 */
const newInvocation = () => String(1_000_000_000_000_000 + randomInt(2 ** 47));

const spelled = (char: string) => `\\u{${char.codePointAt(0)!.toString(16)}}`;

/** `text` with every character that shows nothing, or reorders what is shown, spelled out; in `line` breaks too. */
export const line = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, spelled);
export const plain = (text: string) =>
	text
		.split(/(\n|\t)/)
		.map((part) => (/^[\n\t]$/.test(part) ? part : line(part)))
		.join("");

/** The name of `session`; empty for one that is archived or gone. */
export async function nameOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	if (!(await isLive(session, ctx))) return "";
	return (await ctx.get(Workspace, { workspace: session })).info.value.name;
}
