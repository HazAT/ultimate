// The store's one loop: it fires what is due, what waited for an answer that came, and sleeps until the next one or a wake.
import { type Context, epochNow, eq, query, reportError, sleep, withCancel } from "@earendil-works/pi-roam/v1";
import { unlessEnded } from "../shared/errors.ts";
import type { Bars } from "./store-bars.ts";
import type { Store } from "./store-context.ts";
import type { Fires } from "./store-fire.ts";
import { following, resting } from "./store-rows.ts";
import { NEVER, type Row, Rows } from "./store-tables.ts";

/** The loop looks at the clock this often: a timer stands still while the machine sleeps. */
const LONGEST_SLEEP = 30_000;
/** And this often at the sessions somebody waits for: a read of the server's memory. */
const ANSWER_SLEEP = 2_000;

export function runLoop(
	{ self, rows, things, nextMove, byNext, answersOf, forget }: Store,
	{ fire, compactLater }: Fires & Pick<Bars, "compactLater">,
): void {
	const waiting = query(Rows).where((row) => eq(row.waiting, 1));

	/** Fires everything due and answers how long nothing can be. */
	const look = async (ctx: Context): Promise<number> => {
		const watched: Row[] = await self.tx(async (tx) => {
			const found: Row[] = [];
			for await (const row of tx.rows(rows, waiting)) found.push(row);
			return found;
		}, ctx);
		if (watched.length > 0) {
			const answers = await answersOf(
				watched.map((row) => row.watched),
				ctx,
			);
			const missing = [...new Set(watched.map((row) => row.watched))].filter((session) => !answers.has(session));
			if (missing.length > 0) {
				// Archived ones may come back; one that isn't named was deleted while this plugin was off.
				const known = (await things.archivedOf({ workspaces: missing }, ctx)).map(
					({ workspace }) => workspace as string,
				);
				for (const session of missing) if (!known.includes(session)) await forget(session, ctx);
			}
			for (const { automation, watched: session } of watched)
				await self.tx(async (tx) => {
					const row = await tx.get(rows, { automation });
					if (row?.waiting === 1 && row.watched === session && (answers.get(session) ?? 0) > row.seen)
						fire(tx, row, { ...resting, state: "done" });
				}, ctx);
		}
		for (;;) {
			const wait = await self.tx(async (tx) => {
				const [row] = (await tx.page(rows, byNext, 1)).items;
				if (row === undefined) return LONGEST_SLEEP;
				const now = epochNow();
				if (row.nextAt > now) return row.nextAt - now;
				if (row.bar === 1) {
					const { automation, fullness } = row;
					const askedAt = fullness?.askedAt ?? null;
					tx.update(rows, { automation }, { nextAt: NEVER });
					if (askedAt !== null) compactLater(tx, automation, askedAt);
					return 0;
				}
				// However many times it missed, this is one fire: the next time lies after now.
				fire(
					tx,
					row,
					row.schedule.kind === "once" ? { ...resting, state: "done" } : following(row.schedule, now, row.nextAt),
				);
				return 0;
			}, ctx);
			if (wait > 0) return Math.min(wait, watched.length > 0 ? ANSWER_SLEEP : LONGEST_SLEEP);
		}
	};
	self.onLive(async (ctx) => {
		for (;;) {
			const promise = nextMove();
			let wait = LONGEST_SLEEP;
			try {
				wait = await look(ctx);
			} catch (error) {
				if (ctx.abortSignal?.aborted) return;
				reportError("automations: looking for what is due; tried again", error, ctx);
			}
			const { context, cancel } = withCancel(ctx);
			await Promise.race([sleep(wait, context).catch(unlessEnded(context)), promise]);
			cancel();
			if (ctx.abortSignal?.aborted) return;
		}
	});
}
