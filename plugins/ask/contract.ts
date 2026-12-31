// The plugin's contract: the tool's switch, a question as its readers see it, and what an answer leaves in the
// transcript. Data only, for any host.
import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { ImageRef } from "@earendil-works/pi-roam/v1/sessions";
import { firstSentence } from "../shared/first-words.ts";
import { messages } from "./messages.ts";
import { askPlugin } from "./plugin.ts";
import { checkReply, Question, Reply } from "./questions.ts";
import { Mentions } from "./said.ts";

/** The tool, offered to the model by this name. */
export const ASK = "ask";
export { ASK_TO_DO, LOOK_AT_TO_DO, Todo, type TodoEndData, TodoEndEntry } from "./todo.ts";

/** Whether agents ask with our card: one seeded in Pi, a place overrides it. Off, they have Pi Roam's own question. */
export const AskToolsKind = askPlugin.thing("tools", toolSwitches([ASK], "Questions"));

/** A question's id is its request's in Pi Roam. */
export type AskId = RequestId;
export const AskId = str<AskId>();

const Someone = { person: PersonId, name: str() };
/** Where a picture is: in the asking conversation, whose readers Pi Roam knows. */
export const Picture = obj({ ref: ImageRef, name: str(), type: str() });
export type Picture = Static<typeof Picture>;

export const AskState = union([
	obj({ kind: lit("open") }),
	/**
	 * `after`: what had already become of it when the answer came. `by`: the session that answered in the place of the one
	 * person asked, who was hands-off (`StandIns`); left out: they answered themselves.
	 */
	obj({
		kind: lit("answered"),
		at: EpochMs,
		...Someone,
		reply: Reply,
		after: opt(oneOf("replaced", "talked", "dismissed", "expired")),
		by: opt(obj({ session: SessionId, name: str() })),
	}),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	/** Its agent asked anew: this one waits on nobody, and whoever was asked may still answer it. */
	obj({ kind: lit("replaced"), at: EpochMs }),
	/** Somebody it was sent to wrote to the agent instead: it waits on nobody, and may still be answered. */
	obj({ kind: lit("talked"), at: EpochMs, ...Someone }),
	/** Nobody answered in time. */
	obj({ kind: lit("expired"), at: EpochMs }),
	/** Its agent took it back, or its session was archived. */
	obj({ kind: lit("closed"), at: EpochMs }),
]);
export type AskState = Static<typeof AskState>;

export const AskView = obj({
	conversation: ConversationKey,
	text: str(),
	questions: arr(Question),
	pictures: arr(Picture),
	/** Those it was sent to, by name. */
	to: arr(str()),
	state: AskState,
	/** Whether the reader may answer now. */
	mayAnswer: bool(),
});
export type AskView = Static<typeof AskView>;

const Pick = obj({
	chosen: arr(int({ min: 0, max: 30 }), { max: 31 }),
	text: opt(str({ max: 20_000 })),
	mentions: opt(Mentions),
	other: opt(bool()),
});
/** What somebody picked and typed and hasn't sent, one pick per question; `null`: untouched. */
export const Draft = obj({
	picks: arr(union([Pick, nul()]), { max: 50 }),
	note: str({ max: 20_000 }),
	noteMentions: opt(Mentions),
	current: int({ min: 0 }),
	/** When it was last changed, by that device's clock: the later one of two counts. */
	at: opt(int({ min: 0 })),
});
export type Draft = Static<typeof Draft>;

/** How long an answer can be taken back, in ms. */
export const UNDO_MS = 3_000;

/** A question of session `session`, for everybody who may read its chat. */
export const Ask = askPlugin.remote("ask", {
	version: 3, // answered by a stand-in
	params: { session: SessionId, ask: AskId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		view: AskView,
		/** The reader's own draft, and until when their answer can be taken back; `null`: neither. */
		mine: union([obj({ draft: union([Draft, nul()]), sendsAt: union([EpochMs, nul()]) }), nul()]),
	},
	methods: {
		keep: method(obj({ draft: Draft })),
		/** Answers in `UNDO_MS`, whatever becomes of the page, or at once with `now`. */
		send: method(obj({ reply: Reply, draft: Draft, now: bool() })),
		/** Takes the answer back; refused once it is sent. */
		undo: method(obj({})),
		dismiss: method(obj({})),
		/** Empties the reader's own draft as of `at`, whatever became of the question: older words don't come back. */
		discard: method(obj({ at: int({ min: 0 }) })),
	},
});

const AskInput = obj({ session: SessionId, text: str(), questions: arr(Question, { min: 1 }) });
type AskInput = Static<typeof AskInput>;

/** The question in Pi Roam's Inbox, whose rules say whom it reaches and who may answer. */
export const AskRequest = askPlugin.request("question", {
	version: 2, // answers with mentions
	// Version 1 had no mentions, which may be left out: what it stored reads as it is.
	migrate: { input: (old) => old as AskInput, answer: (old) => old as Reply },
	input: AskInput,
	answer: Reply,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// The agent hears of the answer in the plugin's own words.
	notice: false,
	title: messages.message("question"),
	describe: ({ text, questions }) => gist(text, questions),
	validateAnswer: ({ questions }, reply) => checkReply(reply, questions),
	// The longest Pi Roam takes: a question should wait as long as it can.
	lasts: 90 * 86_400_000,
});

/** A question in a line: the only question's first sentence, else its text's. */
export const gist = (text: string, questions: readonly Question[]): string =>
	(questions.length === 1 ? "" : firstSentence(text)) || firstSentence(questions[0]!.text) || questions[0]!.text;

/** What an answer leaves in the transcript: the words are the model's too. */
/** `by`, `for`: who answered in whose place, by name, where a stand-in did. */
export type AnswerData = {
	readonly ask: AskId;
	readonly reply: Reply;
	readonly questions: Question[];
	readonly by?: string;
	readonly for?: string;
};
export const AnswerEntry = askPlugin.entry<AnswerData>("answer");
/** What a question closed without an answer on its card leaves: read by the agent with its next input, starting no run. */
export type ClosedData = {
	readonly ask: AskId;
	readonly how: "dismissed" | "talked" | "expired";
	readonly person: string;
	readonly name: string;
	readonly gist: string;
};
export const ClosedEntry = askPlugin.entry<ClosedData>("closed");
