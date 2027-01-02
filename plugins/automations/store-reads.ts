// The store's members that only read: its named queries, and the methods that look an automation or its runs up.
import {
	and,
	type Ctx,
	eq,
	type Implementation,
	type PiRoamPrincipal,
	query,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ScheduleId } from "./contract.ts";
import { runOf, runsOf } from "./runs.ts";
import type { Store } from "./store-context.ts";
import { automationOf, listed } from "./store-rows.ts";
import { NEVER, Rows } from "./store-tables.ts";
import type { AutomationsStore } from "./stored.ts";

/** The runs one page has. */
const PAGE = 30;

type Members = Implementation<typeof AutomationsStore, Ctx<PiRoamPrincipal>>;
type Reads = "automations" | "bars" | "everywhere" | "wakes" | "one" | "byKey" | "runs" | "script";

export function reads({ self, rows, runs, inList, byNext, firstOf }: Store): Pick<Members, Reads> {
	return {
		automations: self.queries(
			rows,
			{ map: automationOf },
			{ ofList: ({ list }: { list: ScheduleId }) => inList(list) },
		),
		bars: self.queries(
			rows,
			{
				map: ({ automation, fullness, nextAt }) => ({
					automation,
					fullness: fullness!,
					bySelfAt: nextAt === NEVER ? null : nextAt,
				}),
			},
			{
				of: ({ session }: { session: SessionId }) =>
					query(Rows).where((row) => and(eq(row.session, session), eq(row.shown, 1))),
			},
		),
		everywhere: ({ limit }, ctx) =>
			self.tx(async (tx) => {
				const all = (await tx.page(rows, byNext, limit)).items.map(automationOf);
				return all.filter(({ bar, state, problem }) => !bar && (state === "on" || problem !== "none"));
			}, ctx),
		wakes: ({ session }, ctx) =>
			self.tx(async (tx) => {
				for await (const row of tx.rows(
					rows,
					query(Rows).where((row) => and(eq(row.session, session), eq(row.state, "on"))),
				))
					if (row.look === undefined && row.bar !== 1 && row.schedule.kind !== "context") return true;
				return false;
			}, ctx),
		one: ({ automation }, ctx) => self.tx(async (tx) => listed(await tx.get(rows, { automation })), ctx),
		byKey: ({ key }, ctx) => self.tx(async (tx) => listed(await firstOf(tx, key)), ctx),
		runs: ({ automation, before }, ctx) =>
			self.tx(async (tx) => {
				const { items, next } = await tx.page(runs, runsOf(automation, before), PAGE);
				return { runs: items.map(runOf), more: next !== undefined };
			}, ctx),
		script: async ({ automation }, ctx) =>
			(await self.tx((tx) => tx.get(rows, { automation }), ctx))?.look?.script ?? "",
	};
}
