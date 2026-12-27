// A specialist's question to another one, on the server: the persisted job that waits for its answer in the asked chat, whatever
// happens meanwhile, and brings it back to the asking chat, which it wakes. Server code of this plugin only: it checks no caller.
import {
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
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
import type { Looked } from "../shared/answer-of.ts";
import { deliver, untilDone } from "../shared/deliver.ts";
import { Answer, type AnswerData, type AnswerEnd, SpecialistId } from "./contract.ts";
import { AnswerOf } from "./own.ts";
import { specialistsPlugin } from "./plugin.ts";
import { answerText } from "./prompt.ts";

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
export const Table = specialistsPlugin.table("asks", { version: 1, columns: Row, key: ["key"] });
const Ask = obj(Row);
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
					const row = await one({ key }, root);
					if (row === null || row.step === "over") return true;
					const end = await followed(row, root);
					const { from, to, id, name, subject } = row;
					const data: AnswerData = { to, id, name, subject, ...end };
					// An asking chat that was archived meanwhile doesn't hear of it.
					await deliver(
						{ session: from, id: `answer:${key}`, text: answerText(data), entry: { kind: Answer.kind, data } },
						{ plugin: specialistsPlugin.name, name },
						root,
					);
					await self.tx(async (tx) => {
						const now = await tx.get(table, { key });
						if (now !== undefined) tx.put(table, { ...now, step: "over" });
					}, root);
					return true;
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

type End = Pick<AnswerData, "end" | "said" | "cut">;

/** Waits for what becomes of `row`'s question in the asked chat. */
async function followed(row: Ask, root: Root): Promise<End> {
	const ended = (end: AnswerEnd, said = ""): End => ({ end, said });
	let known: "queued" | "placed" | null = null;
	for (;;) {
		const state = await stateOf(row.to, root);
		if (state !== "live") return ended(state);
		const looked: Looked | undefined = await lookAt(row, known, root).catch(async (error: unknown) => {
			root.abortSignal?.throwIfAborted();
			// Its process ends with the session.
			if ((await stateOf(row.to, root)) === "live") throw error;
			return undefined;
		});
		if (looked === undefined) continue;
		if (looked.kind === "none") {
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
		const { end, said, cut } = looked;
		return { end, said: end === "failed" || end === "answered" || end === "asks" ? said : "", ...(cut && { cut }) };
	}
}

async function lookAt(row: Ask, known: "queued" | "placed" | null, root: Root): Promise<Looked> {
	const worker = await root.get(AnswerOf, { session: row.to });
	return worker.look({ conversation: row.there, request: requestOf(row), known }, root);
}

async function stateOf(session: SessionId, root: Root): Promise<"live" | "archived" | "gone"> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
	return found === undefined ? "gone" : found.archived ? "archived" : "live";
}

/** A new question's row, as it is first kept. */
export const askRow = (ask: Omit<Ask, "at" | "step">): Ask => ({ ...ask, at: epochNow(), step: "open" });
