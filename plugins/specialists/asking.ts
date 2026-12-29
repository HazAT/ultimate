// A specialist's question to another one, on the server: the persisted job that waits for its answer in the asked chat, whatever
// happens meanwhile, and brings it back to the asking chat, which it wakes. Where the asked one asks people there something
// first, that is told as news, and the final answer to their reply follows. Server code of this plugin only: it checks no caller.
import {
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	query,
	SessionId,
	type Static,
	sleep,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { isClosed } from "../shared/closed.ts";
import { deliver, send, untilDone } from "../shared/deliver.ts";
import { Answer, type AnswerData, type AnswerEnd, SpecialistId } from "./contract.ts";
import { AnswerOf } from "./own.ts";
import { specialistsPlugin } from "./plugin.ts";
import { answerText } from "./prompt.ts";
import type { Replied } from "./reply.ts";

type Root = Ctx<PiRoamPrincipal>;

const Row = {
	/** The asking chat and its tool call, `<session>:<call>`: the same call asks once. */
	key: str(),
	from: SessionId,
	/** The asked chat, its main conversation, and which specialist it is. */
	to: SessionId,
	there: str<ConversationKey>(),
	project: WorkspaceId,
	id: SpecialistId,
	name: str(),
	subject: str(),
	at: EpochMs,
	/** `open` until its answer, or why there is none, went to the asking chat. */
	step: str<"open" | "over">(),
};
export const TableV1 = specialistsPlugin.table("asks", { version: 1, columns: Row, key: ["key"] });
/**
 * Version 2: `after`, the newest answer in the asked chat that showed people a card before it answered, and `card`, that card
 * (or the ids of several, between spaces);
 * the question stays open, and what follows the card's answer is followed. 0 and empty: none yet.
 */
export const Table = evolveTable(TableV1, (t) => t.add("after", int({ default: 0 })).add("card", str({ default: "" })));
export const Ask = obj({ ...Row, after: int(), card: str() });
export type Ask = Static<typeof Ask>;

const AskJob = specialistsPlugin.job("ask", {
	version: 1,
	args: obj({ key: str() }),
	result: obj({}),
	persist: { resume: "rerun" },
});

export const AskStore = specialistsPlugin.local("ask-store", {
	version: 1,
	params: {},
	members: {
		/** Keeps it and waits for its answer; nothing where the same call asked already. */
		expect: method(Ask),
		one: method(obj({ key: str() }), union([Ask, nul()])),
		/** A chat was deleted. */
		forget: method(obj({ session: SessionId })),
	},
});

/** How long a question may take to show in the asked chat, and how often it is looked for meanwhile, in ms. */
const ARRIVES_MS = 60_000;
const GLANCE_MS = 1_000;

/** The id under which Pi Roam keeps the question in the asked chat: `send` puts it there in the asking agent's name. */
export const requestOf = ({ key, from }: Pick<Ask, "key" | "from">) => `inputs:agent:${from}:${askIdOf(key)}`;
export const askIdOf = (key: string) => `ask:${key}`;

export function serveAsking(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AskStore, (_params, self) => {
		const table = self.table(Table);
		const runtime = self.registry(ServerRuntime);
		const one = ({ key }: { readonly key: string }, ctx: Root) =>
			self.tx(async (tx) => (await tx.get(table, { key })) ?? null, ctx);
		const jobs = self.job(AskJob, {
			run: async ({ key }, ctx) => {
				const attempt = async (root: Root) => {
					for (;;) {
						const row = await one({ key }, root);
						if (row === null || row.step === "over") return true;
						const outcome = await followed(row, root);
						const { from, to, id, name, subject, after } = row;
						// It asked people something: what follows their reply comes too.
						const next = outcome?.next;
						if (outcome !== null) {
							const { end, said, cut } = outcome;
							const told = after === 0 ? `answer:${key}` : `answer:${key}:${after}`;
							// An asking chat that was archived meanwhile doesn't hear of it. Who reads it may have lost the asked
							// one meanwhile, or that became Private: looked at before each try.
							await deliver(
								{ session: from, id: told, text: "" },
								{ plugin: specialistsPlugin.name, name },
								root,
								async (one, at) => {
									const closed =
										said !== "" && (await isClosed({ session: to, project: from }, runtime.value.host, at));
									const data: AnswerData = closed
										? { to, id, name, subject, end, said: "", closed }
										: { to, id, name, subject, end, said, ...(cut && { cut }) };
									const entry = { kind: Answer.kind, data };
									await send(
										{ ...one, text: answerText(data), entry },
										{ plugin: specialistsPlugin.name, name },
										at,
									);
								},
							);
						}
						await self.tx(async (tx) => {
							const now = await tx.get(table, { key });
							if (now !== undefined)
								tx.put(table, next === undefined ? { ...now, step: "over" } : { ...now, ...next });
						}, root);
					}
				};
				await untilDone(`specialists: question ${key}`, () => runtime.value.host.root(attempt, ctx), ctx);
				return {};
			},
			// Cut off by a crash, which says nothing about the question.
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(jobs, args, { key: args.key });
			},
		});
		return {
			expect: (row, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { key: row.key })) !== undefined) return null;
					tx.put(table, row);
					tx.start(jobs, { key: row.key }, { key: row.key });
					return null;
				}, ctx),
			one,
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(
						table,
						query(Table).where((row) => eq(row.from, session)),
					))
						tx.delete(table, { key: row.key });
					return null;
				}, ctx),
		};
	});
}

/** `next`: it showed people a card, in this answer, whose answer is followed next. */
type End = Pick<AnswerData, "end" | "said" | "cut"> & {
	readonly next?: { readonly after: number; readonly card: string };
};

/**
 * Waits for what becomes of `row`'s question in the asked chat, or of the people's reply after its answer `after`; `null`:
 * another question to that chat came first, which is followed on its own, or the asking chat is archived or gone.
 */
async function followed(row: Ask, root: Root): Promise<End | null> {
	const ended = (end: AnswerEnd, said = ""): End => ({ end, said });
	let known: "queued" | "placed" | null = null;
	for (;;) {
		// Nobody is left to tell.
		if ((await stateOf(row.from, root)) !== "live") return null;
		const state = await stateOf(row.to, root);
		if (state !== "live") return ended(state);
		const looked: Replied | undefined = await lookAt(row, known, root).catch(async (error: unknown) => {
			root.abortSignal?.throwIfAborted();
			// Its process ends with the session.
			if ((await stateOf(row.to, root)) === "live") throw error;
			return undefined;
		});
		if (looked === undefined) continue;
		if (looked.kind === "none") {
			if (row.after !== 0) return null;
			if (Date.now() - row.at < ARRIVES_MS) {
				await sleep(GLANCE_MS, root);
				continue;
			}
			return ended("unclear");
		}
		if (looked.kind === "open") {
			known = looked.step;
			continue;
		}
		if (looked.kind === "talked") return ended("talked");
		const { end, said, cut } = looked;
		return {
			end,
			said: end === "failed" || end === "answered" || end === "asks" ? said : "",
			...(cut && { cut }),
			...("card" in looked && { next: { after: looked.entry, card: looked.card } }),
		};
	}
}

async function lookAt(row: Ask, known: "queued" | "placed" | null, root: Root): Promise<Replied> {
	const worker = await root.get(AnswerOf, { session: row.to });
	const { after, card } = row;
	if (after !== 0) return worker.after({ conversation: row.there, after, card, known }, root);
	return worker.look({ conversation: row.there, request: requestOf(row), known }, root);
}

async function stateOf(session: SessionId, root: Root): Promise<"live" | "archived" | "gone"> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
	return found === undefined ? "gone" : found.archived ? "archived" : "live";
}

/** A new question's row, as it is first kept. */
export const askRow = (ask: Omit<Ask, "at" | "step" | "after" | "card">): Ask => ({
	...ask,
	at: epochNow(),
	step: "open",
	after: 0,
	card: "",
});
