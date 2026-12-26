// Whose words the run of an agent's tool call answers, and whose rights it borrows, read by the server from what Pi Roam
// recorded: the run the call belongs to and the author of every input before it. Nothing here comes from the agent but the
// call to look up. Two answers, on purpose: `askerOf`, the one person whose wish a call is, refused where nobody can say for
// certain (`ultimate.crew`, and those who ask it); `askersOf`, whose rights a run has and who limit it, refused never
// (`ultimate.automations`). Other plugins' entries are named by those who use this: shared code knows no plugin.
import {
	CompactionEntry,
	type Ctx,
	type JsonObject,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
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
import { AgentConversation, type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, EntryRecord, LiveState } from "@earendil-works/pi-roam/v1/web";
import { settles } from "./settled.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long the call may take to show in its conversation as the server sees it. */
const CALL_MS = 5_000;
/** The most entries one read answers. */
const PAGE = 100;

/** Pi Roam's entry with the answer to an agent's question. It names the request, whose record says who answered. */
export const REPLY = "pi.things.reply";

/** A conversation of a session. */
export type Place = { readonly session: SessionId; readonly conversation: ConversationKey };

/** `message`: the newest input of the run, by its entry. */
export type Asker = { readonly person: PersonId; readonly said: string; readonly message: number };

/** How the caller looks a call up, and refuses. */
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

/** What a person's answer to a question of `ultimate.ask` holds, as far as it is read here. */
type Answered = {
	readonly ask: string;
	readonly reply: {
		readonly answers: readonly { readonly answer: string | readonly string[] }[];
		readonly note?: string;
	};
};

/** What an automation's message holds, as far as it is read here. */
type FiredWords = { readonly person: PersonId | null; readonly also?: readonly PersonId[] };

/** Other plugins' entries and tools, as those who ask name them. */
export type Kinds = {
	/** A person's answer to a question of `ultimate.ask`. */
	readonly answer: string;
	/** Inputs that ask for nothing, as that a question closed without an answer, or a note. */
	readonly quiet: readonly string[];
	/** Entries that are no input, as a thread's start. */
	readonly skipped: readonly string[];
	/** The plugins whose inputs report on work this session gave out. An automation is nobody's report: it asks for something. */
	readonly reports: readonly string[];
};

/** The same for `askersOf`. */
export type LendingKinds = {
	/** A person's answer to a question of `ultimate.ask`. */
	readonly answer: string;
	/** The tool of `ultimate.ask`, whose result's `details.ask` names the question it asked. */
	readonly ask: string;
	/** An automation's message. */
	readonly fired: string;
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

/** The feed of `at` once call `task` shows under way there, and the first entry of the run it belongs to. */
async function callIn(at: Place, task: number, { tool, unseen, refused }: Asking, root: Root) {
	const feed = withTicks(await root.get(AgentConversation, at), "read")!;
	const seen = withAbortSignal(AbortSignal.timeout(CALL_MS), root);
	const view = await until(feed.view, (now) => runOf(now, task, tool) !== undefined, seen).catch((error) => {
		if (seen.abortSignal?.aborted && !root.abortSignal?.aborted) throw refused(unseen);
		throw error;
	});
	return { feed, first: runOf(view, task, tool)?.first };
}

/** Hands `feed`'s entries to `isLast`, the newest first, until it says that one was the last. */
async function back(
	feed: Awaited<ReturnType<typeof callIn>>["feed"],
	isLast: (entry: EntryRecord) => boolean,
	root: Root,
): Promise<void> {
	for (let before: { maxEntry?: EntryRecord["id"] } | undefined = {}; before !== undefined; ) {
		const page = await feed.entries({ ...before, limit: PAGE }, root);
		const entries = page.items as EntryRecord[];
		const oldest = entries[0]?.id;
		before = page.more && oldest !== undefined ? { maxEntry: (oldest - 1) as EntryRecord["id"] } : undefined;
		if (entries.reverse().some(isLast)) return;
	}
}

/** Who answered Pi Roam's own question `request`, with what; `undefined`: nobody did. */
async function answersTo(request: RequestId, root: Root) {
	const { outcome } = await root.get(RequestOutcomeOf, { request });
	const now = outcome.value;
	return now.kind === "resolved" ? now.answers : undefined;
}

/**
 * The entries the run of tool call `task` answers, newest first, back to what the last answer settled; those before
 * `first` were left by runs that failed or were stopped.
 */
export async function answeredBy(
	at: Place,
	task: number,
	asking: Asking,
	kinds: Pick<Kinds, "skipped">,
	root: Root,
): Promise<{ readonly entries: EntryRecord[]; readonly first: EntryRecord["id"] }> {
	const { feed, first } = await callIn(at, task, asking, root);
	if (first === undefined) throw asking.refused("this run answers nobody's message");
	const found: EntryRecord[] = [];
	// No input joins the run while its call is under way. A thread's start is no input; the answer it starts from settles
	// what came before, unless that was cut off.
	await back(
		feed,
		(entry) => {
			if (!kinds.skipped.includes(entry.kind)) found.push(entry);
			return entry.id < first && settles(entry);
		},
		root,
	);
	return { entries: found, first };
}

/**
 * The one person who typed every message that the run of tool call `task` answers, and every one before it that a failed
 * or stopped run left unanswered: the agent reads those as well. Refused for any other input among them, whoever sent
 * it: then nobody can say for certain whose wish the call is.
 */
export async function askerOf(at: Place, task: number, asking: Asking, kinds: Kinds, root: Root): Promise<Asker> {
	const { refused } = asking;
	const inputs: Asker[] = [];
	for (const entry of (await answeredBy(at, task, asking, kinds, root)).entries) {
		const input = await inputOf(entry, asking, kinds, root);
		if (input !== undefined) inputs.push(input);
	}
	const [newest] = inputs;
	if (newest === undefined) throw refused("this run answers nobody's message");
	if (inputs.some(({ person }) => person !== newest.person))
		throw refused("more than one person wrote since your last answer");
	const said = inputs.map((input) => input.said).reverse();
	return { ...newest, said: said.join("\n") };
}

/** `entry` as a message a person typed; `undefined`: no input. Refused for any other input. */
export async function inputOf(
	entry: EntryRecord,
	{ working, alone, refused }: Asking,
	kinds: Kinds,
	root: Root,
): Promise<Asker | undefined> {
	const message = entry.model?.find((each) => each.role === "user");
	// Pi Roam's summary of what came before is no input.
	if (message === undefined || entry.kind === CompactionEntry.kind) return undefined;
	if (kinds.quiet.includes(entry.kind)) return undefined;
	const author = inputAuthor(entry);
	if (working && entry.kind === REPLY) {
		const reply = await replyOf(entry.data as JsonObject, root);
		if (reply !== undefined) return { ...reply, message: entry.id };
	}
	if (working && !alone && isReport(author, kinds)) return undefined;
	// Inputs of other kinds carry what a page, a widget or a thread's agent wrote, also in a person's name.
	const isAnswer = working === true && entry.kind === kinds.answer;
	if (author?.kind !== "person" || (entry.kind !== INPUT_ENTRY && !isAnswer))
		throw refused("not only a person's messages came since your last answer");
	if (inputChat(entry) !== undefined) throw refused("this message came with what people here said to each other");
	if (isAnswer) {
		// Only what they answered: the words the agent reads repeat its own questions.
		const { reply } = drawnInput(entry)?.data as unknown as Answered;
		const words = reply.answers.flatMap(({ answer }) => answer);
		return { person: author.person, said: [...words, reply.note ?? ""].join("\n").trim(), message: entry.id };
	}
	const parts = typeof message.content === "string" ? [] : saidParts(message.content, entry);
	const said = parts.map((part) => (part.type === "text" ? part.text : "")).join("");
	return { person: author.person, said, message: entry.id };
}

/** Whether `author` reports on work this session gave out. */
const isReport = (author: InputAuthor | undefined, { reports }: Kinds) =>
	author?.kind === "subagent" ||
	author?.kind === "conversation" ||
	(author?.kind === "plugin" && reports.includes(author.plugin));

/** The one person who answered the question whose settlement is `data`; `undefined`: nobody did, or several. */
async function replyOf({ request }: JsonObject, root: Root) {
	const [one, another] = (await answersTo(request as RequestId, root)) ?? [];
	if (one === undefined || another !== undefined) return undefined;
	return { person: one.person, said: (one.answer as { text?: string } | null)?.text ?? "" };
}

/** What the answer to a question by Pi Roam's own tool leaves in the transcript. */
type Reply = { readonly request: RequestId; readonly status: string };

/**
 * Whose word stands behind the run of tool call `task`. `asker`, whose rights it has: whoever wrote or answered last, or
 * whose automation sent the newest message, until a final answer settled that. So a report (a subagent's, another plugin's)
 * belongs to the work before it only while that goes on. News and another session's agent speak for nobody. `also`, who
 * only limit it: the others whose words the agent goes by, back to the last final answer and to the message each answered
 * question came from; for a run that only a report began, those of the work before. It does no more than each of them may.
 * Of the chat between people that a message brought along nothing says whose it was, so all who chatted before it count; nor
 * where a question of Pi Roam's own tool came from, so all who wrote before its answer do.
 */
export async function askersOf(
	at: Place,
	task: number,
	asking: Asking,
	kinds: LendingKinds,
	root: Root,
): Promise<{ asker?: PersonId; also?: PersonId[] }> {
	/** The newest first; of Pi Roam's own questions its record says who answered. */
	const found: (PersonId | Reply)[] = [];
	/** The questions of answers come by that are still looked for. Where one of Pi Roam's own was asked nobody can say: it stays. */
	const questions = new Set<string>();
	/** Whether a message brought chat along, and whether nothing but that is looked for any more. */
	let chatted = false;
	let over = false;
	/** Whether what comes by next lends its rights, and whether the message was found that the work began with. */
	let lends = true;
	let begun = false;
	let lender: (typeof found)[number] | undefined;
	const add = (who: (typeof found)[number]) => {
		if (lends) lender = who;
		lends = false;
		found.push(who);
	};
	/** Takes in the next older entry; whether it is the last that matters. */
	const isLast = (entry: EntryRecord): boolean => {
		if (settles(entry)) {
			lends = false;
			over ||= begun && questions.size === 0;
			return over && !chatted;
		}
		if (entry.kind === ChatEntry.kind && chatted) found.push((entry.data as unknown as ChatData).author.person);
		if (over) return false;
		const author = inputAuthor(entry);
		const drawn: unknown = drawnInput(entry)?.data;
		const reply = entry.data as Reply;
		if (entry.kind === REPLY && reply.status === "resolved") {
			add(reply);
			questions.add(reply.request);
		} else if (entry.kind === kinds.answer && author?.kind === "person") {
			add(author.person);
			questions.add((drawn as Answered).ask);
		} else if (entry.kind === kinds.fired && drawn !== undefined) {
			const { person, also = [] } = drawn as FiredWords;
			if (person !== null) add(person);
			lends = false;
			found.push(...also);
			begun = true;
		} else if (author?.kind === "person") {
			add(author.person);
			chatted ||= inputChat(entry) !== undefined;
			begun = true;
		} else if (author?.kind === "agent") {
			lends = false;
			begun = true;
		} else
			for (const message of entry.model ?? [])
				if (message.role === "toolResult" && message.toolName === kinds.ask) {
					const { ask = "" } = (message.details ?? {}) as Partial<Answered>;
					// The message it came from is older than what was found so far.
					if (questions.delete(ask)) begun = false;
				}
		return false;
	};
	await back((await callIn(at, task, asking, root)).feed, isLast, root);
	const peopleOf = async (who: (typeof found)[number]): Promise<readonly PersonId[]> => {
		if (typeof who === "string") return [who];
		const answers = await answersTo(who.request, root);
		if (answers === undefined) throw asking.refused("nobody can say who answered this question");
		return answers.map(({ person }) => person);
	};
	const [asker] = lender === undefined ? [] : await peopleOf(lender);
	const people = new Set((await Promise.all(found.map(peopleOf))).flat());
	if (asker !== undefined) people.delete(asker);
	return { ...(asker && { asker }), ...(people.size === 0 ? {} : { also: [...people] }) };
}
