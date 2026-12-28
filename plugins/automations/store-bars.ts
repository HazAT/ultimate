// The store's bars, for those that watch how full a session's context is: what a measure means, the job that sends what a
// person pressed, the one that has @ultimate compact by itself, and the methods that feed them.
import {
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	type Implementation,
	obj,
	PersonId,
	type PiRoamPrincipal,
	query,
	reportError,
	SessionId,
	sleep,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { deliver } from "../shared/deliver.ts";
import { bySelfAt, tooLateAt } from "./by-self.ts";
import { AutomationId } from "./contract.ts";
import { BySelf } from "./own.ts";
import { automationsPlugin } from "./plugin.ts";
import { REARM } from "./schedule.ts";
import type { Store } from "./store-context.ts";
import type { Fires } from "./store-fire.ts";
import { NEVER, type Row, Rows } from "./store-tables.ts";
import type { AutomationsStore } from "./stored.ts";

/** While somebody types or an agent works, whether it may compact by itself is looked at again this often. */
const BY_SELF_SLEEP = 10_000;
/** Somebody types until this long after their last key. */
const TYPING_MS = 60_000;

/** Sends what a person chose on a bar, as their message. */
const PressJob = automationsPlugin.job("press", {
	version: 1,
	args: obj({ session: SessionId, id: str(), text: str(), person: PersonId, name: str() }),
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Has @ultimate look back and compact by itself, for its newest request of `askedAt`. */
const BySelfJob = automationsPlugin.job("by-self", {
	version: 1,
	args: obj({ automation: AutomationId, askedAt: EpochMs }),
	result: obj({}),
	persist: { resume: "rerun" },
});

type Members = Implementation<typeof AutomationsStore, Ctx<PiRoamPrincipal>>;

export function serveBars({ self, rows, things, runtime, wake }: Store, { fire }: Fires) {
	const presses = self.job(PressJob, {
		run: async ({ session, id, text, ...by }, ctx) => {
			await deliver({ session, id, text }, { kind: "person", ...by }, ctx);
			return {};
		},
		finish: (outcome, tx) => {
			if (outcome.kind === "failed") tx.start(presses, outcome.args);
		},
	});

	/** When somebody typed last, by session: nobody has to know that after a restart. */
	const typedAt = new Map<SessionId, number>();
	const bySelf = self.job(BySelfJob, {
		run: async ({ automation, askedAt }, ctx) => {
			const until = tooLateAt(askedAt);
			for (; epochNow() < until; await sleep(BY_SELF_SLEEP, ctx)) {
				// Pressed, dismissed, paused, measured anew: each calls it off.
				const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
				if (row?.shown !== 1 || row.fullness?.askedAt !== askedAt) break;
				const { session } = row;
				if (epochNow() - (typedAt.get(session) ?? 0) < TYPING_MS) continue;
				try {
					const [place] = await things.archivedOf({ workspaces: [session] }, ctx);
					if (place === undefined || place.archived) break;
					const id = `${automation}:self:${askedAt}`;
					const sent = await runtime.value.host.root(
						async (root) => (await root.get(BySelf, { session })).send({ automation, id, askedAt, until }, root),
						ctx,
					);
					if (sent === "busy") continue;
					if (sent === "sent")
						await self.tx(async (tx) => {
							if ((await tx.get(rows, { automation })) !== undefined)
								tx.update(rows, { automation }, { shown: 0, nextAt: NEVER });
						}, ctx);
					break;
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					reportError("automations: compacting by itself; tried again", error, ctx);
				}
			}
			return {};
		},
		finish: (outcome, tx) => {
			if (outcome.kind === "failed") tx.start(bySelf, outcome.args, { key: outcome.args.automation });
		},
	});
	/** In `tx`: has @ultimate compact by itself for the newest request of `askedAt`, if nobody types. */
	const compactLater = (tx: Tx, automation: AutomationId, askedAt: EpochMs) =>
		void tx.start(bySelf, { automation, askedAt }, { key: automation });

	/** Looks at how full the context of `row` was last, after its line or that changed. */
	const weigh = (tx: Tx, row: Row): void => {
		const { automation, schedule, state, fullness } = row;
		if (schedule.kind !== "context" || state !== "on" || fullness === undefined) return;
		const { tokens, window } = fullness;
		const nextAt = bySelfAt(fullness) ?? NEVER;
		// Just compacted: whatever is left, people are asked again only once it has grown.
		const percent = tokens === null ? 0 : (tokens / window) * 100;
		if (percent < schedule.above) {
			// A line near the bottom has less than that below it.
			const again = Math.max(schedule.above - REARM, schedule.above / 2);
			const armed = row.armed === 1 || percent < again ? 1 : 0;
			if (armed !== row.armed || row.shown === 1)
				tx.update(rows, { automation }, { armed, shown: 0, nextAt: NEVER });
		} else if (row.armed === 1) {
			if (row.bar === 1) tx.update(rows, { automation }, { armed: 0, shown: 1, nextAt, sentAt: epochNow() });
			else fire(tx, row, { armed: 0 });
		} else if (row.shown === 1) tx.update(rows, { automation }, { nextAt });
	};

	const methods: Pick<Members, "measured" | "press" | "typing"> = {
		measured: async ({ session, fullness }, ctx) => {
			await self.tx(async (tx) => {
				const watching: Row[] = [];
				for await (const row of tx.rows(
					rows,
					query(Rows).where((row) => eq(row.session, session)),
				))
					if (row.schedule.kind === "context") watching.push(row);
				for (const row of watching) {
					tx.update(rows, { automation: row.automation }, { fullness });
					weigh(tx, { ...row, fullness });
				}
			}, ctx);
			wake();
			return null;
		},
		typing: async ({ session }) => {
			typedAt.set(session, epochNow());
			return null;
		},
		press: ({ automation, person, name, text }, ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				if (row?.shown !== 1) return null;
				tx.update(rows, { automation }, { shown: 0, nextAt: NEVER });
				const id = `${automation}:press:${uuidv7()}`;
				if (text !== null) tx.start(presses, { session: row.session, id, text, person, name });
				return null;
			}, ctx),
	};
	return { weigh, compactLater, methods };
}
export type Bars = ReturnType<typeof serveBars>;
