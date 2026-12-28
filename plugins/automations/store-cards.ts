// The store's cards: the job that shows a person a card about an automation in their Inbox, and does what they answer.
import { type Context, epochNow, int, type JobHandle, nul, obj, str, type Tx, union } from "@earendil-works/pi-roam/v1";
import { deliver, send, untilDone } from "../shared/deliver.ts";
import { type Answered, askedFor, askPerson, type Card } from "./cards.ts";
import { type Automation, type AutomationId, SignIn } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";
import { Report } from "./report.ts";
import { mayWrite } from "./rights.ts";
import type { Root, Store } from "./store-context.ts";
import type { SendNews } from "./store-news.ts";
import { automationOf, resting } from "./store-rows.ts";
import type { Row } from "./store-tables.ts";

/** Shows a person a card in their Inbox, and does what they answer. */
const CardJob = automationsPlugin.job("card", {
	version: 1,
	/** `mark`: which of its kind it is, as the automation's row has it. */
	args: obj({ call: str(), mark: int(), signIn: union([SignIn, nul()]), report: Report }),
	result: obj({}),
	persist: { resume: "rerun" },
});

export const callOf = (automation: AutomationId, kind: Report["kind"], mark: number) => `${automation}:${kind}:${mark}`;

export function serveCards(
	{ self, rows, runs, cards, runtime, nextMove, forget, pausedBy }: Store,
	{
		fire,
		sendNews,
		changed,
	}: {
		fire: (tx: Tx, row: Row, set: Partial<Row>) => void;
		sendNews: SendNews;
		changed: (
			automation: AutomationId,
			ctx: Context,
			change: (tx: Tx, row: Row) => Partial<Row> | undefined,
		) => Promise<Automation | null>;
	},
) {
	/** In `tx`: has a person told `kind` of `row`; `mark` tells it from others of its kind. */
	const tell = (tx: Tx, row: Row, kind: Report["kind"], mark: number, says: Partial<Report>) => {
		const { automation, session, name, look } = row;
		const call = callOf(automation, kind, mark);
		const none = { run: 0, line: "", judged: false, news: [], more: 0, over: "", count: 0, pausesAt: null };
		const report = { session, automation, name, rule: look?.rule ?? "", kind, ...none, ...says };
		const signIn = kind === "signedOut" ? (look?.signIn ?? null) : null;
		if (report.run > 0) tx.update(runs, { automation, run: report.run }, { card: call });
		tx.start(cardJobs, { call, mark, signIn, report }, { key: call });
	};
	/** Whether card `mark` of `kind` still says something about `row`. */
	const isWanted = ({ kind }: Report, mark: number, row: Row): boolean => {
		if (row.problem === "right") return false;
		if (kind === "needed") return row.state === "on" && row.neededAskedAt === mark;
		if (kind === "failed" || kind === "signedOut") return row.state !== "paused" && row.told === mark;
		return true;
	};
	/** Does what `answered` asks for; safe to repeat. */
	const act = async ({ call, report }: Card, mark: number, answered: Answered, ctx: Root): Promise<void> => {
		const { automation, session, run, kind } = report;
		const { person, name } = answered;
		const { act } = answered.reply;
		const { host } = runtime.value;
		const change = (set: (tx: Tx, row: Row) => Partial<Row> | undefined) => changed(automation, ctx, set);
		// Whatever they ran or say, it looks itself whether it is signed in now.
		if (kind === "signedOut" && act === undefined)
			return void (await change((tx, row) => {
				if (isWanted(report, mark, row)) fire(tx, row, { told: 0 });
				return undefined;
			}));
		if (act === "keep" || act === "end")
			return void (await change((_tx, row) => {
				if (!isWanted(report, mark, row)) return undefined;
				if (act === "keep") return { quietSince: epochNow(), neededAskedAt: 0 };
				return { ...resting, state: "done", calledOff: row.fires, newsOff: row.fires };
			}));
		if (act === "less" || act === "repair") {
			// In their own name, so without a word of what others wrote.
			const message = { session, id: `${call}:${act}`, text: askedFor(answered, report) };
			const by = { kind: "person", person, name } as const;
			return deliver(message, by, ctx, async (one, at) => {
				// Asked at each try: it may wait for long.
				if (await mayWrite(host, by, session, at)) await send(one, by, at);
			});
		}
		if (act !== "hand") return;
		const { news, more, line, judged, over } = report;
		const get = (at: Context) => self.tx((tx) => tx.get(rows, { automation }), at);
		const says = { news, more, line, judged, over, by: name };
		await sendNews(automation, run, get, (now) => ({ text: now.text, ...says }), ctx);
	};
	const cardJobs: JobHandle<Card & { mark: number }, unknown, undefined> = self.job(CardJob, {
		run: async ({ mark, ...card }, ctx) => {
			const { call, report } = card;
			const { automation } = report;
			const show = async (root: Root) => {
				const answered = await askPerson(
					card,
					{
						look: (at) =>
							self.tx(async (tx) => {
								const row = await tx.get(rows, { automation });
								return row && { automation: automationOf(row), wanted: isWanted(report, mark, row) };
							}, at),
						changed: nextMove,
						raised: async (at) => (await self.tx((tx) => tx.get(cards, { call }), at))?.request,
						keep: (request, at) => self.tx(async (tx) => void tx.put(cards, { call, request }), at),
						gone: (session, at) => forget(session, at),
						paused: (problem, at) => pausedBy(automation, problem, at),
					},
					runtime.value,
					root,
				);
				if (answered !== undefined) await act(card, mark, answered, root);
				return true;
			};
			await untilDone(`automations: the card ${call}`, () => runtime.value.host.root(show, ctx), ctx);
			return {};
		},
		finish: ({ kind, args }, tx) => {
			if (kind === "failed") tx.start(cardJobs, args, { key: args.call });
			else tx.delete(cards, { call: args.call });
		},
	});
	return { tell };
}
export type Tell = ReturnType<typeof serveCards>["tell"];
