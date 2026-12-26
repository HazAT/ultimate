// The runs of the automations that look: the table, and one more of them written or an old one dropped, inside the store's
// own commits. Server code of this plugin only.
import {
	and,
	arr,
	type ColumnsOf,
	EpochMs,
	epochOf,
	eq,
	evolveTable,
	int,
	json,
	lt,
	lte,
	query,
	type RowOf,
	str,
	type TableOf,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { AutomationId, type Last, News, type Outcome, type Run } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";
import type { Report } from "./report.ts";

/** How long a run is kept, and how many of one automation. */
const AGE = 90 * 24 * 3_600_000;
const MOST = 500;
/** Looks without news in a row share a run, up to this many: they can't push out one with news. */
const TOGETHER = 100;

export const RunsV1 = automationsPlugin.table("runs", {
	version: 1,
	columns: {
		automation: AutomationId,
		run: int(),
		outcome: str<Outcome>(),
		line: str(),
		news: json(arr(News), { version: 1 }),
		more: int(),
		times: json(arr(EpochMs), { version: 1 }),
		/** The last of `times`. */
		lastAt: EpochMs,
		ms: int(),
		/** 0: the session didn't get it. */
		sentAt: EpochMs,
		/** What makes its card in somebody's Inbox the same one; empty: it has none. */
		card: str(),
	},
	key: ["automation", "run"],
});
/** Version 2: why the script said that what it watches is over; empty: it didn't. */
export const Runs = evolveTable(RunsV1, (t) => t.add("over", str({ default: "" })));
export type RunRow = RowOf<ColumnsOf<typeof Runs>>;

/** What makes a card the same one; `mark` tells it from others of its kind, for news and an end by the run. */
export const callOf = (automation: AutomationId, kind: Report["kind"], mark: number) => `${automation}:${kind}:${mark}`;

export const runsOf = (automation: AutomationId, before?: number) =>
	query(Runs)
		.where((row) =>
			before === undefined
				? eq(row.automation, automation)
				: and(eq(row.automation, automation), lt(row.run, before)),
		)
		.orderBy((row) => row.run, "desc");

export const runOf = ({ automation, run, outcome, line, news, more, times, ms, sentAt, card, over }: RunRow): Run => ({
	run,
	outcome,
	line,
	news,
	more,
	times,
	ms,
	sentAt: sentAt === 0 ? null : sentAt,
	inbox: card !== "" && card !== callOf(automation, "over", run),
	over,
});

/** A run in short. */
export const lastOf = ({ run, outcome, line, news, times, lastAt, sentAt }: RunRow): Last => ({
	run,
	outcome,
	line: line === "" || outcome === "passed" ? (news[0]?.title ?? line) : line,
	at: lastAt,
	looks: times.length,
	sentAt: sentAt === 0 ? null : sentAt,
});

type Ended = Pick<Run, "outcome" | "line" | "news" | "more" | "ms" | "over"> & { readonly at: EpochMs };

/** Writes a run that ended as `ended`, with the newest one if both say the same; drops what is too old or too many. */
export async function keepRun(
	tx: Tx,
	runs: TableOf<typeof Runs>,
	automation: AutomationId,
	{ at, ...ended }: Ended,
): Promise<RunRow> {
	const [newest] = (await tx.page(runs, runsOf(automation), 1)).items;
	const { outcome, line, ms, over } = ended;
	if (
		newest !== undefined &&
		(outcome === "nothing" || outcome === "failed") &&
		newest.outcome === outcome &&
		newest.line === line &&
		over === "" &&
		newest.times.length < TOGETHER
	) {
		const set = { times: [...newest.times, at], lastAt: at, ms };
		tx.update(runs, { automation, run: newest.run }, set);
		return { ...newest, ...set };
	}
	const run = (newest?.run ?? 0) + 1;
	const row: RunRow = { automation, run, ...ended, times: [at], lastAt: at, sentAt: epochOf(0), card: "" };
	tx.put(runs, row);
	if (newest !== undefined) {
		tx.deleteWhere(runs, (each) => and(eq(each.automation, automation), lte(each.run, run - MOST)));
		tx.deleteWhere(runs, (each) => and(eq(each.automation, automation), lt(each.lastAt, epochOf(at - AGE))));
	}
	return row;
}
