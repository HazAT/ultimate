// Who asked for what an agent is doing now, read by the server from what Pi Roam recorded: the run a tool call belongs to
// and the author of every input that run answers. Nothing here comes from the agent but the call to look up.
import {
	CompactionEntry,
	type Ctx,
	type JsonObject,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
	ResetEntry,
	type SessionId,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	drawnInput,
	INPUT_ENTRY,
	type InputAuthor,
	inputAuthor,
	inputChat,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, EntryRecord, LiveState } from "@earendil-works/pi-roam/v1/web";
import { type AnswerData, AnswerEntry, ClosedEntry } from "../ask/contract.ts";
import { NoteEntry } from "../branches/contract.server.ts";
import { ThreadNote, ThreadStart } from "../threads/contract.ts";
import { HeardEntry } from "./at.ts";

/** How long the call may take to show in its conversation as the server sees it. */
const CALL_MS = 5_000;
/** The most entries one read answers. */
const PAGE = 100;

/** `message`: the newest input of the run, by its entry. */
export type Asker = { readonly person: PersonId; readonly said: string; readonly message: number };

/** How the caller of `askerOf` looks a call up, and refuses. */
export type Asking = {
	/** The tool's name, where the call to look up is named by an agent. */
	readonly tool?: string;
	/**
	 * Whether a person's answer to the agent's question counts as their message, and what the session's own work reports
	 * (a helper, a test, a branch) is passed over beside one. Without it both are refused.
	 */
	readonly working?: boolean;
	/** Such a report is refused all the same: nothing but the person's own words may stand in the run. */
	readonly alone?: boolean;
	/** Why, when the call isn't found under way in the conversation. */
	readonly unseen: string;
	readonly refused: (why: string) => Error;
};

/** The run in which call `task`, of tool `tool` if named, is under way; `undefined`: not in this conversation, or not yet seen. */
function runOf(view: unknown, task: number, tool: string | undefined): LiveState["run"] {
	// The feed sends Durable's shapes as `unknown()`.
	const live = (view as ConversationView | null)?.docs["pi.live"] as LiveState | undefined;
	const slots = [...(live?.tools ?? []), ...(live?.nestedTools ?? [])];
	const found = slots.some(
		(slot) => slot.taskId === task && (tool === undefined || slot.name === tool) && slot.status !== "done",
	);
	return found ? live?.run : undefined;
}

/** Whether `entry` settles all that was written before it: a final answer, also one cut at its limit, or a new context. */
const settles = ({ kind, model }: EntryRecord) =>
	kind === ResetEntry.kind ||
	model?.some(
		(each) =>
			each.role === "assistant" &&
			["stop", "length", "toolUse"].includes(each.stopReason) &&
			!each.content.some(({ type }) => type === "toolCall"),
	) === true;

/**
 * The one person who typed every message that the run of tool call `task` answers, and every one before it that a failed
 * or stopped run left unanswered: the agent reads those as well. Refused for any other input among them, whoever sent
 * it: then nobody can say for certain whose wish the call is.
 */
export async function askerOf(
	at: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	asking: Asking,
	root: Ctx<PiRoamPrincipal>,
): Promise<Asker> {
	const { refused } = asking;
	const inputs: Asker[] = [];
	for (const entry of (await answeredBy(at, task, asking, root)).entries) {
		const input = await inputOf(entry, asking, root);
		if (input !== undefined) inputs.push(input);
	}
	const [newest] = inputs;
	if (newest === undefined) throw refused("this run answers nobody's message");
	if (inputs.some(({ person }) => person !== newest.person))
		throw refused("more than one person wrote since your last answer");
	const said = inputs.map((input) => input.said).reverse();
	return { ...newest, said: said.join("\n") };
}

/**
 * The entries the run of tool call `task` answers, newest first, back to what the last answer settled; those before
 * `first` were left by runs that failed or were stopped.
 */
export async function answeredBy(
	at: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	{ tool, unseen, refused }: Asking,
	root: Ctx<PiRoamPrincipal>,
): Promise<{ readonly entries: EntryRecord[]; readonly first: EntryRecord["id"] }> {
	const feed = withTicks(await root.get(AgentConversation, at), "read")!;
	const seen = withAbortSignal(AbortSignal.timeout(CALL_MS), root);
	const view = await until(feed.view, (now) => runOf(now, task, tool) !== undefined, seen).catch((error) => {
		if (seen.abortSignal?.aborted && !root.abortSignal?.aborted) throw refused(unseen);
		throw error;
	});
	const first = runOf(view, task, tool)?.first;
	if (first === undefined) throw refused("this run answers nobody's message");
	const found: EntryRecord[] = [];
	// Backwards from the newest entry. No input joins the run while its call is under way.
	for (let before: { maxEntry?: typeof first } | undefined = {}; before !== undefined; ) {
		const page = await feed.entries({ ...before, limit: PAGE }, root);
		const entries = page.items as EntryRecord[];
		const oldest = entries[0]?.id;
		before = page.more && oldest !== undefined ? { maxEntry: (oldest - 1) as typeof first } : undefined;
		for (const entry of entries.reverse()) {
			// A thread's start is no input. The answer it starts from settles what came before, unless that was cut off.
			if (entry.kind !== ThreadStart.kind) found.push(entry);
			if (entry.id < first && settles(entry)) {
				before = undefined;
				break;
			}
		}
	}
	return { entries: found, first };
}

/** `entry` as a message a person typed; `undefined`: no input. Refused for any other input. */
export async function inputOf(
	entry: EntryRecord,
	{ working, alone, refused }: Asking,
	root: Ctx<PiRoamPrincipal>,
): Promise<Asker | undefined> {
	const message = entry.model?.find((each) => each.role === "user");
	// Pi Roam's summary of what came before is no input.
	if (message === undefined || entry.kind === CompactionEntry.kind) return undefined;
	// That a question closed without an answer, a branch's or a thread's note, and what another agent answered somebody ask
	// for nothing.
	if ([ClosedEntry.kind, NoteEntry.kind, ThreadNote.kind, HeardEntry.kind].includes(entry.kind)) return undefined;
	const author = inputAuthor(entry);
	if (working && entry.kind === REPLY) {
		const reply = await replyOf(entry.data as JsonObject, root);
		if (reply !== undefined) return { ...reply, message: entry.id };
	}
	if (working && !alone && isReport(author)) return undefined;
	// Inputs of other kinds carry what a page, a widget or a thread's agent wrote, also in a person's name.
	const isAnswer = working === true && entry.kind === AnswerEntry.kind;
	if (author?.kind !== "person" || (entry.kind !== INPUT_ENTRY && !isAnswer))
		throw refused("not only a person's messages came since your last answer");
	if (inputChat(entry) !== undefined) throw refused("this message came with what people here said to each other");
	if (isAnswer) {
		// Only what they answered: the words the agent reads repeat its own questions.
		const { reply } = drawnInput(entry)?.data as AnswerData;
		const words = reply.answers.flatMap(({ answer }) => answer);
		return { person: author.person, said: [...words, reply.note ?? ""].join("\n").trim(), message: entry.id };
	}
	const parts = typeof message.content === "string" ? [] : saidParts(message.content, entry);
	const said = parts.map((part) => (part.type === "text" ? part.text : "")).join("");
	return { person: author.person, said, message: entry.id };
}

/** Whether `author` reports on work this session gave out. An automation is nobody's report: it asks for something. */
const isReport = (author: InputAuthor | undefined) =>
	author?.kind === "subagent" ||
	author?.kind === "conversation" ||
	(author?.kind === "plugin" &&
		["ultimate.ask", "ultimate.branches", "ultimate.crew", "ultimate.loader"].includes(author.plugin));

/** Pi Roam's entry with the answer to an agent's question. It names the request, whose record says who answered. */
const REPLY = "pi.things.reply";

/** The one person who answered the question whose settlement is `data`; `undefined`: nobody did, or several. */
async function replyOf({ request }: JsonObject, root: Ctx<PiRoamPrincipal>) {
	const { outcome } = await root.get(RequestOutcomeOf, { request: request as RequestId });
	const now = outcome.value;
	const [one, another] = now.kind === "resolved" ? now.answers : [];
	if (one === undefined || another !== undefined) return undefined;
	return { person: one.person, said: (one.answer as { text?: string } | null)?.text ?? "" };
}

/** A conversation of a session. */
type Place = { readonly session: SessionId; readonly conversation: ConversationKey };

/** How many pages of a transcript are looked through for another session's message. */
const LOOKED = 20;

/** When the agent of `from` wrote to `at` last; 0 for never; `queued`: one that still waits there counts as now. */
async function lastWritten(from: SessionId, at: Place, queued: boolean, root: Ctx<PiRoamPrincipal>): Promise<number> {
	const feed = withTicks(await root.get(AgentConversation, at), "read")!;
	const isTheirs = (entry: Parameters<typeof inputAuthor>[0]) => {
		const author = inputAuthor(entry);
		return author?.kind === "agent" && author.session === from;
	};
	const view = (await until(feed.view, (now) => now !== null, root)) as ConversationView;
	const inbox = view.docs["pi.inbox"] as { items?: { entry?: { kind: string; data?: unknown } }[] } | undefined;
	if (queued && inbox?.items?.some(({ entry }) => isTheirs(entry))) return Date.now();
	let before: { maxEntry?: EntryRecord["id"] } = {};
	for (let pages = 0; pages < LOOKED; pages++) {
		const page = await feed.entries({ ...before, limit: PAGE }, root);
		const entries = page.items as EntryRecord[];
		const found = entries.findLast(isTheirs);
		if (found !== undefined) return found.model?.[0]?.timestamp ?? 0;
		const oldest = entries[0]?.id;
		if (!page.more || oldest === undefined) break;
		before = { maxEntry: (oldest - 1) as EntryRecord["id"] };
	}
	return 0;
}

/** Whether the agent of `from` wrote to `at`, as far back as is looked. */
export const hasWritten = async (from: SessionId, at: Place, root: Ctx<PiRoamPrincipal>) =>
	(await lastWritten(from, at, true, root)) > 0;

/** When `theirs` wrote the message that `mine` owes an answer; `undefined`: none came since `mine` wrote there last. */
export async function owed(mine: Place, theirs: Place, root: Ctx<PiRoamPrincipal>): Promise<number | undefined> {
	const came = await lastWritten(theirs.session, mine, false, root);
	return came > 0 && came > (await lastWritten(mine.session, theirs, true, root)) ? came : undefined;
}
