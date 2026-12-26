// Telling a session something from server code: an input that wakes it, under a stable id, so one sent again is placed
// once.
import {
	type Ctx,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
	type PluginName,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";

/**
 * An input for `session`'s main conversation, or for `conversation` (the main one again once that is gone); `id`
 * identifies it among its plugin's.
 */
export type Report = {
	readonly session: SessionId;
	readonly conversation?: ConversationKey;
	readonly id: string;
	readonly text: string;
	/** Draws it as the plugin's own entry. */
	readonly entry?: { readonly kind: string; readonly data: JsonValue };
	/** Whether it joins a run under way or waits for its end (when left out). */
	readonly whenBusy?: "steer" | "followUp";
	/** For an archived session: given up (when left out), or kept until it is restored. */
	readonly archived?: "drop" | "wait";
};

/** Who speaks: the plugin; a person only for what they did in their own signed-in call, a session's agent for what it said itself. */
type From =
	| { readonly plugin: PluginName; readonly name: string }
	| Extract<InputAuthor, { readonly kind: "person" | "agent" }>;

/**
 * Sends `report` as `from` until its session has it; given up once that session is deleted, or archived (see `Report`).
 * `once` tries it a single time, refusing a conversation that isn't there as "invalid"; left out: an input that wakes.
 */
export function deliver(
	report: Report,
	from: From,
	ctx: Ctx<PiRoamPrincipal>,
	once = (one: Report, at: Ctx<PiRoamPrincipal>) => send(one, from, at),
): Promise<void> {
	const { session, archived = "drop" } = report;
	return untilDone(
		`${"plugin" in from ? from.plugin : from.name}: telling session ${session}`,
		async () => {
			const things = await ctx.get(Things, {});
			const [found] = await things.archivedOf({ workspaces: [session] }, ctx);
			if (found === undefined || (found.archived && archived === "drop")) return true;
			if (found.archived) return false;
			try {
				await once(report, ctx);
			} catch (error) {
				// How a session refuses a conversation it doesn't have.
				if (report.conversation === undefined || !isChordError(error, "invalid")) throw error;
				const { conversation: _, ...main } = report;
				await once(main, ctx);
			}
			return true;
		},
		ctx,
	);
}

/** Sends `report` once; a failure may hide that it arrived. */
export async function send(
	{ session, id, whenBusy = "followUp", archived: _, ...input }: Report,
	from: From,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const control = await ctx.get(SessionControl, { session });
	const author: InputAuthor = "plugin" in from ? { kind: "plugin", ...from } : from;
	await control.send({ ...input, author, requestId: id, whenBusy }, ctx);
}

/** Calls `attempt` until it answers true, waiting 1 s, doubling to 60 s; a failure is reported as `what`. */
export async function untilDone(
	what: string,
	attempt: () => Promise<boolean>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	for (let delay = 1_000; ; delay = Math.min(delay * 2, 60_000)) {
		try {
			if (await attempt()) return;
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			reportError(`${what}; tried again`, error, ctx);
		}
		await sleep(delay, ctx);
	}
}
