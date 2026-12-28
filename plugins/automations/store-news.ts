// The store's news: the job that has a run's news judged where that is asked for and sends them if they count, and what
// a run whose news are known means for its automation: a card, a question whether it is still needed, or a pause.
import {
	arr,
	type Context,
	type EpochMs,
	epochNow,
	epochOf,
	int,
	type JobHandle,
	nul,
	obj,
	type Static,
	str,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import { untilDone } from "../shared/deliver.ts";
import { type Automation, AutomationId, News } from "./contract.ts";
import { deliver as deliverFire, newsOf } from "./delivery.ts";
import { automationsPlugin } from "./plugin.ts";
import type { RunRow } from "./runs.ts";
import { callOf, type Tell } from "./store-cards.ts";
import type { Root, Store } from "./store-context.ts";
import { automationOf, resting } from "./store-rows.ts";
import type { Row } from "./store-tables.ts";

/** After so long without news people are asked whether it is still needed, and after so long without an answer it pauses, in ms. */
const DAY = 24 * 3_600_000;
const QUIET = 30 * DAY;
const PATIENCE = 14 * DAY;

/** With what was asked and wanted when they were found: another script may have come since, and the run be dropped. */
const Found = obj({
	automation: AutomationId,
	run: int(),
	fire: int(),
	text: str(),
	question: union([str(), nul()]),
	news: arr(News),
	more: int(),
});
export type Found = Static<typeof Found>;

/** Has a run's news judged where that is asked for, and sends them if they count. */
const NewsJob = automationsPlugin.job("news", {
	version: 1,
	args: Found,
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Gives the agent of `automation`'s session the news of `run`, while `get` finds the automation. */
export type SendNews = (
	automation: AutomationId,
	run: number,
	get: (ctx: Context) => Promise<Row | undefined>,
	says: (now: Automation) => Omit<Parameters<typeof newsOf>[1], "run">,
	ctx: Root,
) => Promise<void>;

export function serveNews(
	{ self, rows, runs, runtime, wake, judged, changeRun, forget, rehome, pausedBy }: Store,
	{ tell }: { tell: Tell },
) {
	/** In `tx`, `row` found nothing for anybody at `at`: asks whether it is still needed, or pauses it unanswered. */
	const quiet = (tx: Tx, row: Row, at: EpochMs): Partial<Row> => {
		// A plugin's own look is its plugin's to end.
		if (row.state !== "on" || (row.look?.plugin ?? null) !== null) return {};
		if (row.neededAskedAt > 0)
			return at - row.neededAskedAt < PATIENCE ? {} : { ...resting, state: "paused", problem: "unneeded" };
		if (at - row.quietSince < QUIET) return {};
		const count = Math.floor((at - row.quietSince) / DAY);
		tell(tx, row, "needed", at, { count, pausesAt: epochOf(at + PATIENCE) });
		return { neededAskedAt: at };
	};
	/** In `tx`, it is known what the news of run `kept` are: a card if they count and go to a person, or if it is over. */
	const settled = (tx: Tx, row: Row, kept: RunRow, isOff = false): Partial<Row> => {
		const { run, outcome, line, news, more, over, lastAt } = kept;
		const counts = outcome === "relevant" || outcome === "passed";
		if (counts && !isOff && row.look?.to === "inbox")
			tell(tx, row, "news", run, { run, line, judged: outcome === "relevant", news, more, over });
		else if (over !== "") tell(tx, row, "over", run, { run, over });
		return counts ? { quietSince: lastAt, neededAskedAt: 0 } : quiet(tx, row, lastAt);
	};

	const sendNews: SendNews = (automation, run, get, says, ctx) =>
		deliverFire(
			{ automation },
			{
				get: async (at) => {
					const row = await get(at);
					return row && automationOf(row);
				},
				gone: (session, at) => forget(session, at),
				settled: rehome,
				sent: (at) =>
					self.tx(async (tx) => {
						const sentAt = epochNow();
						if ((await tx.get(rows, { automation })) === undefined) return;
						tx.update(rows, { automation }, { sentAt });
						await changeRun(tx, automation, run, { sentAt });
					}, at),
				paused: (problem, at) => pausedBy(automation, problem, at),
			},
			(now) => newsOf(now, { run, ...says(now) }),
			runtime.value.host,
			ctx,
		);
	const passOn = async ({ automation, run, fire, text, question, news, more }: Found, ctx: Root): Promise<void> => {
		const read = (at: Context) =>
			self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				const kept = await tx.get(runs, { automation, run });
				// Paused since, though resumed again: the news stays in the list.
				return row === undefined || fire <= row.newsOff ? undefined : { row, kept };
			}, at);
		const found = await read(ctx);
		if (found === undefined) return;
		let { outcome, line } = found.kept ?? { outcome: "judging" as const, line: "" };
		if (outcome === "judging") {
			const { session } = found.row;
			({ outcome, line } =
				question === null
					? { outcome: "passed" as const, line: "" }
					: await judged({ session, question, news }, ctx));
			const now = { outcome, line };
			await self.tx(async (tx) => {
				await changeRun(tx, automation, run, now);
				const row = await tx.get(rows, { automation });
				const kept = await tx.get(runs, { automation, run });
				if (row === undefined || kept === undefined) return;
				const set = settled(tx, row, { ...kept, ...now }, fire <= row.newsOff);
				if (Object.keys(set).length > 0) tx.update(rows, { automation }, set);
			}, ctx);
			// A card that asks whether it is still needed may not be wanted any more.
			wake();
		}
		if (outcome !== "relevant" && outcome !== "passed") return;
		const kept = (await read(ctx))?.kept ?? found.kept;
		// Where it goes was settled as it was known what it is. A card that only says that it ended holds no news.
		if (kept?.card === callOf(automation, "news", run)) return;
		const over = kept?.over ?? "";
		const says = { text, news, more, line, judged: outcome === "relevant", over };
		await sendNews(
			automation,
			run,
			async (at) => (await read(at))?.row,
			() => says,
			ctx,
		);
	};
	const newsJobs: JobHandle<Found, unknown, undefined> = self.job(NewsJob, {
		run: async (args, ctx) => {
			await untilDone(`automations: the news of ${args.automation}`, () => passOn(args, ctx).then(() => true), ctx);
			return {};
		},
		finish: (outcome, tx) => {
			// Cut off by crashes, which say nothing about the news: they still have to arrive.
			if (outcome.kind === "failed") tx.start(newsJobs, outcome.args);
		},
	});
	/** In `tx`: has the news of a run passed on. */
	const passNews = (tx: Tx, found: Found) => void tx.start(newsJobs, found);

	return { quiet, settled, sendNews, passNews };
}
export type NewsParts = ReturnType<typeof serveNews>;
