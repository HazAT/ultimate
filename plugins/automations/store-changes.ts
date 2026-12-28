// The store's methods that change automations: make, ensure, update, pause, resume, run, remove, and what a session's
// deletion or move does to its own.
import { isDeepStrictEqual } from "node:util";
import {
	type Context,
	type Ctx,
	epochNow,
	eq,
	type Implementation,
	type PiRoamPrincipal,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import type { Automation, AutomationId } from "./contract.ts";
import { personOf } from "./rights.ts";
import type { Bars } from "./store-bars.ts";
import type { Store } from "./store-context.ts";
import type { Fires } from "./store-fire.ts";
import { armed, automationOf, listed, newRow, ownLook, resting, takenOver } from "./store-rows.ts";
import type { Row } from "./store-tables.ts";
import type { AutomationsStore } from "./stored.ts";

type Members = Implementation<typeof AutomationsStore, Ctx<PiRoamPrincipal>>;
type Changes = "make" | "ensure" | "update" | "pause" | "resume" | "run" | "remove" | "forget" | "rehome" | "empty";

/** Runs `change` on the automation in one commit; `null` when it is gone. */
export function changerOf({ self, rows, wake }: Store, { weigh }: Pick<Bars, "weigh">) {
	return async (
		automation: AutomationId,
		ctx: Context,
		change: (tx: Tx, row: Row) => Partial<Row> | undefined,
	): Promise<Automation | null> => {
		const now = await self.tx(async (tx) => {
			const row = await tx.get(rows, { automation });
			if (row === undefined) return null;
			const set = change(tx, row);
			if (set !== undefined) tx.update(rows, { automation }, set);
			const now = { ...row, ...set };
			if (set !== undefined) weigh(tx, now);
			return automationOf(now);
		}, ctx);
		wake();
		return now;
	};
}
export type Changed = ReturnType<typeof changerOf>;

export function changeMethods(
	{ self, rows, runs, wake, inList, firstOf, seenOf, roomIn, dropWith, forget, rehome }: Store,
	{ fire, changed }: Fires & { changed: Changed },
): Pick<Members, Changes> {
	return {
		make: async (made, ctx) => {
			const seen = await seenOf(made.schedule, ctx);
			const row = await self.tx(async (tx) => {
				const known = await firstOf(tx, made.key);
				if (known !== undefined) return known;
				if ((await roomIn(tx, made.list)) === 0) return null;
				const fresh = newRow(made, seen);
				tx.put(rows, fresh);
				// What there is now is what the next look is compared with.
				if (fresh.look !== undefined) fire(tx, fresh, {});
				return fresh;
			}, ctx);
			wake();
			return row === null ? null : automationOf(row);
		},
		// A plugin gives no script: its look is its own code.
		ensure: async ({ paused, bar = false, own, look: _script, ...made }, ctx) => {
			const seen = await seenOf(made.schedule, ctx);
			const look = own === undefined ? undefined : ownLook(own);
			const row = await self.tx(async (tx) => {
				const known = await firstOf(tx, made.key);
				if (known === undefined) {
					if ((await roomIn(tx, made.list)) === 0) return null;
					const fresh = { ...newRow(made, seen), bar: bar ? 1 : 0, ...(look === undefined ? {} : { look }) };
					const row: Row = paused === true ? { ...fresh, ...resting, state: "paused" } : fresh;
					tx.put(rows, row);
					return row;
				}
				if (known.list !== made.list && (await roomIn(tx, made.list)) === 0) return null;
				const { by, ...fields } = made;
				const again = !isDeepStrictEqual(known.schedule, made.schedule);
				const rest = paused === true || (paused === undefined && known.state === "paused");
				const wakes = again ? !rest : paused === false && known.state === "paused";
				// A look an agent gave it stays; one of the plugin's own goes with the plugin's word.
				const looks = look !== undefined || (known.look?.plugin ?? null) !== null;
				const set: Partial<Row> = {
					...fields,
					...(looks ? { look } : {}),
					bar: bar ? 1 : 0,
					setBy: by,
					...(wakes ? armed(made.schedule, epochNow(), seen) : {}),
					...(rest && (again || known.state === "on") ? { ...resting, state: "paused" as const } : {}),
					...(rest && known.state === "on" ? { calledOff: known.fires } : {}),
				};
				const now: Row = { ...known, ...set };
				if (!isDeepStrictEqual(known, now)) tx.update(rows, { automation: known.automation }, set);
				return now;
			}, ctx);
			wake();
			return row === null ? null : automationOf(row);
		},
		update: async ({ automation, by, schedule, look, startOver = false, ...texts }, ctx) => {
			const seen = await seenOf(schedule, ctx);
			// Somebody cared for it now.
			const watched = { quietSince: epochNow(), neededAskedAt: 0 };
			await changed(automation, ctx, (tx, row) => {
				const set: Partial<Row> = {
					...texts,
					setBy: by,
					...takenOver(row, by),
					...(schedule === undefined ? {} : { schedule }),
					// A paused one stays paused, one that is done goes on.
					...(schedule === undefined || row.state === "paused" ? {} : armed(schedule, epochNow(), seen)),
					...(startOver || look === null ? { known: "" } : {}),
					...watched,
					// Whom it runs for now hears of what is wrong with it.
					...(personOf(row.setBy) === personOf(by) ? {} : { told: 0 }),
				};
				if (look === undefined && !(startOver && row.look !== undefined)) return set;
				if (look !== undefined) set.look = look === null ? undefined : { ...look, plugin: null };
				Object.assign(set, { failures: 0, told: 0 });
				// One under way counts no more; the new one looks at once.
				const now = { ...row, ...set, calledOff: row.fires };
				// Nor does news a model still reads: nobody could say any more where it was to go.
				if (look === null) return { ...set, calledOff: row.fires, newsOff: row.fires };
				if (now.state !== "on") return { ...set, calledOff: row.fires };
				fire(tx, now, { ...set, calledOff: row.fires });
				return undefined;
			});
			return (await self.tx(async (tx) => listed(await tx.get(rows, { automation })), ctx))?.automation ?? null;
		},
		pause: ({ automation }, ctx) =>
			changed(automation, ctx, (_tx, row) => ({
				calledOff: row.fires,
				newsOff: row.fires,
				...(row.state === "on" ? { ...resting, state: "paused" } : {}),
			})),
		resume: async ({ automation, by }, ctx) => {
			const found = await self.tx((tx) => tx.get(rows, { automation }), ctx);
			const seen = await seenOf(found?.schedule, ctx);
			return changed(automation, ctx, (_tx, row) =>
				row.state === "paused"
					? {
							...armed(row.schedule, epochNow(), seen),
							setBy: by,
							...takenOver(row, by),
							...{ quietSince: epochNow(), neededAskedAt: 0, failures: 0, told: 0 },
						}
					: undefined,
			);
		},
		run: ({ automation }, ctx) =>
			changed(automation, ctx, (tx, row) => {
				fire(tx, row, {});
				return undefined;
			}),
		remove: async ({ automation }, ctx) => {
			await self.tx(async (tx) => {
				tx.delete(rows, { automation });
				tx.deleteWhere(runs, (row) => eq(row.automation, automation));
			}, ctx);
			wake();
			return null;
		},
		forget: async ({ session }, ctx) => {
			await forget(session, ctx);
			return null;
		},
		rehome: async ({ session, list }, ctx) => {
			await rehome(session, list, ctx);
			return null;
		},
		empty: async ({ list }, ctx) => {
			await self.tx((tx) => dropWith(tx, inList(list)), ctx);
			wake();
			return null;
		},
	};
}
