// The words of a branch's chat: what people and agents wrote in its session's main conversation, and what its agent asked
// people; no tool call, no output, no picture. Beside them its steps, the tool calls too (`shared/steps.ts`), and those of its
// helpers and threads, which only Ultimates read (`ultimate.crew`). Pi Roam gives nobody an archived session, on purpose, so the cleanup keeps both as it
// archives one (`cleanup.ts`), never a Private one's. Nobody can ask later whether an archived session is
// Private, and it can only become so once restored: so what was kept counts for that one archiving, known by its time.
// Who may read it is decided at each read (`told.ts`).
import {
	ArchivedList,
	type Ctx,
	EpochMs,
	epochOf,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	SessionId,
	union,
	until,
	uuidv7,
	Workspace,
	WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type AskedCard, cardText } from "../ask/contract.server.ts";
import { ASK } from "../ask/contract.ts";
import { agentsOf, mainOf } from "../shared/agents.ts";
import { REPLY } from "../shared/settled.ts";
import { type Step, StepReader, type Steps } from "../shared/steps.ts";
import { KeptSteps } from "./contract.server.ts";
import type { Said } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";
import { BranchesStore } from "./stored.ts";

/** The most entries one read answers. */
const PAGE = 100;
/** How long a session may take to give them all, in ms: one that doesn't answer holds up no cleanup. */
const READ_MS = 60_000;

/**
 * What was said and done in live session `session` so far, oldest first; `undefined` while it is Private. With `helpers`, the
 * steps of its other conversations too, helpers' and threads', archived or not: one that can't be read is left out and
 * handed to `helpers`, which throws to give up.
 */
export async function chatOf(
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
	helpers?: (error: unknown) => void,
): Promise<{ said: Said[]; steps: Step[]; helpers: Steps[] } | undefined> {
	const place = await ctx.get(Workspace, { workspace: session });
	const conversation = await mainOf(session, ctx);
	const entries = conversation === undefined ? [] : await entriesOf(session, conversation, ctx);
	const others: Steps[] = [];
	if (helpers !== undefined)
		for (const { conversation: other, name } of await othersOf(session, conversation, helpers, ctx))
			try {
				others.push({ conversation: other, name, steps: stepsOf(await entriesOf(session, other, ctx)) });
			} catch (error) {
				helpers(error);
			}
	// Looked at last: it may have changed meanwhile. The server is present everywhere, so not to be is no answer.
	const info = place.info.value;
	if (!info.present || info.private) return undefined;
	return { said: saidIn(entries), steps: stepsOf(entries), helpers: others };
}

const stepsOf = (entries: readonly EntryRecord[]) => {
	const steps = new StepReader();
	for (const entry of entries) steps.add(entry);
	return steps.steps;
};

/**
 * The conversations of `session` but `main`: its helpers' and threads', archived or not, oldest first; a list that can't be
 * read goes to `failed`.
 */
async function othersOf(
	session: SessionId,
	main: ConversationKey | undefined,
	failed: (error: unknown) => void,
	ctx: Ctx<PiRoamPrincipal>,
) {
	const agent = await agentsOf(session, ctx);
	if (agent === undefined) return [];
	// By key: a helper that finished between the two looks is in both, the later one counts. Followed only while watched.
	const rows = new Map<ConversationKey, string>();
	for (const list of [agent.conversations, agent.archivedSubagents])
		try {
			const watched = await list.watch(ctx);
			await watched.stop();
			for (const { conversation, name } of watched.value.rows) rows.set(conversation, name);
		} catch (error) {
			failed(error);
		}
	if (main !== undefined) rows.delete(main);
	return [...rows].map(([conversation, name]) => ({ conversation, name })).reverse();
}

/** Every entry of a live session's conversation, oldest first. */
async function entriesOf(session: SessionId, conversation: ConversationKey, ctx: Ctx<PiRoamPrincipal>) {
	const reading = withAbortSignal(AbortSignal.timeout(READ_MS), ctx);
	const held = await ctx.get(AgentConversation, { session, conversation });
	const entries: EntryRecord[] = [];
	try {
		for (let before: { maxEntry?: EntryRecord["id"] } | undefined = {}; before !== undefined; ) {
			const page = await withTicks(held, "read")!.entries({ ...before, limit: PAGE }, reading);
			// The feed sends Durable's shapes as `unknown()`.
			const items = page.items as EntryRecord[];
			entries.unshift(...items);
			const oldest = items[0]?.id;
			before = page.more && oldest !== undefined ? { maxEntry: (oldest - 1) as EntryRecord["id"] } : undefined;
		}
		return entries;
	} finally {
		// Not held until the session is archived: its worker would log that as a failure.
		held.release();
	}
}

/** Where archived session `session` below `place` would come back, and when it was archived; `null`: not archived there. */
export const ArchivedNow = branchesPlugin.local("archived-now", {
	version: 1,
	params: {},
	members: {
		find: method(
			obj({ place: WorkspaceId, session: SessionId }),
			union([obj({ parent: WorkspaceId, archivedAt: EpochMs }), nul()]),
		),
	},
});

/** As `ArchivedNow` would answer for the archiving of `session` kept at `archivedAt`: where it would come back; else `undefined`. */
async function placeOfKept(
	session: SessionId,
	project: WorkspaceId,
	archivedAt: EpochMs,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId | undefined> {
	const row = await (await ctx.get(ArchivedNow, {})).find({ place: project, session }, ctx);
	return row?.archivedAt === archivedAt ? row.parent : undefined;
}

export function serveChats(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KeptSteps, () => ({
		read: async ({ session }, ctx) => {
			const kept = await (await ctx.get(BranchesStore, {})).steps({ session }, ctx);
			const place = kept && (await placeOfKept(session, kept.project, kept.archivedAt, ctx));
			return place === undefined || place === null ? null : { place, steps: kept!.steps, helpers: kept!.helpers };
		},
		place: async ({ session }, ctx) => {
			const kept = await (await ctx.get(BranchesStore, {})).steps({ session }, ctx);
			return (kept && (await placeOfKept(session, kept.project, kept.archivedAt, ctx))) ?? null;
		},
		find: async ({ words, limit }, ctx) => {
			const lower = words.map((word) => word.toLowerCase());
			const found = await (await ctx.get(BranchesStore, {})).findSteps({ words: lower, limit }, ctx);
			const places = new Map<SessionId, WorkspaceId | undefined>();
			const hits: { session: SessionId; place: WorkspaceId; conversation: string; step: Step }[] = [];
			for (const { session, project, archivedAt, conversation, step } of found) {
				if (!places.has(session)) places.set(session, await placeOfKept(session, project, archivedAt, ctx));
				const place = places.get(session);
				if (place !== undefined) hits.push({ session, place, conversation, step });
			}
			return hits;
		},
	}));
	host.serve(ArchivedNow, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			find: async ({ place, session }, ctx) => {
				// Pi Roam answers this list to people and agents alone: asked as the machine's owner, whom nothing is hidden from.
				const person = await (await ctx.get(Things, {})).owner({}, ctx);
				return runtime.value.host.root(async (root) => rowOf(place, session, root), ctx, {
					principal: { kind: "person", person, name: "" },
				});
			},
		};
	});
}

async function rowOf(place: WorkspaceId, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	// A screen of its own: the list's window is one per screen.
	const { list, more } = await ctx.get(ArchivedList, { workspace: place, screen: uuidv7() });
	const watch = await list.watch(ctx);
	try {
		// `watch` only keeps the list followed: its value stays the first page.
		for (let { rows, moreAfter } = watch.value; ; ) {
			const found = rows.find(({ workspace }) => workspace === session);
			if (found !== undefined) return { parent: found.parent, archivedAt: found.archivedAt };
			if (!moreAfter) return null;
			await more(ctx);
			const had = rows.length;
			({ rows, moreAfter } = await until(list, (now) => now.rows.length > had || !now.moreAfter, ctx));
		}
	} finally {
		await watch.stop();
	}
}

/** What was said in `entries`, oldest first. */
function saidIn(entries: readonly EntryRecord[]): Said[] {
	const questions = questionsIn(entries);
	const cards = cardsIn(entries);
	let at = 0;
	return entries.flatMap((entry) => {
		const { id, kind, model } = entry;
		at = model?.[0]?.timestamp ?? at;
		const say = (who: string, text: string): Said[] =>
			text.trim() === "" ? [] : [{ entry: id, at: epochOf(at), who, text: text.trim() }];
		if (kind === ChatEntry.kind) {
			const { author, said, sentAt } = entry.data as ChatData;
			at = sentAt;
			return say(`${author.name}, to the people there`, said);
		}
		if (kind === "pi.things.request")
			return say("agent, asking people", questions.get((entry.data as { toolCall: string }).toolCall) ?? "");
		if (kind === REPLY) {
			const { answer, status } = entry.data as { answer?: { text: string }; status: string };
			return say("answer to its question", answer?.text ?? status);
		}
		const message = model?.[0];
		// Its answer tells that the card was shown: a refused one never was.
		if (message?.role === "toolResult" && message.toolName === ASK && !message.isError) {
			const card = cards.get(message.toolCallId);
			return card === undefined ? [] : say("agent, asking people", card);
		}
		const author = inputAuthor(entry);
		if (author !== undefined && message?.role === "user")
			return say(
				author.name,
				typeof message.content === "string" ? message.content : wordsOf(saidParts(message.content, entry)),
			);
		return message?.role === "assistant" ? say("agent", wordsOf(message.content)) : [];
	});
}

const wordsOf = (parts: readonly { readonly type: string; readonly text?: string }[]) =>
	parts.map(({ type, text }) => (type === "text" ? text : type === "image" ? "[picture]" : "")).join("");

/** The cards the agent asked people with in `entries` (`ultimate.ask`), by the call. No script can ask so, so none is cut. */
function cardsIn(entries: readonly EntryRecord[]): ReadonlyMap<string, string> {
	const cards = new Map<string, string>();
	const wordsOfCard = (args: unknown) => {
		try {
			return cardText(args as AskedCard);
		} catch {
			// Written in a way nobody thought of: as it is, so that it never costs the whole chat.
			return JSON.stringify(args);
		}
	};
	for (const message of entries.flatMap(({ model }) => model ?? []))
		if (message.role === "assistant")
			for (const part of message.content)
				if (part.type === "toolCall" && part.name === ASK) cards.set(part.id, wordsOfCard(part.arguments));
	return cards;
}

/**
 * What the agent asked people in `entries` with Pi Roam's own question, by the call that asked, a script's too
 * (`<call>/c<n>`), cut where Pi Roam cut it.
 */
function questionsIn(entries: readonly EntryRecord[]): ReadonlyMap<string, string> {
	const questions = new Map<string, string>();
	const look = (call: string, args: unknown) => {
		const text = typeof args === "string" ? args : JSON.stringify(args ?? null);
		const [, asked, end] = /"question":\s*"((?:[^"\\]|\\.)*)("?)/.exec(text) ?? [];
		if (asked === undefined) return;
		const words = asked.replace(/\\n/g, "\n").replace(/\\(["\\/])/g, "$1");
		questions.set(call, end === "" ? `${words} [cut: no more of this question is kept]` : words);
	};
	for (const message of entries.flatMap(({ model }) => model ?? [])) {
		if (message.role === "assistant")
			for (const part of message.content) if (part.type === "toolCall") look(part.id, part.arguments);
		if (message.role !== "toolResult") continue;
		const { calls = [] } = (message.details ?? {}) as { calls?: { id: number; args: unknown }[] };
		for (const { id, args } of calls) look(`${message.toolCallId}/c${id}`, args);
	}
	return questions;
}
